-- ============================================================================
-- ERTAH — Migration 006: Security hardening
--
-- Apply together with the matching API/frontend/Edge Function release.
-- Adds server-only rate limiting and email idempotency, tightens public
-- catalog visibility, financial/customer reads, audit/notification writes,
-- profile role fields, receipt/media storage, and manager-only RPC bypasses.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Server-only fixed-window rate limits
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.security_rate_limits (
  bucket text NOT NULL CHECK (length(bucket) BETWEEN 1 AND 80),
  key_hash text NOT NULL CHECK (length(key_hash) BETWEEN 16 AND 128),
  window_start timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (bucket, key_hash, window_start)
);

ALTER TABLE public.security_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_rate_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.security_rate_limits TO service_role;

CREATE INDEX IF NOT EXISTS idx_security_rate_limits_window
  ON public.security_rate_limits (window_start);

CREATE OR REPLACE FUNCTION public.check_security_rate_limit(
  p_bucket text,
  p_key_hash text,
  p_limit integer,
  p_window_seconds integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_bucket text := trim(COALESCE(p_bucket, ''));
  v_key text := trim(COALESCE(p_key_hash, ''));
  v_limit integer := LEAST(10000, GREATEST(1, COALESCE(p_limit, 1)));
  v_window integer := LEAST(86400, GREATEST(10, COALESCE(p_window_seconds, 60)));
  v_window_start timestamptz;
  v_count integer;
BEGIN
  IF v_bucket = '' OR length(v_bucket) > 80 OR length(v_key) < 16 OR length(v_key) > 128 THEN
    RAISE EXCEPTION 'invalid rate limit key';
  END IF;

  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / v_window) * v_window
  );

  INSERT INTO public.security_rate_limits (bucket, key_hash, window_start, request_count)
  VALUES (v_bucket, v_key, v_window_start, 1)
  ON CONFLICT (bucket, key_hash, window_start)
  DO UPDATE SET request_count = public.security_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  -- Opportunistic cleanup; indexed and bounded to old windows.
  DELETE FROM public.security_rate_limits
  WHERE window_start < now() - interval '2 days';

  RETURN jsonb_build_object(
    'allowed', v_count <= v_limit,
    'count', v_count,
    'limit', v_limit,
    'reset_at', v_window_start + make_interval(secs => v_window)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_security_rate_limit(text, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_security_rate_limit(text, text, integer, integer)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 2. Email idempotency
-- ----------------------------------------------------------------------------
ALTER TABLE public.email_notifications
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_email_notifications_idempotency_key
  ON public.email_notifications (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- ----------------------------------------------------------------------------
-- 3. Public catalog: do not expose hidden/inactive drafts through PostgREST
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public read packages" ON public.packages;
CREATE POLICY "Public read visible packages" ON public.packages
  FOR SELECT USING (
    public.is_manager_or_above()
    OR (COALESCE(is_visible, true) = true)
  );

DROP POLICY IF EXISTS "Public read services" ON public.services;
CREATE POLICY "Public read active services" ON public.services
  FOR SELECT USING (public.is_manager_or_above() OR is_active = true);

DROP POLICY IF EXISTS "Public read package_services" ON public.package_services;
CREATE POLICY "Public read visible package services" ON public.package_services
  FOR SELECT USING (
    public.is_manager_or_above()
    OR EXISTS (
      SELECT 1
      FROM public.packages p
      JOIN public.services s ON s.id = package_services.service_id
      WHERE p.id = package_services.package_id
        AND COALESCE(p.is_visible, true) = true
        AND s.is_active = true
    )
  );

-- Availability notes are operational; public clients only need blocked/booked
-- slots, but RLS cannot hide one column. Restrict direct reads to admins and
-- expose a narrow RPC without notes.
DROP POLICY IF EXISTS "Public read availability" ON public.availability;
CREATE POLICY "Admin read availability" ON public.availability
  FOR SELECT USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.get_public_availability()
RETURNS TABLE (
  id text,
  date date,
  city text,
  is_blocked boolean,
  blocked_slots jsonb,
  booked_slots jsonb,
  max_bookings_per_slot integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT a.id, a.date, a.city, a.is_blocked, a.blocked_slots,
         a.booked_slots, a.max_bookings_per_slot
  FROM public.availability a
  WHERE a.date >= CURRENT_DATE - interval '1 day';
$$;

REVOKE ALL ON FUNCTION public.get_public_availability() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_availability()
  TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Financial/customer/user reads: staff keep orders/bookings operations,
--    but payment ledgers, transfers, CRM and user directories are manager+.
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Payments read owner or admin" ON public.payments;
CREATE POLICY "Payments read owner or manager" ON public.payments
  FOR SELECT USING (
    public.is_manager_or_above()
    OR (auth.uid() IS NOT NULL AND auth.uid() = user_id)
    OR (
      auth.uid() IS NOT NULL
      AND package_order_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM public.package_orders po
        WHERE po.id = package_order_id AND po.user_id = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Transfers read owner or admin" ON public.bank_transfers;
CREATE POLICY "Transfers read owner or manager" ON public.bank_transfers
  FOR SELECT USING (
    public.is_manager_or_above()
    OR (auth.uid() IS NOT NULL AND auth.uid() = user_id)
  );

DROP POLICY IF EXISTS "Customers read own or admin" ON public.customers;
CREATE POLICY "Customers read own or manager" ON public.customers
  FOR SELECT USING (
    public.is_manager_or_above()
    OR (auth.uid() IS NOT NULL AND auth.uid() = user_id)
  );

DROP POLICY IF EXISTS "Users read own or admin" ON public.users;
CREATE POLICY "Users read own or manager" ON public.users
  FOR SELECT USING (auth.uid() = uid OR public.is_manager_or_above());

DROP POLICY IF EXISTS "Profiles read own or admin" ON public.profiles;
CREATE POLICY "Profiles read own or manager" ON public.profiles
  FOR SELECT USING (auth.uid() = uid OR public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin read staff" ON public.staff;
CREATE POLICY "Manager read staff" ON public.staff
  FOR SELECT USING (public.is_manager_or_above());

-- ----------------------------------------------------------------------------
-- 5. Audit and notification integrity
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.current_auth_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT lower(COALESCE(u.email, ''))
  FROM auth.users u
  WHERE u.id = auth.uid();
$$;

REVOKE ALL ON FUNCTION public.current_auth_email() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_auth_email() TO authenticated, service_role;

DROP POLICY IF EXISTS "Audit logs admin insert" ON public.audit_logs;
CREATE POLICY "Audit logs own actor insert" ON public.audit_logs
  FOR INSERT WITH CHECK (
    public.is_admin()
    AND actor_uid = auth.uid()::text
    AND lower(actor_email) = public.current_auth_email()
    AND length(action) BETWEEN 1 AND 120
    AND length(entity_type) BETWEEN 1 AND 80
    AND length(details) <= 1000
  );

DROP POLICY IF EXISTS "Notifications insert admin only" ON public.notifications;
CREATE POLICY "Notifications manager insert own" ON public.notifications
  FOR INSERT WITH CHECK (
    public.is_manager_or_above()
    AND created_by = auth.uid()::text
    AND length(title) BETWEEN 1 AND 200
    AND length(message) BETWEEN 1 AND 1000
  );

-- Notification recipients/admins may only change is_read through PostgREST.
CREATE OR REPLACE FUNCTION public.protect_notification_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.target_role IS DISTINCT FROM OLD.target_role
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.created_by IS DISTINCT FROM OLD.created_by
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.message IS DISTINCT FROM OLD.message
    OR NEW.type IS DISTINCT FROM OLD.type
    OR NEW.related_booking_id IS DISTINCT FROM OLD.related_booking_id
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'notification fields are immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_notification_fields ON public.notifications;
CREATE TRIGGER protect_notification_fields
BEFORE UPDATE ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.protect_notification_fields();

-- ----------------------------------------------------------------------------
-- 6. Profile/user privilege fields cannot be self-modified
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_profile_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() = OLD.uid AND NOT public.is_manager_or_above() AND (
    NEW.uid IS DISTINCT FROM OLD.uid
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone_verified IS DISTINCT FROM OLD.phone_verified
  ) THEN
    RAISE EXCEPTION 'profile privilege fields are immutable';
  END IF;
  IF NEW.phone IS DISTINCT FROM OLD.phone THEN
    NEW.phone_verified := false;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_fields ON public.profiles;
CREATE TRIGGER protect_profile_fields
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_fields();

CREATE OR REPLACE FUNCTION public.protect_user_role()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND NOT public.is_super_admin()
     AND (NEW.uid IS DISTINCT FROM OLD.uid OR NEW.role IS DISTINCT FROM OLD.role) THEN
    RAISE EXCEPTION 'user role can only be changed by super_admin';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_user_role ON public.users;
CREATE TRIGGER protect_user_role
BEFORE UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.protect_user_role();

-- ----------------------------------------------------------------------------
-- 7. Storage: manager-only media/receipt administration and bucket limits
-- ----------------------------------------------------------------------------
UPDATE storage.buckets
SET public = true,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'ertah-media';

UPDATE storage.buckets
SET public = false,
    file_size_limit = 5242880,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
WHERE id = 'ertah-receipts';

DROP POLICY IF EXISTS "Admin manage ertah media" ON storage.objects;
CREATE POLICY "Manager manage ertah media" ON storage.objects
  FOR ALL
  USING (bucket_id = 'ertah-media' AND public.is_manager_or_above())
  WITH CHECK (bucket_id = 'ertah-media' AND public.is_manager_or_above());

DROP POLICY IF EXISTS "Owner or admin read ertah receipts" ON storage.objects;
CREATE POLICY "Owner or manager read ertah receipts" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'ertah-receipts'
    AND (
      public.is_manager_or_above()
      OR (storage.foldername(name))[1] = auth.uid()::text
    )
  );

DROP POLICY IF EXISTS "Admin delete ertah receipts" ON storage.objects;
CREATE POLICY "Manager delete ertah receipts" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'ertah-receipts'
    AND public.is_manager_or_above()
  );

-- ----------------------------------------------------------------------------
-- 8. Manager-only bypasses inside existing SECURITY DEFINER RPCs.
--    Patch definitions in place so the large, tested business logic from
--    migrations 003/004 is preserved exactly apart from the role check.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_signature text;
  v_definition text;
  v_patched text;
BEGIN
  FOREACH v_signature IN ARRAY ARRAY[
    'public.admin_process_ertah_payment(text,text,text,text,text,numeric,text,text)',
    'public.cancel_ertah_booking(text)',
    'public.get_bank_transfer_details(text)'
  ]
  LOOP
    SELECT pg_get_functiondef(v_signature::regprocedure) INTO v_definition;
    v_patched := replace(
      v_definition,
      'public.is_admin()',
      'public.is_manager_or_above()'
    );
    IF v_patched = v_definition THEN
      RAISE EXCEPTION 'security patch did not apply to %', v_signature;
    END IF;
    EXECUTE v_patched;
  END LOOP;
END;
$$;

-- Re-assert least-privilege execution after function replacement.
REVOKE ALL ON FUNCTION public.admin_process_ertah_payment(text, text, text, text, text, numeric, text, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_ertah_payment(text, text, text, text, text, numeric, text, text)
  TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.cancel_ertah_booking(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_ertah_booking(text) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_bank_transfer_details(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_bank_transfer_details(text) TO authenticated, service_role;

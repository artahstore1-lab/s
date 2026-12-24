-- ============================================================================
-- ERTAH — Migration 007: Service-bundle pricing + audit fixes
--
-- A package is a bundle of services. Each service keeps its standalone price;
-- inside a package it is priced by the package default discount percentage,
-- unless package_services.bundle_unit_price overrides that service.
-- packages.price is a server-maintained cache of the discounted bundle total.
-- ============================================================================

ALTER TABLE public.packages
  ADD COLUMN IF NOT EXISTS bundle_discount_percent numeric(5,2) NOT NULL DEFAULT 0
  CHECK (bundle_discount_percent >= 0 AND bundle_discount_percent <= 90);

ALTER TABLE public.package_services
  ADD COLUMN IF NOT EXISTS bundle_unit_price numeric(10,2) NULL
  CHECK (bundle_unit_price IS NULL OR bundle_unit_price >= 0);

ALTER TABLE public.package_orders
  ADD COLUMN IF NOT EXISTS package_items jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Remove duplicate links before enforcing one row per package/service.
DELETE FROM public.package_services ps
USING public.package_services newer
WHERE ps.package_id = newer.package_id
  AND ps.service_id = newer.service_id
  AND ps.ctid < newer.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS uq_package_services_package_service
  ON public.package_services (package_id, service_id);

CREATE OR REPLACE FUNCTION public.compute_package_bundle_pricing(p_package_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH lines AS (
    SELECT
      ps.service_id,
      s.name,
      GREATEST(1, ps.quantity) AS quantity,
      s.price AS standalone_unit_price,
      CASE
        WHEN ps.bundle_unit_price IS NOT NULL THEN ps.bundle_unit_price
        WHEN s.price IS NOT NULL THEN round(s.price * (1 - p.bundle_discount_percent / 100), 2)
        ELSE NULL
      END AS bundle_unit_price,
      ps.note,
      ps.sort_order
    FROM public.packages p
    JOIN public.package_services ps ON ps.package_id = p.id
    JOIN public.services s ON s.id = ps.service_id
    WHERE p.id = p_package_id
  ), totals AS (
    SELECT
      COUNT(*) AS line_count,
      COUNT(*) FILTER (
        WHERE standalone_unit_price IS NULL OR bundle_unit_price IS NULL
      ) AS unpriced_count,
      COALESCE(SUM(standalone_unit_price * quantity), 0) AS standalone_total,
      COALESCE(SUM(bundle_unit_price * quantity), 0) AS bundle_total,
      COALESCE(BOOL_AND(bundle_unit_price < standalone_unit_price), false) AS all_discounted
    FROM lines
  )
  SELECT jsonb_build_object(
    'lines', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'serviceId', service_id,
          'name', name,
          'quantity', quantity,
          'standaloneUnitPrice', standalone_unit_price,
          'bundleUnitPrice', bundle_unit_price,
          'standaloneLineTotal', CASE WHEN standalone_unit_price IS NULL THEN NULL ELSE round(standalone_unit_price * quantity, 2) END,
          'bundleLineTotal', CASE WHEN bundle_unit_price IS NULL THEN NULL ELSE round(bundle_unit_price * quantity, 2) END,
          'savings', CASE WHEN standalone_unit_price IS NULL OR bundle_unit_price IS NULL THEN NULL ELSE round((standalone_unit_price - bundle_unit_price) * quantity, 2) END,
          'note', COALESCE(note, '')
        ) ORDER BY sort_order, name
      )
      FROM lines
    ), '[]'::jsonb),
    'standaloneTotal', CASE WHEN line_count > 0 AND unpriced_count = 0 THEN round(standalone_total, 2) ELSE NULL END,
    'bundleTotal', CASE WHEN line_count > 0 AND unpriced_count = 0 THEN round(bundle_total, 2) ELSE NULL END,
    'savings', CASE WHEN line_count > 0 AND unpriced_count = 0 THEN round(standalone_total - bundle_total, 2) ELSE NULL END,
    'isPriced', line_count > 0 AND unpriced_count = 0,
    'isDiscounted', line_count > 0 AND unpriced_count = 0 AND all_discounted AND bundle_total < standalone_total
  )
  FROM totals;
$$;

REVOKE ALL ON FUNCTION public.compute_package_bundle_pricing(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.compute_package_bundle_pricing(text)
  TO service_role;

CREATE OR REPLACE FUNCTION public.refresh_package_bundle_price(p_package_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pricing jsonb := public.compute_package_bundle_pricing(p_package_id);
BEGIN
  UPDATE public.packages
  SET price = CASE
        WHEN (v_pricing->>'isPriced')::boolean
          THEN (v_pricing->>'bundleTotal')::numeric
        ELSE NULL
      END,
      service_ids = COALESCE((
        SELECT jsonb_agg(ps.service_id ORDER BY ps.sort_order)
        FROM public.package_services ps
        WHERE ps.package_id = p_package_id
      ), '[]'::jsonb),
      updated_at = now()
  WHERE id = p_package_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_package_bundle_price(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_package_bundle_price(text) TO service_role;

CREATE OR REPLACE FUNCTION public.package_services_bundle_price_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.refresh_package_bundle_price(OLD.package_id);
    RETURN OLD;
  END IF;
  PERFORM public.refresh_package_bundle_price(NEW.package_id);
  IF TG_OP = 'UPDATE' AND OLD.package_id IS DISTINCT FROM NEW.package_id THEN
    PERFORM public.refresh_package_bundle_price(OLD.package_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS package_services_bundle_price ON public.package_services;
CREATE TRIGGER package_services_bundle_price
AFTER INSERT OR UPDATE OR DELETE ON public.package_services
FOR EACH ROW EXECUTE FUNCTION public.package_services_bundle_price_trigger();

CREATE OR REPLACE FUNCTION public.packages_bundle_discount_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.bundle_discount_percent IS DISTINCT FROM OLD.bundle_discount_percent THEN
    PERFORM public.refresh_package_bundle_price(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS packages_bundle_discount ON public.packages;
CREATE TRIGGER packages_bundle_discount
AFTER UPDATE OF bundle_discount_percent ON public.packages
FOR EACH ROW EXECUTE FUNCTION public.packages_bundle_discount_trigger();

CREATE OR REPLACE FUNCTION public.services_bundle_price_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_package_id text;
BEGIN
  IF NEW.price IS DISTINCT FROM OLD.price THEN
    FOR v_package_id IN
      SELECT DISTINCT package_id
      FROM public.package_services
      WHERE service_id = NEW.id
    LOOP
      PERFORM public.refresh_package_bundle_price(v_package_id);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS services_bundle_price ON public.services;
CREATE TRIGGER services_bundle_price
AFTER UPDATE OF price ON public.services
FOR EACH ROW EXECUTE FUNCTION public.services_bundle_price_trigger();

-- Backfill cached package prices from linked services. Packages without
-- priced linked services become unpriced instead of retaining a manual price
-- that does not equal the sum of their services.
DO $$
DECLARE
  v_package_id text;
BEGIN
  FOR v_package_id IN SELECT id FROM public.packages LOOP
    PERFORM public.refresh_package_bundle_price(v_package_id);
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- Audit fixes: direct-write boundaries
-- ----------------------------------------------------------------------------

-- Admin roles are changed only by the server API/service role.
DROP POLICY IF EXISTS "Admin roles manage super admin" ON public.admin_roles;
REVOKE INSERT, UPDATE, DELETE ON public.admin_roles FROM anon, authenticated;

-- Financial ledgers are changed only by server/RPC state machines.
DROP POLICY IF EXISTS "Package orders manager insert" ON public.package_orders;
DROP POLICY IF EXISTS "Package orders manager update" ON public.package_orders;
DROP POLICY IF EXISTS "Payments update manager" ON public.payments;
DROP POLICY IF EXISTS "Transfers update manager" ON public.bank_transfers;
DROP POLICY IF EXISTS "Orders update manager" ON public.orders;
REVOKE INSERT, UPDATE, DELETE ON public.package_orders FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.payments FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.bank_transfers FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.orders FROM anon, authenticated;

-- Bookings keep manager operational updates, but financial fields are locked.
CREATE OR REPLACE FUNCTION public.protect_booking_financial_fields()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND (
    NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    OR NEW.deposit_required IS DISTINCT FROM OLD.deposit_required
    OR NEW.paid_amount IS DISTINCT FROM OLD.paid_amount
    OR NEW.remaining_amount IS DISTINCT FROM OLD.remaining_amount
    OR NEW.deposit_status IS DISTINCT FROM OLD.deposit_status
    OR NEW.payment_status IS DISTINCT FROM OLD.payment_status
    OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
    OR NEW.items_summary IS DISTINCT FROM OLD.items_summary
  ) THEN
    RAISE EXCEPTION 'booking financial fields are server-managed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_booking_financial_fields ON public.bookings;
CREATE TRIGGER protect_booking_financial_fields
BEFORE UPDATE ON public.bookings
FOR EACH ROW EXECUTE FUNCTION public.protect_booking_financial_fields();

-- Profile trust fields cannot be set at insert either.
CREATE OR REPLACE FUNCTION public.protect_profile_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_manager_or_above() THEN
    NEW.phone_verified := false;
    NEW.email := COALESCE(public.current_auth_email(), '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_insert ON public.profiles;
CREATE TRIGGER protect_profile_insert
BEFORE INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_profile_insert();

-- A receipt path may be attached to only one active payment/transfer when
-- historical data permits the unique indexes.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payments
    WHERE receipt_path <> ''
    GROUP BY receipt_path HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_receipt_path
      ON public.payments (receipt_path) WHERE receipt_path <> '';
  ELSE
    RAISE WARNING 'Unique payment receipt index skipped: duplicate historical receipt paths need review.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.bank_transfers
    WHERE receipt_path <> ''
    GROUP BY receipt_path HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_bank_transfers_receipt_path
      ON public.bank_transfers (receipt_path) WHERE receipt_path <> '';
  ELSE
    RAISE WARNING 'Unique transfer receipt index skipped: duplicate historical receipt paths need review.';
  END IF;
END;
$$;

-- Webhook replay protection.
CREATE TABLE IF NOT EXISTS public.webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  event_type text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);
ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.webhook_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.webhook_events TO service_role;

-- Reduce Realtime to catalog/settings/notifications actually used by client.
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'bookings', 'orders', 'payments', 'bank_transfers', 'customers',
    'email_notifications', 'profiles', 'users', 'admin_roles', 'audit_logs',
    'package_orders', 'store_bank_settings'
  ]
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = v_table
    ) THEN
      EXECUTE format(
        'ALTER PUBLICATION supabase_realtime DROP TABLE public.%I',
        v_table
      );
    END IF;
  END LOOP;
END;
$$;

ALTER TABLE public.email_notifications
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.touch_email_notifications_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS touch_email_notifications_updated_at ON public.email_notifications;
CREATE TRIGGER touch_email_notifications_updated_at
BEFORE UPDATE ON public.email_notifications
FOR EACH ROW EXECUTE FUNCTION public.touch_email_notifications_updated_at();

CREATE TABLE IF NOT EXISTS public.financial_action_idempotency (
  idempotency_key text PRIMARY KEY,
  actor_uid text NOT NULL,
  target_type text NOT NULL,
  target_id text NOT NULL,
  action text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.financial_action_idempotency ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.financial_action_idempotency FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.financial_action_idempotency TO service_role;

-- ----------------------------------------------------------------------------
-- Audit fixes: booking/payment/CRM RPC guards (patched in place)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.create_ertah_booking(text,date,text,text,integer,text,text,integer,text,text,text,text,text,text,jsonb)'::regprocedure
  ) INTO v_def;

  v_def := replace(
    v_def,
    $old$  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'سلة الطلبات فارغة.';
  END IF;$old$,
    $new$  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION 'سلة الطلبات فارغة أو تتجاوز الحد المسموح.';
  END IF;
  IF length(trim(COALESCE(p_customer_name, ''))) < 2
     OR length(trim(COALESCE(p_customer_name, ''))) > 120
     OR length(regexp_replace(COALESCE(p_customer_phone, ''), '\D', '', 'g')) NOT BETWEEN 8 AND 15
     OR length(COALESCE(p_customer_email, '')) > 160
     OR length(COALESCE(p_hall_name, '')) > 160
     OR length(COALESCE(p_hall_address, '')) > 300
     OR length(COALESCE(p_event_type, '')) > 100
     OR length(COALESCE(p_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'بيانات الحجز غير صالحة.';
  END IF;
  IF COALESCE(p_duration_hours, 6) NOT BETWEEN 1 AND 24
     OR (p_guest_count IS NOT NULL AND p_guest_count NOT BETWEEN 1 AND 10000) THEN
    RAISE EXCEPTION 'مدة المناسبة أو عدد الحضور غير صحيح.';
  END IF;
  IF trim(COALESCE(p_start_time, '')) <> ''
     AND trim(p_start_time) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'صيغة وقت المناسبة غير صحيحة.';
  END IF;
  IF trim(COALESCE(p_end_time, '')) <> ''
     AND trim(p_end_time) !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'صيغة وقت انتهاء المناسبة غير صحيحة.';
  END IF;
  IF NOT COALESCE(
    (public.check_security_rate_limit(
      'create_booking_user', md5(v_uid::text), 10, 3600
    ) ->> 'allowed')::boolean,
    false
  ) THEN
    RAISE EXCEPTION 'تم تجاوز حد إنشاء الحجوزات حالياً. حاول لاحقاً.';
  END IF;
  -- Merge duplicate cart lines before quantity/deposit evaluation.
  SELECT COALESCE(jsonb_agg(merged.item), '[]'::jsonb)
  INTO p_items
  FROM (
    SELECT jsonb_build_object(
      'itemType', item ->> 'itemType',
      'refId', item ->> 'refId',
      'name', max(item ->> 'name'),
      'quantity', sum(GREATEST(1, COALESCE((item ->> 'quantity')::integer, 1)))
    ) AS item
    FROM jsonb_array_elements(p_items) AS item
    WHERE item ->> 'itemType' IN ('package', 'service')
      AND COALESCE(item ->> 'refId', '') <> ''
    GROUP BY item ->> 'itemType', item ->> 'refId'
  ) merged;
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'سلة الطلبات فارغة.';
  END IF;$new$
  );

  v_def := replace(
    v_def,
    '      v_qty := LEAST(v_qty, 10);',
    $new$      IF v_qty > 10 OR NOT COALESCE(v_pkg.is_visible, true) THEN
        RAISE EXCEPTION 'كمية الباقة أو توفرها غير صحيح.';
      END IF;$new$
  );
  v_def := replace(
    v_def,
    $old$      IF NOT v_svc.allow_quantity THEN
        v_qty := 1;
      ELSE
        v_qty := LEAST(v_qty, GREATEST(1, COALESCE(v_svc.max_quantity, 20)));
      END IF;$old$,
    $new$      IF (NOT v_svc.allow_quantity AND v_qty > 1)
         OR v_qty > GREATEST(1, COALESCE(v_svc.max_quantity, 20)) THEN
        RAISE EXCEPTION 'كمية الخدمة "%" تتجاوز الحد المسموح.', v_svc.name;
      END IF;$new$
  );
  -- Bundle snapshot in booking summary.
  v_def := replace(
    v_def,
    $old$        'unitPrice', v_unit_price,
        'lineTotal', v_line_total
      );
    ELSE$old$,
    $new$        'unitPrice', v_unit_price,
        'lineTotal', v_line_total,
        'packageItems', public.compute_package_bundle_pricing(v_pkg.id) -> 'lines'
      );
    ELSE$new$
  );
  -- Stronger IDs/reference.
  v_def := replace(v_def, 'substr(md5(random()::text), 1, 6)', 'substr(md5(random()::text || clock_timestamp()::text), 1, 16)');
  v_def := replace(
    v_def,
    $old$lpad((floor(1000 + random() * 9000))::text, 4, '0')$old$,
    $new$upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8))$new$
  );

  EXECUTE v_def;
END;
$$;

DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef('public.cancel_ertah_booking(text)'::regprocedure)
  INTO v_def;
  v_def := replace(v_def, 'public.is_admin()', 'public.is_manager_or_above()');
  v_def := replace(
    v_def,
    $old$  IF v_booking.status NOT IN ('new', 'pending_review', 'pending_confirmation') THEN
    RAISE EXCEPTION 'لا يمكن إلغاء الحجز في حالته الحالية.';
  END IF;$old$,
    $new$  IF v_booking.status NOT IN ('new', 'pending_review', 'pending_confirmation') THEN
    RAISE EXCEPTION 'لا يمكن إلغاء الحجز في حالته الحالية.';
  END IF;
  IF NOT public.is_manager_or_above() AND (
    COALESCE(v_booking.paid_amount, 0) > 0
    OR v_booking.deposit_status IN ('pending_verification', 'deposit_confirmed')
    OR v_booking.payment_status IN ('pending_verification', 'deposit_confirmed', 'paid')
  ) THEN
    RAISE EXCEPTION 'لا يمكن إلغاء حجز مدفوع أو قيد التحقق ذاتياً؛ تواصل مع الإدارة لمراجعة الاسترداد.';
  END IF;$new$
  );
  EXECUTE v_def;
END;
$$;

DO $$
DECLARE
  v_def text;
BEGIN
  SELECT pg_get_functiondef(
    'public.admin_process_ertah_payment(text,text,text,text,text,numeric,text,text)'::regprocedure
  ) INTO v_def;
  v_def := replace(v_def, 'public.is_admin()', 'public.is_manager_or_above()');
  v_def := replace(
    v_def,
    $old$  v_actor text := COALESCE(NULLIF(trim(p_actor_email), ''), COALESCE(v_uid::text, 'admin'));$old$,
    $new$  v_actor text := COALESCE(public.current_auth_email(), COALESCE(v_uid::text, 'service'));$new$
  );
  v_def := replace(
    v_def,
    $old$  IF p_action NOT IN ('confirm_deposit', 'reject_receipt', 'record_payment', 'refund_deposit') THEN
    RAISE EXCEPTION 'الإجراء المالي غير مدعوم.';
  END IF;$old$,
    $new$  IF p_action NOT IN ('confirm_deposit', 'reject_receipt', 'record_payment', 'refund_deposit') THEN
    RAISE EXCEPTION 'الإجراء المالي غير مدعوم.';
  END IF;
  IF p_amount IS NOT NULL AND (
    p_amount = 'NaN'::numeric OR p_amount = 'Infinity'::numeric
    OR p_amount <= 0 OR p_amount > 1000000
  ) THEN
    RAISE EXCEPTION 'مبلغ الدفعة غير صحيح.';
  END IF;$new$
  );
  -- Target state/priced guards after target load, before action handling.
  v_def := replace(
    v_def,
    $old$  IF p_action = 'confirm_deposit' THEN$old$,
    $new$  IF v_total <= 0 THEN
    RAISE EXCEPTION 'لا يمكن تنفيذ عملية مالية على طلب غير مسعّر.';
  END IF;
  IF p_target_type = 'booking'
     AND v_booking.status IN ('cancelled', 'completed') THEN
    RAISE EXCEPTION 'لا يمكن تنفيذ عملية مالية على حجز ملغى أو مكتمل.';
  END IF;
  IF p_target_type = 'package_order'
     AND v_order.status IN ('cancelled', 'rejected', 'completed') THEN
    RAISE EXCEPTION 'لا يمكن تنفيذ عملية مالية على طلب ملغى أو مرفوض أو مكتمل.';
  END IF;

  IF p_action = 'confirm_deposit' THEN$new$
  );
  EXECUTE v_def;
END;
$$;

-- CRM: an unverified phone number never links or overwrites an existing
-- customer identity. Existing rows only gain order count/activity unless the
-- caller already owns that CRM row.
CREATE OR REPLACE FUNCTION public.upsert_ertah_customer(
  p_user_id uuid,
  p_full_name text,
  p_phone text,
  p_email text,
  p_city text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_digits text := regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g');
  v_city text := CASE WHEN p_city IN ('makkah', 'jeddah') THEN p_city ELSE 'makkah' END;
  v_existing public.customers%ROWTYPE;
BEGIN
  IF length(v_digits) < 8 OR length(v_digits) > 15 THEN
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_digits));
  SELECT * INTO v_existing
  FROM public.customers
  WHERE id = 'cust-' || v_digits
     OR regexp_replace(COALESCE(phone, ''), '\D', '', 'g') = v_digits
  ORDER BY CASE WHEN id = 'cust-' || v_digits THEN 0 ELSE 1 END
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF p_user_id IS NOT NULL AND v_existing.user_id = p_user_id THEN
      UPDATE public.customers
      SET full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
          email = CASE WHEN COALESCE(trim(p_email), '') <> '' THEN trim(p_email) ELSE email END,
          city = v_city,
          orders_count = COALESCE(orders_count, 0) + 1,
          last_order_at = now()
      WHERE id = v_existing.id;
    ELSE
      UPDATE public.customers
      SET orders_count = COALESCE(orders_count, 0) + 1,
          last_order_at = now()
      WHERE id = v_existing.id;
    END IF;
  ELSE
    INSERT INTO public.customers (
      id, user_id, full_name, phone, email, city, orders_count, last_order_at
    ) VALUES (
      'cust-' || v_digits,
      p_user_id,
      COALESCE(NULLIF(trim(p_full_name), ''), 'عميل ارتاح'),
      trim(p_phone),
      COALESCE(trim(p_email), ''),
      v_city,
      1,
      now()
    )
    ON CONFLICT (phone) DO UPDATE
      SET orders_count = COALESCE(public.customers.orders_count, 0) + 1,
          last_order_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_ertah_customer(uuid, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_ertah_customer(uuid, text, text, text, text)
  TO service_role;

-- Atomic availability reservation for package orders.
CREATE OR REPLACE FUNCTION public.reserve_package_order_slot(
  p_city text,
  p_event_date date,
  p_event_time text,
  p_order_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_avail_id text := p_city || '_' || to_char(p_event_date, 'YYYY-MM-DD');
  v_avail public.availability%ROWTYPE;
  v_count integer;
BEGIN
  IF p_city NOT IN ('makkah', 'jeddah') OR p_event_date IS NULL
     OR p_event_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'بيانات موعد الطلب غير صحيحة.';
  END IF;
  INSERT INTO public.availability (
    id, date, city, is_blocked, blocked_slots, booked_slots, max_bookings_per_slot
  ) VALUES (
    v_avail_id, p_event_date, p_city, false, '[]'::jsonb, '[]'::jsonb, 1
  ) ON CONFLICT (id) DO NOTHING;
  SELECT * INTO v_avail FROM public.availability WHERE id = v_avail_id FOR UPDATE;
  IF v_avail.is_blocked THEN
    RAISE EXCEPTION 'هذا التاريخ غير متاح في المدينة المختارة.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements_text(v_avail.blocked_slots) s
    WHERE s = p_event_time
  ) THEN
    RAISE EXCEPTION 'هذا التوقيت غير متاح في اليوم المختار.';
  END IF;
  SELECT count(*) INTO v_count
  FROM jsonb_array_elements_text(v_avail.booked_slots) s
  WHERE s = p_event_time;
  IF v_count >= COALESCE(v_avail.max_bookings_per_slot, 1) THEN
    RAISE EXCEPTION 'هذا التوقيت محجوز بالكامل في اليوم المختار.';
  END IF;
  UPDATE public.availability
  SET booked_slots = booked_slots || jsonb_build_array(p_event_time)
  WHERE id = v_avail_id;
  RETURN jsonb_build_object('reserved', true, 'availabilityId', v_avail_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.release_package_order_slot(
  p_city text,
  p_event_date date,
  p_event_time text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_avail_id text := p_city || '_' || to_char(p_event_date, 'YYYY-MM-DD');
  v_avail public.availability%ROWTYPE;
  v_next jsonb := '[]'::jsonb;
  v_removed boolean := false;
  v_slot text;
BEGIN
  SELECT * INTO v_avail FROM public.availability WHERE id = v_avail_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  FOR v_slot IN SELECT * FROM jsonb_array_elements_text(v_avail.booked_slots)
  LOOP
    IF NOT v_removed AND v_slot = p_event_time THEN
      v_removed := true;
    ELSE
      v_next := v_next || jsonb_build_array(v_slot);
    END IF;
  END LOOP;
  UPDATE public.availability SET booked_slots = v_next WHERE id = v_avail_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_package_order_slot(text, date, text, text)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_package_order_slot(text, date, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_package_order_slot(text, date, text, text)
  TO service_role;
GRANT EXECUTE ON FUNCTION public.release_package_order_slot(text, date, text)
  TO service_role;

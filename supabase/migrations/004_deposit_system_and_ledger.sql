-- ============================================================================
-- ERTAH (ارتاح) — Migration 004: Deposit System, Unified Payment Ledger &
-- Simplified Dynamic Checkout Metadata
-- Non-destructive incremental migration (safe on existing live data)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Store-level Deposit Settings (NO hardcoded/invented percentage or amount)
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS deposit_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deposit_type text NOT NULL DEFAULT 'percentage',
  ADD COLUMN IF NOT EXISTS deposit_value numeric(10, 2) NULL;

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_deposit_type_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_deposit_type_check
  CHECK (deposit_type IN ('percentage', 'fixed'));

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_deposit_value_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_deposit_value_check
  CHECK (
    deposit_value IS NULL
    OR (
      deposit_value > 0
      AND (deposit_type <> 'percentage' OR deposit_value <= 100)
    )
  );

-- ----------------------------------------------------------------------------
-- 2. Per-Package & Per-Service Deposit Overrides + Checkout Field Flags
-- ----------------------------------------------------------------------------
ALTER TABLE public.packages
  ADD COLUMN IF NOT EXISTS deposit_mode text NOT NULL DEFAULT 'inherit',
  ADD COLUMN IF NOT EXISTS deposit_value numeric(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS requires_schedule boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS requires_hall boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS requires_guest_info boolean NOT NULL DEFAULT false;

ALTER TABLE public.packages DROP CONSTRAINT IF EXISTS packages_deposit_mode_check;
ALTER TABLE public.packages
  ADD CONSTRAINT packages_deposit_mode_check
  CHECK (deposit_mode IN ('inherit', 'disabled', 'percentage', 'fixed'));

ALTER TABLE public.packages DROP CONSTRAINT IF EXISTS packages_deposit_value_check;
ALTER TABLE public.packages
  ADD CONSTRAINT packages_deposit_value_check
  CHECK (
    deposit_value IS NULL
    OR (
      deposit_value > 0
      AND (deposit_mode <> 'percentage' OR deposit_value <= 100)
    )
  );

ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS deposit_mode text NOT NULL DEFAULT 'inherit',
  ADD COLUMN IF NOT EXISTS deposit_value numeric(10, 2) NULL,
  ADD COLUMN IF NOT EXISTS requires_schedule boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS requires_hall boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS requires_guest_info boolean NOT NULL DEFAULT false;

ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_deposit_mode_check;
ALTER TABLE public.services
  ADD CONSTRAINT services_deposit_mode_check
  CHECK (deposit_mode IN ('inherit', 'disabled', 'percentage', 'fixed'));

ALTER TABLE public.services DROP CONSTRAINT IF EXISTS services_deposit_value_check;
ALTER TABLE public.services
  ADD CONSTRAINT services_deposit_value_check
  CHECK (
    deposit_value IS NULL
    OR (
      deposit_value > 0
      AND (deposit_mode <> 'percentage' OR deposit_value <= 100)
    )
  );

-- ----------------------------------------------------------------------------
-- 3. Update Safe Public Settings Reader (exposes non-sensitive deposit config)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_store_settings()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT jsonb_build_object(
        'id', s.id,
        'store_name_ar', s.store_name_ar,
        'store_name_en', s.store_name_en,
        'whatsapp', s.whatsapp,
        'snapchat', s.snapchat,
        'tiktok', s.tiktok,
        'cities', s.cities,
        'working_hours', s.working_hours,
        'cash_payment_policy', s.cash_payment_policy,
        'deposit_enabled', s.deposit_enabled,
        'deposit_type', s.deposit_type,
        'deposit_value', s.deposit_value,
        'hero_title', s.hero_title,
        'hero_subtitle', s.hero_subtitle,
        'hero_image_url', s.hero_image_url,
        'hero_banners', s.hero_banners,
        'promo_banner', s.promo_banner,
        'about_content', s.about_content,
        'booking_policy', s.booking_policy,
        'cancellation_policy', s.cancellation_policy,
        'terms_of_use', s.terms_of_use,
        'privacy_policy', s.privacy_policy,
        'updated_at', s.updated_at
      )
      FROM public.store_settings s
      WHERE s.id = 'main'
      LIMIT 1
    ),
    '{}'::jsonb
  );
$$;

REVOKE ALL ON FUNCTION public.get_public_store_settings() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_store_settings() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Financial / Deposit Columns & Optional Scheduling on package_orders & bookings
-- ----------------------------------------------------------------------------
ALTER TABLE public.package_orders
  ALTER COLUMN event_type SET DEFAULT '',
  ALTER COLUMN event_date DROP NOT NULL,
  ALTER COLUMN event_time SET DEFAULT '',
  ALTER COLUMN hall_name SET DEFAULT '',
  ALTER COLUMN guest_count DROP NOT NULL,
  ALTER COLUMN guest_count SET DEFAULT NULL;

ALTER TABLE public.package_orders DROP CONSTRAINT IF EXISTS package_orders_guest_count_check;
ALTER TABLE public.package_orders
  ADD CONSTRAINT package_orders_guest_count_check
  CHECK (guest_count IS NULL OR guest_count > 0);

ALTER TABLE public.package_orders
  ADD COLUMN IF NOT EXISTS deposit_required numeric(10, 2) NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  ADD COLUMN IF NOT EXISTS paid_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  ADD COLUMN IF NOT EXISTS deposit_status text NOT NULL DEFAULT 'not_required';

ALTER TABLE public.package_orders DROP CONSTRAINT IF EXISTS package_orders_deposit_status_check;
ALTER TABLE public.package_orders
  ADD CONSTRAINT package_orders_deposit_status_check
  CHECK (deposit_status IN ('not_required', 'awaiting_deposit', 'pending_verification', 'deposit_confirmed', 'rejected', 'refunded'));

ALTER TABLE public.package_orders DROP CONSTRAINT IF EXISTS package_orders_payment_status_check;
ALTER TABLE public.package_orders
  ADD CONSTRAINT package_orders_payment_status_check
  CHECK (payment_status IN ('cash_on_agreement', 'awaiting_deposit', 'pending_verification', 'deposit_confirmed', 'paid', 'rejected', 'refunded')) NOT VALID;

ALTER TABLE public.bookings
  ALTER COLUMN event_date DROP NOT NULL,
  ALTER COLUMN start_time SET DEFAULT '',
  ALTER COLUMN hall_address SET DEFAULT '',
  ALTER COLUMN hall_name SET DEFAULT '',
  ALTER COLUMN event_type SET DEFAULT '',
  ALTER COLUMN guest_count DROP NOT NULL,
  ALTER COLUMN guest_count SET DEFAULT NULL;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_guest_count_check;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_guest_count_check
  CHECK (guest_count IS NULL OR guest_count > 0);

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS deposit_required numeric(10, 2) NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  ADD COLUMN IF NOT EXISTS paid_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  ADD COLUMN IF NOT EXISTS remaining_amount numeric(10, 2) NOT NULL DEFAULT 0 CHECK (remaining_amount >= 0),
  ADD COLUMN IF NOT EXISTS deposit_status text NOT NULL DEFAULT 'not_required';

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_deposit_status_check;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_deposit_status_check
  CHECK (deposit_status IN ('not_required', 'awaiting_deposit', 'pending_verification', 'deposit_confirmed', 'rejected', 'refunded'));

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS bookings_payment_status_check;
ALTER TABLE public.bookings
  ADD CONSTRAINT bookings_payment_status_check
  CHECK (payment_status IN ('unpaid', 'awaiting_deposit', 'pending_verification', 'deposit_confirmed', 'paid', 'rejected', 'refunded')) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_package_orders_deposit_status
  ON public.package_orders (deposit_status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_deposit_status
  ON public.bookings (deposit_status, created_at DESC);

-- Historical status constraints below are NOT VALID to avoid rejecting old rows;
-- PostgreSQL still enforces them for new or updated rows.
-- ----------------------------------------------------------------------------
-- 5. Extend Existing public.payments as Unified Payment Ledger (NO Duplicate Table)
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ALTER COLUMN booking_id DROP NOT NULL,
  ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS package_order_id text NULL REFERENCES public.package_orders(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS payment_kind text NOT NULL DEFAULT 'full',
  ADD COLUMN IF NOT EXISTS receipt_path text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS account_holder text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS transfer_ref text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS review_notes text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS paid_at timestamptz NULL;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_payment_kind_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_payment_kind_check
  CHECK (payment_kind IN ('full', 'deposit', 'remaining', 'additional', 'refund'));

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN ('unpaid', 'pending_verification', 'paid', 'rejected', 'refunded')) NOT VALID;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_parent_ref;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_parent_ref
  CHECK (booking_id IS NOT NULL OR package_order_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS idx_payments_package_order
  ON public.payments (package_order_id, created_at DESC)
  WHERE package_order_id IS NOT NULL;

-- Lookup indexes are always safe. Unique indexes are created only when
-- historical data has no duplicates; no existing payment rows are deleted.
CREATE INDEX IF NOT EXISTS idx_payments_booking_deposit_lookup
  ON public.payments (booking_id, created_at DESC)
  WHERE booking_id IS NOT NULL AND payment_kind = 'deposit';

CREATE INDEX IF NOT EXISTS idx_payments_order_deposit_lookup
  ON public.payments (package_order_id, created_at DESC)
  WHERE package_order_id IS NOT NULL AND payment_kind = 'deposit';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.payments
    WHERE booking_id IS NOT NULL
      AND payment_kind = 'deposit'
      AND status IN ('unpaid', 'pending_verification', 'paid')
    GROUP BY booking_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_booking_active_deposit
      ON public.payments (booking_id)
      WHERE booking_id IS NOT NULL
        AND payment_kind = 'deposit'
        AND status IN ('unpaid', 'pending_verification', 'paid');
  ELSE
    RAISE WARNING 'Unique booking deposit index skipped: historical duplicate deposit rows need review.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.payments
    WHERE package_order_id IS NOT NULL
      AND payment_kind = 'deposit'
      AND status IN ('unpaid', 'pending_verification', 'paid')
    GROUP BY package_order_id
    HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_order_active_deposit
      ON public.payments (package_order_id)
      WHERE package_order_id IS NOT NULL
        AND payment_kind = 'deposit'
        AND status IN ('unpaid', 'pending_verification', 'paid');
  ELSE
    RAISE WARNING 'Unique package-order deposit index skipped: historical duplicate deposit rows need review.';
  END IF;
END;
$$;

-- Update RLS on payments so owners can read ledger rows for either bookings or package_orders
DROP POLICY IF EXISTS "Payments read owner or admin" ON public.payments;
CREATE POLICY "Payments read owner or admin" ON public.payments
  FOR SELECT USING (
    public.is_admin()
    OR (auth.uid() IS NOT NULL AND auth.uid() = user_id)
    OR (
      auth.uid() IS NOT NULL
      AND package_order_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.package_orders po
        WHERE po.id = package_order_id
          AND po.user_id = auth.uid()
      )
    )
  );

-- ----------------------------------------------------------------------------
-- Backfill balances from the payment ledger.
-- Existing partial payments are preserved; legacy fully-paid records without
-- ledger rows retain their paid status as a compatibility fallback.
UPDATE public.package_orders po
SET
  paid_amount = CASE
    WHEN COALESCE(ledger.paid_total, 0) > 0
      THEN LEAST(COALESCE(po.total_amount, 0), ledger.paid_total)
    WHEN po.payment_status = 'paid'
      THEN COALESCE(po.total_amount, 0)
    ELSE 0
  END,
  remaining_amount = GREATEST(
    0,
    COALESCE(po.total_amount, 0) -
    CASE
      WHEN COALESCE(ledger.paid_total, 0) > 0
        THEN LEAST(COALESCE(po.total_amount, 0), ledger.paid_total)
      WHEN po.payment_status = 'paid'
        THEN COALESCE(po.total_amount, 0)
      ELSE 0
    END
  )
FROM (
  SELECT package_order_id,
         SUM(amount) FILTER (WHERE status = 'paid' AND payment_kind <> 'refund') AS paid_total
  FROM public.payments
  WHERE package_order_id IS NOT NULL
  GROUP BY package_order_id
) ledger
WHERE ledger.package_order_id = po.id
  AND po.paid_amount = 0
  AND po.remaining_amount = 0;

UPDATE public.package_orders po
SET
  paid_amount = CASE
    WHEN po.payment_status = 'paid' THEN COALESCE(po.total_amount, 0)
    ELSE 0
  END,
  remaining_amount = CASE
    WHEN po.payment_status = 'paid' THEN 0
    ELSE COALESCE(po.total_amount, 0)
  END
WHERE po.paid_amount = 0
  AND po.remaining_amount = 0
  AND NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.package_order_id = po.id
  );

UPDATE public.bookings b
SET
  paid_amount = CASE
    WHEN COALESCE(ledger.paid_total, 0) > 0
      THEN LEAST(COALESCE(b.total_amount, 0), ledger.paid_total)
    WHEN b.payment_status = 'paid'
      THEN COALESCE(b.total_amount, 0)
    ELSE 0
  END,
  remaining_amount = GREATEST(
    0,
    COALESCE(b.total_amount, 0) -
    CASE
      WHEN COALESCE(ledger.paid_total, 0) > 0
        THEN LEAST(COALESCE(b.total_amount, 0), ledger.paid_total)
      WHEN b.payment_status = 'paid'
        THEN COALESCE(b.total_amount, 0)
      ELSE 0
    END
  )
FROM (
  SELECT booking_id,
         SUM(amount) FILTER (WHERE status = 'paid' AND payment_kind <> 'refund') AS paid_total
  FROM public.payments
  WHERE booking_id IS NOT NULL
  GROUP BY booking_id
) ledger
WHERE ledger.booking_id = b.id
  AND b.paid_amount = 0
  AND b.remaining_amount = 0;

UPDATE public.bookings b
SET
  paid_amount = CASE
    WHEN b.payment_status = 'paid' THEN COALESCE(b.total_amount, 0)
    ELSE 0
  END,
  remaining_amount = CASE
    WHEN b.payment_status = 'paid' THEN 0
    ELSE COALESCE(b.total_amount, 0)
  END
WHERE b.paid_amount = 0
  AND b.remaining_amount = 0
  AND NOT EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.booking_id = b.id
  );


-- 6. Server-side Deposit Calculation Function (PostgreSQL)
--    Never hardcodes defaults; throws clean error if enabled without value > 0.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_ertah_deposit(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_store public.store_settings%ROWTYPE;
  v_item jsonb;
  v_pkg public.packages%ROWTYPE;
  v_svc public.services%ROWTYPE;
  v_qty integer;
  v_line_total numeric(10, 2);
  v_mode text;
  v_val numeric(10, 2);
  v_total numeric(10, 2) := 0;
  v_deposit_sum numeric(10, 2) := 0;
  v_inherit_priced_sum numeric(10, 2) := 0;
  v_item_name text;
BEGIN
  SELECT * INTO v_store FROM public.store_settings WHERE id = 'main' LIMIT 1;

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('totalAmount', 0, 'depositRequired', 0, 'depositActive', false);
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(1, COALESCE((v_item ->> 'quantity')::integer, 1));
    v_line_total := 0;
    v_mode := 'inherit';
    v_val := NULL;
    v_item_name := COALESCE(v_item ->> 'name', '');

    IF (v_item ->> 'itemType') = 'package' THEN
      SELECT * INTO v_pkg FROM public.packages WHERE id = (v_item ->> 'refId');
      IF FOUND THEN
        v_item_name := v_pkg.name;
        v_mode := COALESCE(v_pkg.deposit_mode, 'inherit');
        v_val := v_pkg.deposit_value;
        IF v_pkg.price IS NOT NULL AND v_pkg.price > 0 THEN
          v_line_total := ROUND(v_pkg.price * LEAST(v_qty, 10), 2);
        END IF;
      END IF;
    ELSE
      SELECT * INTO v_svc FROM public.services WHERE id = (v_item ->> 'refId');
      IF FOUND THEN
        v_item_name := v_svc.name;
        v_mode := COALESCE(v_svc.deposit_mode, 'inherit');
        v_val := v_svc.deposit_value;
        IF v_svc.price IS NOT NULL AND v_svc.price > 0 THEN
          IF NOT v_svc.allow_quantity THEN
            v_qty := 1;
          ELSE
            v_qty := LEAST(v_qty, GREATEST(1, COALESCE(v_svc.max_quantity, 20)));
          END IF;
          v_line_total := ROUND(v_svc.price * v_qty, 2);
        END IF;
      END IF;
    END IF;

    IF v_line_total > 0 THEN
      v_total := v_total + v_line_total;
      IF v_mode = 'disabled' THEN
        NULL;
      ELSIF v_mode = 'percentage' THEN
        IF v_val IS NULL OR v_val <= 0 OR v_val > 100 THEN
          RAISE EXCEPTION 'تم تفعيل العربون بنسبة مئوية للبند "%" دون تحديد نسبة صالحة من الإدارة.', v_item_name;
        END IF;
        v_deposit_sum := v_deposit_sum + ROUND(v_line_total * (v_val / 100.0), 2);
      ELSIF v_mode = 'fixed' THEN
        IF v_val IS NULL OR v_val <= 0 THEN
          RAISE EXCEPTION 'تم تفعيل العربون بمبلغ ثابت للبند "%" دون تحديد قيمة صالحة من الإدارة.', v_item_name;
        END IF;
        v_deposit_sum := v_deposit_sum + LEAST(v_line_total, ROUND(v_val, 2));
      ELSE
        -- Inherit store default deposit setting
        IF COALESCE(v_store.deposit_enabled, false) THEN
          IF v_store.deposit_value IS NULL OR v_store.deposit_value <= 0 THEN
            RAISE EXCEPTION 'تم تفعيل نظام العربون العام دون تحديد نسبة أو مبلغ في إعدادات المتجر.';
          END IF;
          IF v_store.deposit_type = 'percentage' THEN
            IF v_store.deposit_value > 100 THEN
              RAISE EXCEPTION 'نسبة العربون العامة غير صالحة.';
            END IF;
            v_deposit_sum := v_deposit_sum + ROUND(v_line_total * (v_store.deposit_value / 100.0), 2);
          ELSE
            v_inherit_priced_sum := v_inherit_priced_sum + v_line_total;
          END IF;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- Global fixed deposit applies once across the combined inherit-mode items (capped at their sum)
  IF v_inherit_priced_sum > 0 AND COALESCE(v_store.deposit_enabled, false) AND v_store.deposit_type = 'fixed' THEN
    v_deposit_sum := v_deposit_sum + LEAST(v_inherit_priced_sum, ROUND(v_store.deposit_value, 2));
  END IF;

  v_deposit_sum := LEAST(v_total, ROUND(GREATEST(0, v_deposit_sum), 2));

  RETURN jsonb_build_object(
    'totalAmount', v_total,
    'depositRequired', v_deposit_sum,
    'depositActive', v_deposit_sum > 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.compute_ertah_deposit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_ertah_deposit(jsonb) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. Update create_ertah_booking to enforce server deposit & optional fields
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_ertah_booking(
  p_city text,
  p_event_date date,
  p_start_time text,
  p_end_time text,
  p_duration_hours integer,
  p_hall_name text,
  p_hall_address text,
  p_guest_count integer,
  p_event_type text,
  p_customer_name text,
  p_customer_phone text,
  p_customer_email text,
  p_notes text,
  p_payment_method text,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_avail_id text := CASE WHEN p_event_date IS NOT NULL THEN p_city || '_' || to_char(p_event_date, 'YYYY-MM-DD') ELSE '' END;
  v_avail public.availability%ROWTYPE;
  v_booked_count integer := 0;
  v_item jsonb;
  v_pkg public.packages%ROWTYPE;
  v_svc public.services%ROWTYPE;
  v_qty integer;
  v_unit_price numeric(10, 2);
  v_line_total numeric(10, 2);
  v_total numeric(10, 2) := 0;
  v_summary jsonb := '[]'::jsonb;
  v_requires_schedule boolean := false;
  v_deposit_calc jsonb;
  v_deposit_required numeric(10, 2) := 0;
  v_deposit_status text := 'not_required';
  v_init_payment_status text := 'unpaid';
  v_payment_kind text := 'full';
  v_payment_amount numeric(10, 2) := 0;
  v_booking_id text := 'bkg-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
  v_order_id text := 'ord-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
  v_payment_id text := 'pay-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
  v_ref text := 'ERT-' || to_char(now(), 'YYMMDD') || '-' || lpad((floor(1000 + random() * 9000))::text, 4, '0');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لإتمام الحجز.';
  END IF;
  IF p_city NOT IN ('makkah', 'jeddah') THEN
    RAISE EXCEPTION 'الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.';
  END IF;
  IF p_payment_method NOT IN ('cash', 'bank_transfer') THEN
    RAISE EXCEPTION 'طريقة الدفع المسموحة هي الدفع النقدي أو التحويل البنكي فقط.';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'سلة الطلبات فارغة.';
  END IF;

  -- Check whether any selected item requires date/time slot scheduling
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF (v_item ->> 'itemType') = 'package' THEN
      SELECT requires_schedule INTO v_pkg.requires_schedule FROM public.packages WHERE id = (v_item ->> 'refId');
      IF FOUND AND COALESCE(v_pkg.requires_schedule, true) THEN
        v_requires_schedule := true;
      END IF;
    ELSE
      SELECT requires_schedule INTO v_svc.requires_schedule FROM public.services WHERE id = (v_item ->> 'refId');
      IF FOUND AND COALESCE(v_svc.requires_schedule, true) THEN
        v_requires_schedule := true;
      END IF;
    END IF;
  END LOOP;

  IF v_requires_schedule OR (p_event_date IS NOT NULL AND trim(COALESCE(p_start_time, '')) <> '') THEN
    IF p_event_date IS NULL OR trim(COALESCE(p_start_time, '')) = '' THEN
      RAISE EXCEPTION 'يرجى تحديد تاريخ ووقت المناسبة للخدمات المختارة.';
    END IF;
    IF p_event_date < current_date THEN
      RAISE EXCEPTION 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.';
    END IF;

    INSERT INTO public.availability (id, date, city, is_blocked, blocked_slots, booked_slots, max_bookings_per_slot)
    VALUES (v_avail_id, p_event_date, p_city, false, '[]'::jsonb, '[]'::jsonb, 1)
    ON CONFLICT (id) DO NOTHING;

    SELECT * INTO v_avail FROM public.availability WHERE id = v_avail_id FOR UPDATE;

    IF v_avail.is_blocked THEN
      RAISE EXCEPTION 'هذا التاريخ محجوب أو غير متاح حسب جدول الإدارة في هذه المدينة.';
    END IF;

    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_avail.blocked_slots) s WHERE s = p_start_time) THEN
      RAISE EXCEPTION 'هذا التوقيت غير متاح في اليوم المختار، يرجى اختيار توقيت آخر.';
    END IF;

    SELECT count(*) INTO v_booked_count
    FROM jsonb_array_elements_text(v_avail.booked_slots) s
    WHERE s = p_start_time;

    IF v_booked_count >= v_avail.max_bookings_per_slot THEN
      RAISE EXCEPTION 'عذراً، يوجد حجز متعارض في نفس المدينة والتاريخ والوقت المختار. يرجى اختيار موعد آخر.';
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := GREATEST(1, COALESCE((v_item ->> 'quantity')::integer, 1));
    IF (v_item ->> 'itemType') = 'package' THEN
      SELECT * INTO v_pkg FROM public.packages WHERE id = (v_item ->> 'refId');
      IF NOT FOUND OR NOT v_pkg.is_active OR v_pkg.price IS NULL OR v_pkg.price <= 0 THEN
        RAISE EXCEPTION 'الباقة "%" غير مفعلة أو لم يُحدد سعرها من الإدارة بعد.', COALESCE(v_item ->> 'name', '');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_pkg.cities) c WHERE c = p_city) THEN
        RAISE EXCEPTION 'الباقة "%" غير متوفرة في المدينة المختارة.', v_pkg.name;
      END IF;
      v_qty := LEAST(v_qty, 10);
      v_unit_price := v_pkg.price;
      v_line_total := v_unit_price * v_qty;
      v_summary := v_summary || jsonb_build_object(
        'itemType', 'package',
        'refId', v_pkg.id,
        'name', v_pkg.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total
      );
    ELSE
      SELECT * INTO v_svc FROM public.services WHERE id = (v_item ->> 'refId');
      IF NOT FOUND OR NOT v_svc.is_active OR v_svc.price IS NULL OR v_svc.price <= 0 THEN
        RAISE EXCEPTION 'الخدمة "%" غير مفعلة أو لم يُحدد سعرها من الإدارة بعد.', COALESCE(v_item ->> 'name', '');
      END IF;
      IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_svc.cities) c WHERE c = p_city) THEN
        RAISE EXCEPTION 'الخدمة "%" غير متوفرة في المدينة المختارة.', v_svc.name;
      END IF;
      IF NOT v_svc.allow_quantity THEN
        v_qty := 1;
      ELSE
        v_qty := LEAST(v_qty, GREATEST(1, COALESCE(v_svc.max_quantity, 20)));
      END IF;
      v_unit_price := v_svc.price;
      v_line_total := v_unit_price * v_qty;
      v_summary := v_summary || jsonb_build_object(
        'itemType', 'service',
        'refId', v_svc.id,
        'name', v_svc.name,
        'quantity', v_qty,
        'unitPrice', v_unit_price,
        'lineTotal', v_line_total
      );
    END IF;
    v_total := v_total + v_line_total;
  END LOOP;

  IF v_total <= 0 THEN
    RAISE EXCEPTION 'يجب أن يكون إجمالي الطلب أكبر من صفر.';
  END IF;

  -- Server-only authoritative deposit calculation
  v_deposit_calc := public.compute_ertah_deposit(p_items);
  v_deposit_required := LEAST(v_total, COALESCE((v_deposit_calc ->> 'depositRequired')::numeric, 0));

  IF v_deposit_required > 0 THEN
    v_deposit_status := 'awaiting_deposit';
    v_init_payment_status := 'awaiting_deposit';
    v_payment_kind := 'deposit';
    v_payment_amount := v_deposit_required;
  ELSE
    v_deposit_status := 'not_required';
    v_init_payment_status := 'unpaid';
    v_payment_kind := 'full';
    v_payment_amount := v_total;
  END IF;

  IF v_requires_schedule OR (p_event_date IS NOT NULL AND trim(COALESCE(p_start_time, '')) <> '') THEN
    UPDATE public.availability
    SET booked_slots = v_avail.booked_slots || jsonb_build_array(p_start_time)
    WHERE id = v_avail_id;
  END IF;

  INSERT INTO public.bookings (
    id, reference_number, user_id, city, event_date, start_time, end_time,
    duration_hours, hall_name, hall_address, guest_count, event_type,
    customer_name, customer_phone, customer_email, notes, items_summary,
    total_amount, deposit_required, paid_amount, remaining_amount, deposit_status,
    status, payment_method, payment_status
  ) VALUES (
    v_booking_id, v_ref, v_uid, p_city, p_event_date, COALESCE(trim(p_start_time), ''), COALESCE(p_end_time, ''),
    COALESCE(p_duration_hours, 6), COALESCE(trim(p_hall_name), ''), COALESCE(trim(p_hall_address), ''),
    CASE WHEN p_guest_count IS NOT NULL AND p_guest_count > 0 THEN p_guest_count ELSE NULL END,
    COALESCE(trim(p_event_type), ''),
    trim(p_customer_name), trim(p_customer_phone), COALESCE(trim(p_customer_email), ''), COALESCE(trim(p_notes), ''), v_summary,
    v_total, v_deposit_required, 0, v_total, v_deposit_status,
    'new', p_payment_method, v_init_payment_status
  );

  INSERT INTO public.orders (id, order_number, user_id, booking_id, subtotal, total, status)
  VALUES (v_order_id, v_ref, v_uid, v_booking_id, v_total, v_total, 'pending');

  INSERT INTO public.payments (
    id, booking_id, package_order_id, user_id, method, payment_kind, amount, status
  )
  VALUES (
    v_payment_id, v_booking_id, NULL, v_uid, p_payment_method, v_payment_kind, v_payment_amount, 'unpaid'
  );

  FOR v_item IN SELECT * FROM jsonb_array_elements(v_summary)
  LOOP
    INSERT INTO public.booking_items (id, booking_id, user_id, item_type, ref_id, name, quantity, unit_price, total_price)
    VALUES (
      'bki-' || substr(md5(random()::text), 1, 10),
      v_booking_id, v_uid,
      v_item ->> 'itemType', v_item ->> 'refId', v_item ->> 'name',
      (v_item ->> 'quantity')::integer, (v_item ->> 'unitPrice')::numeric, (v_item ->> 'lineTotal')::numeric
    );

    INSERT INTO public.order_items (id, order_id, user_id, item_type, ref_id, name, quantity, unit_price, line_total)
    VALUES (
      'odi-' || substr(md5(random()::text), 1, 10),
      v_order_id, v_uid,
      v_item ->> 'itemType', v_item ->> 'refId', v_item ->> 'name',
      (v_item ->> 'quantity')::integer, (v_item ->> 'unitPrice')::numeric, (v_item ->> 'lineTotal')::numeric
    );
  END LOOP;

  INSERT INTO public.carts (user_id, items)
  VALUES (v_uid, '[]'::jsonb)
  ON CONFLICT (user_id) DO UPDATE SET items = '[]'::jsonb;

  INSERT INTO public.notifications (id, target_role, user_id, created_by, title, message, type, related_booking_id, is_read)
  VALUES (
    'ntf-' || substr(md5(random()::text), 1, 12),
    'admin', v_uid, v_uid::text,
    'حجز جديد برقم ' || v_ref,
    'طلب حجز جديد من ' || trim(p_customer_name) || ' في ' || CASE WHEN p_city = 'makkah' THEN 'مكة المكرمة' ELSE 'جدة' END || COALESCE(' بتاريخ ' || to_char(p_event_date, 'YYYY-MM-DD'), '') || '.',
    'new_booking', v_booking_id, false
  );

  RETURN jsonb_build_object(
    'bookingId', v_booking_id,
    'paymentId', v_payment_id,
    'referenceNumber', v_ref,
    'totalAmount', v_total,
    'depositRequired', v_deposit_required,
    'paidAmount', 0,
    'remainingAmount', v_total,
    'depositStatus', v_deposit_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_ertah_booking(text, date, text, text, integer, text, text, integer, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ertah_booking(text, date, text, text, integer, text, text, integer, text, text, text, text, text, text, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.cancel_ertah_booking(p_booking_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_booking public.bookings%ROWTYPE;
  v_avail_id text;
  v_avail public.availability%ROWTYPE;
  v_next_slots jsonb := '[]'::jsonb;
  v_removed boolean := false;
  v_slot text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'الحجز غير موجود';
  END IF;
  IF v_booking.user_id <> v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'لا تملك صلاحية إلغاء هذا الحجز';
  END IF;
  IF v_booking.status NOT IN ('new', 'pending_review', 'pending_confirmation') THEN
    RAISE EXCEPTION 'لا يمكن إلغاء الحجز في حالته الحالية.';
  END IF;

  UPDATE public.bookings SET status = 'cancelled' WHERE id = p_booking_id;
  UPDATE public.orders SET status = 'cancelled' WHERE booking_id = p_booking_id;

  IF v_booking.event_date IS NOT NULL AND COALESCE(trim(v_booking.start_time), '') <> '' THEN
    v_avail_id := v_booking.city || '_' || to_char(v_booking.event_date, 'YYYY-MM-DD');
    SELECT * INTO v_avail FROM public.availability WHERE id = v_avail_id FOR UPDATE;
    IF FOUND THEN
      FOR v_slot IN SELECT * FROM jsonb_array_elements_text(v_avail.booked_slots)
      LOOP
        IF NOT v_removed AND v_slot = v_booking.start_time THEN
          v_removed := true;
        ELSE
          v_next_slots := v_next_slots || jsonb_build_array(v_slot);
        END IF;
      END LOOP;
      UPDATE public.availability SET booked_slots = v_next_slots WHERE id = v_avail_id;
    END IF;
  END IF;

  INSERT INTO public.notifications (id, target_role, user_id, created_by, title, message, type, related_booking_id, is_read)
  VALUES (
    'ntf-' || substr(md5(random()::text), 1, 12),
    'admin', v_booking.user_id, v_uid::text,
    'طلب إلغاء حجز (' || v_booking.reference_number || ')',
    'قام العميل ' || v_booking.customer_name || ' بإلغاء الحجز رقم ' || v_booking.reference_number || '.',
    'booking_cancelled', v_booking.id, false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_ertah_booking(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_ertah_booking(text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. Update submit_ertah_transfer to support deposit awaiting state & receipt link
--    NEVER auto-confirms booking or paid_amount upon receipt upload.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.submit_ertah_transfer(
  p_booking_id text,
  p_payment_id text,
  p_bank_name text,
  p_account_holder text,
  p_transfer_ref text,
  p_receipt_path text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, storage
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_booking public.bookings%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_path text := trim(COALESCE(p_receipt_path, ''));
  v_transfer_id text := 'txf-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'غير مصرح';
  END IF;

  IF length(trim(COALESCE(p_bank_name, ''))) < 2 OR length(trim(COALESCE(p_account_holder, ''))) < 2 THEN
    RAISE EXCEPTION 'يرجى إدخال اسم البنك واسم صاحب الحساب المحوَّل منه.';
  END IF;

  IF v_path = '' OR v_path ~* '^data:' OR v_path ~* '^https?://' OR v_path LIKE '%..%' OR left(v_path, 1) = '/' THEN
    RAISE EXCEPTION 'يجب رفع إيصال التحويل إلى مخزن الإيصالات الخاص وإرسال مسار الملف فقط.';
  END IF;

  IF split_part(v_path, '/', 1) <> v_uid::text THEN
    RAISE EXCEPTION 'مسار ملف الإيصال غير مصرح به لهذا الحساب.';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects obj
    WHERE obj.bucket_id = 'ertah-receipts'
      AND obj.name = v_path
  ) THEN
    RAISE EXCEPTION 'ملف الإيصال غير موجود في مخزن الإيصالات الخاص.';
  END IF;

  SELECT * INTO v_booking FROM public.bookings WHERE id = p_booking_id FOR UPDATE;
  IF NOT FOUND OR v_booking.user_id <> v_uid THEN
    RAISE EXCEPTION 'الحجز غير موجود أو غير مملوك لهذا الحساب.';
  END IF;
  IF v_booking.status = 'cancelled' THEN
    RAISE EXCEPTION 'لا يمكن رفع إيصال لحجز ملغى.';
  END IF;
  IF v_booking.payment_method <> 'bank_transfer' THEN
    RAISE EXCEPTION 'طريقة الدفع المختارة لهذا الحجز ليست تحويلاً بنكياً.';
  END IF;
  IF v_booking.payment_status NOT IN ('unpaid', 'awaiting_deposit', 'rejected') THEN
    RAISE EXCEPTION 'حالة الدفع الحالية للحجز لا تسمح برفع إيصال جديد.';
  END IF;

  SELECT * INTO v_payment FROM public.payments WHERE id = p_payment_id FOR UPDATE;
  IF NOT FOUND OR v_payment.booking_id <> p_booking_id OR v_payment.user_id <> v_uid THEN
    RAISE EXCEPTION 'سجل الدفع غير مطابق للحجز أو لهذا الحساب.';
  END IF;
  IF v_payment.method <> 'bank_transfer' THEN
    RAISE EXCEPTION 'سجل الدفع لا يخص التحويل البنكي.';
  END IF;
  IF v_payment.status NOT IN ('unpaid', 'rejected') THEN
    RAISE EXCEPTION 'حالة الدفع الحالية لا تسمح برفع إيصال جديد.';
  END IF;

  INSERT INTO public.bank_transfers (
    id, booking_id, payment_id, user_id, bank_name, account_holder, transfer_ref, receipt_path, receipt_data_url, status
  ) VALUES (
    v_transfer_id, p_booking_id, p_payment_id, v_uid,
    trim(p_bank_name), trim(p_account_holder), COALESCE(trim(p_transfer_ref), ''), v_path, '', 'pending_verification'
  );

  UPDATE public.bookings
  SET
    payment_status = 'pending_verification',
    deposit_status = CASE WHEN v_booking.deposit_required > 0 THEN 'pending_verification' ELSE deposit_status END
  WHERE id = p_booking_id;

  UPDATE public.payments
  SET
    status = 'pending_verification',
    receipt_path = v_path,
    bank_name = trim(p_bank_name),
    account_holder = trim(p_account_holder),
    transfer_ref = COALESCE(trim(p_transfer_ref), '')
  WHERE id = p_payment_id;

  INSERT INTO public.notifications (id, target_role, user_id, created_by, title, message, type, related_booking_id, is_read)
  VALUES (
    'ntf-' || substr(md5(random()::text), 1, 12),
    'admin', v_uid, v_uid::text,
    'إيصال تحويل بنكي جديد (' || v_booking.reference_number || ')',
    'قام العميل برفع إيصال التحويل البنكي للحجز رقم ' || v_booking.reference_number || ' للمراجعة والاعتماد.',
    'new_transfer', p_booking_id, false
  );

  RETURN v_transfer_id;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_ertah_transfer(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_ertah_transfer(text, text, text, text, text, text) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Atomic Admin Payment & Deposit Ledger RPC (bookings & package_orders)
--    Guards against duplicate deposit confirmations and overpayments.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_process_ertah_payment(
  p_target_type text,
  p_target_id text,
  p_action text,
  p_payment_id text DEFAULT NULL,
  p_method text DEFAULT 'cash',
  p_amount numeric DEFAULT NULL,
  p_notes text DEFAULT '',
  p_actor_email text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_actor text := COALESCE(NULLIF(trim(p_actor_email), ''), COALESCE(v_uid::text, 'admin'));
  v_total numeric(10, 2) := 0;
  v_dep_req numeric(10, 2) := 0;
  v_dep_status text := 'not_required';
  v_pay_method text := 'cash';
  v_owner_uid uuid := NULL;
  v_ref_num text := '';
  v_pay_row public.payments%ROWTYPE;
  v_paid_sum numeric(10, 2) := 0;
  v_refund_sum numeric(10, 2) := 0;
  v_net_paid numeric(10, 2) := 0;
  v_remaining numeric(10, 2) := 0;
  v_next_dep_status text;
  v_next_pay_status text;
  v_new_pay_id text;
  v_record_amount numeric(10, 2);
  v_record_kind text;
  v_booking public.bookings%ROWTYPE;
  v_order public.package_orders%ROWTYPE;
BEGIN
  -- Allow either authenticated verified admin OR service_role (where auth.uid() is NULL)
  IF v_uid IS NOT NULL AND NOT v_is_admin THEN
    RAISE EXCEPTION 'صلاحية الإدارة مطلوبة لإجراء العمليات المالية.';
  END IF;

  IF p_target_type NOT IN ('booking', 'package_order') THEN
    RAISE EXCEPTION 'نوع السجل غير مدعوم.';
  END IF;

  IF p_action NOT IN ('confirm_deposit', 'reject_receipt', 'record_payment', 'refund_deposit') THEN
    RAISE EXCEPTION 'الإجراء المالي غير مدعوم.';
  END IF;

  IF p_target_type = 'booking' THEN
    SELECT * INTO v_booking FROM public.bookings WHERE id = p_target_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الحجز غير موجود.';
    END IF;
    v_total := COALESCE(v_booking.total_amount, 0);
    v_dep_req := COALESCE(v_booking.deposit_required, 0);
    v_dep_status := COALESCE(v_booking.deposit_status, 'not_required');
    v_pay_method := v_booking.payment_method;
    v_owner_uid := v_booking.user_id;
    v_ref_num := v_booking.reference_number;
  ELSE
    SELECT * INTO v_order FROM public.package_orders WHERE id = p_target_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'الطلب غير موجود.';
    END IF;
    v_total := COALESCE(v_order.total_amount, 0);
    v_dep_req := COALESCE(v_order.deposit_required, 0);
    v_dep_status := COALESCE(v_order.deposit_status, 'not_required');
    v_pay_method := v_order.payment_method;
    v_owner_uid := v_order.user_id;
    v_ref_num := v_order.order_number;
  END IF;

  IF p_action = 'confirm_deposit' THEN
    IF v_dep_req <= 0 THEN
      RAISE EXCEPTION 'هذا الطلب لا يتطلب عربوناً مفعّلاً.';
    END IF;
    IF v_dep_status = 'deposit_confirmed' THEN
      RAISE EXCEPTION 'تم تأكيد العربون لهذا الطلب مسبقاً ولا يمكن تكرار التأكيد.';
    END IF;

    -- Locate existing pending/unpaid deposit row (preferring explicit p_payment_id) or prevent duplicate paid deposit
    IF p_target_type = 'booking' THEN
      IF EXISTS (SELECT 1 FROM public.payments WHERE booking_id = p_target_id AND payment_kind = 'deposit' AND status = 'paid') THEN
        RAISE EXCEPTION 'تم تسجيل دفعة العربون كمدفوعة مسبقاً.';
      END IF;
      IF p_payment_id IS NOT NULL AND trim(p_payment_id) <> '' THEN
        SELECT * INTO v_pay_row
        FROM public.payments
        WHERE id = trim(p_payment_id)
          AND booking_id = p_target_id
          AND payment_kind = 'deposit'
          AND status IN ('unpaid', 'pending_verification')
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'دفعة العربون المحددة لا تخص هذا الحجز أو لا تسمح حالتها بالتأكيد.';
        END IF;
      ELSE
        SELECT * INTO v_pay_row
        FROM public.payments
        WHERE booking_id = p_target_id
          AND payment_kind = 'deposit'
          AND status IN ('unpaid', 'pending_verification')
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE;
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM public.payments WHERE package_order_id = p_target_id AND payment_kind = 'deposit' AND status = 'paid') THEN
        RAISE EXCEPTION 'تم تسجيل دفعة العربون كمدفوعة مسبقاً.';
      END IF;
      IF p_payment_id IS NOT NULL AND trim(p_payment_id) <> '' THEN
        SELECT * INTO v_pay_row
        FROM public.payments
        WHERE id = trim(p_payment_id)
          AND package_order_id = p_target_id
          AND payment_kind = 'deposit'
          AND status IN ('unpaid', 'pending_verification')
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'دفعة العربون المحددة لا تخص هذا الطلب أو لا تسمح حالتها بالتأكيد.';
        END IF;
      ELSE
        SELECT * INTO v_pay_row
        FROM public.payments
        WHERE package_order_id = p_target_id
          AND payment_kind = 'deposit'
          AND status IN ('unpaid', 'pending_verification')
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE;
      END IF;
    END IF;

    IF FOUND THEN
      UPDATE public.payments
      SET status = 'paid',
          amount = v_dep_req,
          review_notes = COALESCE(NULLIF(trim(p_notes), ''), review_notes),
          verified_by = v_actor,
          paid_at = now()
      WHERE id = v_pay_row.id;

      IF p_target_type = 'booking' THEN
        UPDATE public.bank_transfers
        SET status = 'approved', review_notes = COALESCE(trim(p_notes), ''), reviewed_by = v_actor
        WHERE payment_id = v_pay_row.id AND status = 'pending_verification';
      END IF;
    ELSE
      v_new_pay_id := 'pay-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
      INSERT INTO public.payments (
        id, booking_id, package_order_id, user_id, method, payment_kind, amount, status, notes, review_notes, verified_by, paid_at
      ) VALUES (
        v_new_pay_id,
        CASE WHEN p_target_type = 'booking' THEN p_target_id ELSE NULL END,
        CASE WHEN p_target_type = 'package_order' THEN p_target_id ELSE NULL END,
        v_owner_uid,
        CASE WHEN p_method IN ('cash', 'bank_transfer') THEN p_method ELSE v_pay_method END,
        'deposit',
        v_dep_req,
        'paid',
        COALESCE(trim(p_notes), 'تأكيد العربون'),
        COALESCE(trim(p_notes), ''),
        v_actor,
        now()
      );
    END IF;

  ELSIF p_action = 'reject_receipt' THEN
    IF p_payment_id IS NOT NULL AND trim(p_payment_id) <> '' THEN
      SELECT * INTO v_pay_row
      FROM public.payments
      WHERE id = trim(p_payment_id)
        AND status = 'pending_verification'
        AND (
          (p_target_type = 'booking' AND booking_id = p_target_id)
          OR
          (p_target_type = 'package_order' AND package_order_id = p_target_id)
        )
      FOR UPDATE;
    ELSIF p_target_type = 'booking' THEN
      SELECT * INTO v_pay_row
      FROM public.payments
      WHERE booking_id = p_target_id
        AND status = 'pending_verification'
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    ELSE
      SELECT * INTO v_pay_row
      FROM public.payments
      WHERE package_order_id = p_target_id
        AND status = 'pending_verification'
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'لا توجد دفعة معلقة للمراجعة تخص هذا الطلب.';
    END IF;

    UPDATE public.payments
    SET status = 'rejected',
        review_notes = COALESCE(NULLIF(trim(p_notes), ''), 'تم رفض إيصال التحويل'),
        verified_by = v_actor
    WHERE id = v_pay_row.id;

    IF p_target_type = 'booking' THEN
      UPDATE public.bank_transfers
      SET status = 'rejected',
          review_notes = COALESCE(NULLIF(trim(p_notes), ''), ''),
          reviewed_by = v_actor
      WHERE payment_id = v_pay_row.id
        AND status = 'pending_verification';
    END IF;

  ELSIF p_action = 'record_payment' THEN
    IF p_method NOT IN ('cash', 'bank_transfer') THEN
      RAISE EXCEPTION 'طريقة الدفع يجب أن تكون كاش أو تحويل بنكي.';
    END IF;

    SELECT
      COALESCE(SUM(CASE WHEN status = 'paid' AND payment_kind <> 'refund' THEN amount ELSE 0 END), 0)
    INTO v_net_paid
    FROM public.payments
    WHERE (p_target_type = 'booking' AND booking_id = p_target_id)
       OR (p_target_type = 'package_order' AND package_order_id = p_target_id);

    v_net_paid := ROUND(GREATEST(0, v_net_paid), 2);
    v_remaining := GREATEST(0, ROUND(v_total - v_net_paid, 2));

    IF v_total > 0 AND v_remaining <= 0 THEN
      RAISE EXCEPTION 'تم سداد إجمالي الطلب بالكامل مسبقاً.';
    END IF;

    v_record_amount := ROUND(COALESCE(p_amount, v_remaining), 2);
    IF v_record_amount IS NULL OR v_record_amount <= 0 THEN
      RAISE EXCEPTION 'يرجى تحديد مبلغ دفع أكبر من صفر.';
    END IF;
    IF v_total > 0 AND v_record_amount > v_remaining THEN
      RAISE EXCEPTION 'المبلغ المدخل (% ر.س) يتجاوز المبلغ المتبقي (% ر.س).', v_record_amount, v_remaining;
    END IF;

    -- Check if there is an open deposit row that this payment satisfies (avoid orphan unpaid deposit row)
    v_pay_row := NULL;
    IF v_dep_req > 0 AND v_net_paid = 0 AND v_record_amount >= v_dep_req THEN
      SELECT * INTO v_pay_row
      FROM public.payments
      WHERE ((p_target_type = 'booking' AND booking_id = p_target_id) OR (p_target_type = 'package_order' AND package_order_id = p_target_id))
        AND payment_kind = 'deposit'
        AND status IN ('unpaid', 'pending_verification')
      ORDER BY created_at DESC LIMIT 1 FOR UPDATE;
    END IF;

    IF v_pay_row.id IS NOT NULL THEN
      UPDATE public.payments
      SET status = 'paid',
          method = p_method,
          amount = v_dep_req,
          notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
          review_notes = COALESCE(NULLIF(trim(p_notes), ''), review_notes),
          verified_by = v_actor,
          paid_at = now()
      WHERE id = v_pay_row.id;

      IF p_target_type = 'booking' THEN
        UPDATE public.bank_transfers
        SET status = 'approved', review_notes = COALESCE(trim(p_notes), ''), reviewed_by = v_actor
        WHERE payment_id = v_pay_row.id AND status = 'pending_verification';
      END IF;

      IF ROUND(v_record_amount - v_dep_req, 2) > 0 THEN
        v_record_kind := CASE
          WHEN v_total > 0 AND v_record_amount >= v_total THEN 'remaining'
          ELSE 'additional'
        END;
        v_new_pay_id := 'pay-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
        INSERT INTO public.payments (
          id, booking_id, package_order_id, user_id, method, payment_kind, amount, status, notes, review_notes, verified_by, paid_at
        ) VALUES (
          v_new_pay_id,
          CASE WHEN p_target_type = 'booking' THEN p_target_id ELSE NULL END,
          CASE WHEN p_target_type = 'package_order' THEN p_target_id ELSE NULL END,
          v_owner_uid,
          p_method,
          v_record_kind,
          ROUND(v_record_amount - v_dep_req, 2),
          'paid',
          COALESCE(NULLIF(trim(p_notes), ''), CASE WHEN v_record_kind = 'remaining' THEN 'تحصيل المبلغ المتبقي' ELSE 'تحصيل دفعة' END),
          COALESCE(trim(p_notes), ''),
          v_actor,
          now()
        );
      END IF;
    ELSE
      -- Confirm any open unpaid non-deposit row if paying remaining/full, else insert clean ledger row
      IF v_total > 0 AND v_record_amount >= v_remaining AND v_net_paid > 0 THEN
        v_record_kind := 'remaining';
      ELSIF v_total > 0 AND v_net_paid = 0 AND v_record_amount >= v_total THEN
        v_record_kind := 'full';
      ELSE
        v_record_kind := 'additional';
      END IF;

      -- If there's an existing pending/unpaid 'full' row and this pays the whole bill, update it to avoid orphan unpaid row
      IF v_record_kind = 'full' AND (
        (p_target_type = 'booking' AND EXISTS (SELECT 1 FROM public.payments WHERE booking_id = p_target_id AND payment_kind = 'full' AND status IN ('unpaid', 'pending_verification')))
        OR (p_target_type = 'package_order' AND EXISTS (SELECT 1 FROM public.payments WHERE package_order_id = p_target_id AND payment_kind = 'full' AND status IN ('unpaid', 'pending_verification')))
      ) THEN
        UPDATE public.payments
        SET status = 'paid',
            method = p_method,
            amount = v_record_amount,
            notes = COALESCE(NULLIF(trim(p_notes), ''), notes),
            review_notes = COALESCE(trim(p_notes), ''),
            verified_by = v_actor,
            paid_at = now()
        WHERE id = (
          SELECT id FROM public.payments
          WHERE ((p_target_type = 'booking' AND booking_id = p_target_id) OR (p_target_type = 'package_order' AND package_order_id = p_target_id))
            AND payment_kind = 'full'
            AND status IN ('unpaid', 'pending_verification')
          ORDER BY created_at DESC LIMIT 1
        );
      ELSE
        v_new_pay_id := 'pay-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6);
        INSERT INTO public.payments (
          id, booking_id, package_order_id, user_id, method, payment_kind, amount, status, notes, review_notes, verified_by, paid_at
        ) VALUES (
          v_new_pay_id,
          CASE WHEN p_target_type = 'booking' THEN p_target_id ELSE NULL END,
          CASE WHEN p_target_type = 'package_order' THEN p_target_id ELSE NULL END,
          v_owner_uid,
          p_method,
          v_record_kind,
          v_record_amount,
          'paid',
          COALESCE(trim(p_notes), 'تحصيل دفعة'),
          COALESCE(trim(p_notes), ''),
          v_actor,
          now()
        );
      END IF;
    END IF;

  ELSIF p_action = 'refund_deposit' THEN
    IF p_target_type = 'booking' THEN
      SELECT * INTO v_pay_row FROM public.payments WHERE booking_id = p_target_id AND payment_kind = 'deposit' AND status = 'paid' LIMIT 1 FOR UPDATE;
    ELSE
      SELECT * INTO v_pay_row FROM public.payments WHERE package_order_id = p_target_id AND payment_kind = 'deposit' AND status = 'paid' LIMIT 1 FOR UPDATE;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'لا توجد دفعة عربون مؤكدة لاستردادها.';
    END IF;

    UPDATE public.payments
    SET status = 'refunded',
        review_notes = COALESCE(NULLIF(trim(p_notes), ''), 'تم استرداد العربون'),
        verified_by = v_actor
    WHERE id = v_pay_row.id;

    INSERT INTO public.payments (
      id, booking_id, package_order_id, user_id, method, payment_kind, amount, status, notes, verified_by, paid_at
    ) VALUES (
      'pay-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6),
      CASE WHEN p_target_type = 'booking' THEN p_target_id ELSE NULL END,
      CASE WHEN p_target_type = 'package_order' THEN p_target_id ELSE NULL END,
      v_owner_uid,
      v_pay_row.method,
      'refund',
      v_pay_row.amount,
      'refunded',
      COALESCE(NULLIF(trim(p_notes), ''), 'استرداد العربون'),
      v_actor,
      now()
    );
  END IF;

  -- Recompute authoritative aggregate paid & remaining balances from ledger
  SELECT
    COALESCE(SUM(CASE WHEN status = 'paid' AND payment_kind <> 'refund' THEN amount ELSE 0 END), 0)
  INTO v_net_paid
  FROM public.payments
  WHERE (p_target_type = 'booking' AND booking_id = p_target_id)
     OR (p_target_type = 'package_order' AND package_order_id = p_target_id);

  v_net_paid := ROUND(GREATEST(0, v_net_paid), 2);
  v_remaining := CASE WHEN v_total > 0 THEN GREATEST(0, ROUND(v_total - v_net_paid, 2)) ELSE 0 END;

  -- Determine resulting deposit_status & payment_status
  IF p_action = 'refund_deposit' THEN
    v_next_dep_status := 'refunded';
  ELSIF p_action = 'reject_receipt' THEN
    v_next_dep_status := CASE WHEN v_dep_req > 0 AND v_net_paid < v_dep_req THEN 'rejected' ELSE v_dep_status END;
  ELSIF v_dep_req <= 0 THEN
    v_next_dep_status := 'not_required';
  ELSIF v_net_paid >= v_dep_req OR EXISTS (
    SELECT 1 FROM public.payments
    WHERE ((p_target_type = 'booking' AND booking_id = p_target_id) OR (p_target_type = 'package_order' AND package_order_id = p_target_id))
      AND payment_kind = 'deposit' AND status = 'paid'
  ) THEN
    v_next_dep_status := 'deposit_confirmed';
  ELSIF EXISTS (
    SELECT 1 FROM public.payments
    WHERE ((p_target_type = 'booking' AND booking_id = p_target_id) OR (p_target_type = 'package_order' AND package_order_id = p_target_id))
      AND status = 'pending_verification'
  ) THEN
    v_next_dep_status := 'pending_verification';
  ELSIF EXISTS (
    SELECT 1 FROM public.payments
    WHERE ((p_target_type = 'booking' AND booking_id = p_target_id) OR (p_target_type = 'package_order' AND package_order_id = p_target_id))
      AND payment_kind = 'deposit' AND status = 'refunded'
  ) THEN
    v_next_dep_status := 'refunded';
  ELSE
    v_next_dep_status := 'awaiting_deposit';
  END IF;

  IF v_total > 0 AND v_remaining <= 0 AND v_net_paid >= v_total THEN
    v_next_pay_status := 'paid';
  ELSIF p_action = 'reject_receipt' AND v_net_paid = 0 THEN
    v_next_pay_status := 'rejected';
  ELSIF v_next_dep_status = 'refunded' THEN
    v_next_pay_status := 'refunded';
  ELSIF v_next_dep_status = 'deposit_confirmed' THEN
    v_next_pay_status := 'deposit_confirmed';
  ELSIF v_next_dep_status = 'pending_verification' THEN
    v_next_pay_status := 'pending_verification';
  ELSIF v_dep_req > 0 THEN
    v_next_pay_status := 'awaiting_deposit';
  ELSIF p_target_type = 'package_order' THEN
    v_next_pay_status := CASE WHEN v_pay_method = 'bank_transfer' THEN 'pending_verification' ELSE 'cash_on_agreement' END;
  ELSE
    v_next_pay_status := 'unpaid';
  END IF;

  IF p_target_type = 'booking' THEN
    UPDATE public.bookings
    SET paid_amount = v_net_paid,
        remaining_amount = v_remaining,
        deposit_status = v_next_dep_status,
        payment_status = v_next_pay_status
    WHERE id = p_target_id;
  ELSE
    UPDATE public.package_orders
    SET paid_amount = v_net_paid,
        remaining_amount = v_remaining,
        deposit_status = v_next_dep_status,
        payment_status = v_next_pay_status
    WHERE id = p_target_id;
  END IF;

  INSERT INTO public.audit_logs (id, actor_uid, actor_email, action, entity_type, entity_id, details)
  VALUES (
    'log-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 6),
    COALESCE(v_uid::text, 'service_role'),
    v_actor,
    p_action,
    p_target_type,
    p_target_id,
    format('ref=%s | paid=%s | remaining=%s | deposit_status=%s | notes=%s', v_ref_num, v_net_paid, v_remaining, v_next_dep_status, COALESCE(p_notes, ''))
  );

  RETURN jsonb_build_object(
    'ok', true,
    'totalAmount', v_total,
    'depositRequired', v_dep_req,
    'paidAmount', v_net_paid,
    'remainingAmount', v_remaining,
    'depositStatus', v_next_dep_status,
    'paymentStatus', v_next_pay_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_process_ertah_payment(text, text, text, text, text, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_process_ertah_payment(text, text, text, text, text, numeric, text, text) TO authenticated, service_role;

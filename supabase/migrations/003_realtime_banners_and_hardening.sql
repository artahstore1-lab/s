
-- ============================================================================
-- ERTAH (ارتاح) — Migration 003 FIXED
-- Safe Upgrade, Financial FK Protection, Bank Settings, CRM & Realtime
-- ============================================================================
-- Safe principles:
-- - No deletion of customer, order, booking, payment, or email data.
-- - No deletion of email_settings columns.
-- - Preserve existing banner records and administrator service choices.
-- ============================================================================

-- 1. Bank transfer receipt path compatibility
ALTER TABLE public.bank_transfers
  ADD COLUMN IF NOT EXISTS receipt_path text NOT NULL DEFAULT '';

ALTER TABLE public.bank_transfers
  ALTER COLUMN receipt_data_url SET DEFAULT '';

ALTER TABLE public.bank_transfers
  ALTER COLUMN receipt_data_url DROP NOT NULL;


-- 2. Ensure bank settings row exists and migrate existing values safely
INSERT INTO public.store_bank_settings
  (id, bank_name, bank_account_name, bank_account_number, bank_iban)
VALUES
  ('main', '', '', '', '')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  v_has_all_bank_cols boolean;
BEGIN
  SELECT COUNT(*) = 4
  INTO v_has_all_bank_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'store_settings'
    AND column_name IN (
      'bank_name',
      'bank_account_name',
      'bank_account_number',
      'bank_iban'
    );

  IF v_has_all_bank_cols THEN
    UPDATE public.store_bank_settings b
    SET
      bank_name = CASE
        WHEN COALESCE(b.bank_name, '') = ''
        THEN COALESCE(s.bank_name, '')
        ELSE b.bank_name
      END,
      bank_account_name = CASE
        WHEN COALESCE(b.bank_account_name, '') = ''
        THEN COALESCE(s.bank_account_name, '')
        ELSE b.bank_account_name
      END,
      bank_account_number = CASE
        WHEN COALESCE(b.bank_account_number, '') = ''
        THEN COALESCE(s.bank_account_number, '')
        ELSE b.bank_account_number
      END,
      bank_iban = CASE
        WHEN COALESCE(b.bank_iban, '') = ''
        THEN COALESCE(s.bank_iban, '')
        ELSE b.bank_iban
      END
    FROM public.store_settings s
    WHERE b.id = 'main'
      AND s.id = 'main';
  END IF;
END;
$$;


-- 3. Protect financial history:
-- Change CASCADE to RESTRICT while preserving the complete original
-- foreign-key definition, including composite keys and update behavior.
DO $$
DECLARE
  r record;
  v_definition text;
BEGIN
  FOR r IN
    SELECT
      c.oid,
      c.conname,
      c.conrelid::regclass AS table_ref
    FROM pg_constraint c
    JOIN pg_class cls ON cls.oid = c.conrelid
    JOIN pg_namespace ns ON ns.oid = cls.relnamespace
    WHERE ns.nspname = 'public'
      AND c.contype = 'f'
      AND c.confdeltype = 'c'
      AND cls.relname IN (
        'bookings',
        'orders',
        'order_items',
        'booking_items',
        'payments',
        'bank_transfers'
      )
  LOOP
    v_definition := pg_get_constraintdef(r.oid);

    v_definition := regexp_replace(
      v_definition,
      'ON DELETE CASCADE',
      'ON DELETE RESTRICT',
      'i'
    );

    EXECUTE format(
      'ALTER TABLE %s DROP CONSTRAINT %I',
      r.table_ref,
      r.conname
    );

    EXECUTE format(
      'ALTER TABLE %s ADD CONSTRAINT %I %s',
      r.table_ref,
      r.conname,
      v_definition
    );
  END LOOP;
END;
$$;


-- 4. Seed banners without overwriting existing administrator changes
INSERT INTO public.banners (
  id,
  kind,
  title,
  subtitle,
  image_url,
  target_link,
  primary_btn_label,
  primary_btn_link,
  secondary_btn_label,
  secondary_btn_link,
  sort_order,
  is_active
)
VALUES
(
  'hero-1',
  'hero',
  'مع ارتاح.. مناسبتك أجمل وخصوصيتك بأمان',
  'نقدم لكم خدمات الخصوصية والتنظيم للمناسبات والأعراس لنمنحكم الراحة والطمأنينة',
  '/src/assets/images/hero_bride_privacy_1796013259790.jpg',
  '/services',
  'استعرض خدماتنا',
  '/services',
  'احجز مناسبتك',
  '/checkout',
  1,
  true
),
(
  'hero-2',
  'hero',
  'باقات ارتاح المتكاملة لحفلات الزفاف',
  'اختاري بين الباقة الأساسية والذهبية والملكية VIP في مكة المكرمة وجدة',
  '/src/assets/images/hero_ertah_wedding_1796011897173.jpg',
  '/packages',
  'استعرض الباقات',
  '/packages',
  'احجز مناسبتك',
  '/checkout',
  2,
  true
),
(
  'hero-3',
  'hero',
  'تنظيم المناسبات ووصيفات أهل العروس والعريس',
  'طاقم نسائي راقٍ ومدرب لاستقبال ضيوفكم وإدارة الضيافة والزفة بكل ثقة',
  '/src/assets/images/service_bridal_usher_1796011899197.jpg',
  '/events-hospitality',
  'تنظيم المناسبات',
  '/events-hospitality',
  'احجز مناسبتك',
  '/checkout',
  3,
  true
),
(
  'promo-main',
  'promo',
  'احجز مناسبتك الآن بكل سهولة',
  'واستمتع بتجربة مميزة مع ارتاح',
  '/src/assets/images/hero_ertah_wedding_1796011897173.jpg',
  '/checkout',
  'احجز الآن',
  '/checkout',
  '',
  '',
  10,
  true
)
ON CONFLICT (id) DO NOTHING;


-- 5. Query and CRM indexes
CREATE INDEX IF NOT EXISTS idx_package_orders_phone_created
  ON public.package_orders (customer_phone, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_package_orders_payment_status
  ON public.package_orders (payment_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_package_orders_package_id
  ON public.package_orders (package_id)
  WHERE package_id <> '';

CREATE INDEX IF NOT EXISTS idx_customers_user_id
  ON public.customers (user_id)
  WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customers_city_last_order
  ON public.customers (city, last_order_at DESC);

CREATE INDEX IF NOT EXISTS idx_banners_kind_sort
  ON public.banners (kind, sort_order, is_active);

CREATE INDEX IF NOT EXISTS idx_orders_user_created
  ON public.orders (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_booking_items_booking
  ON public.booking_items (booking_id);

CREATE INDEX IF NOT EXISTS idx_order_items_order
  ON public.order_items (order_id);


-- 6. CRM customer upsert
-- Server/service_role only.
-- Advisory transaction lock prevents concurrent duplicate customer creation.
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
  v_digits text := regexp_replace(
    COALESCE(p_phone, ''),
    '\D',
    '',
    'g'
  );

  v_city text := CASE
    WHEN p_city IN ('makkah', 'jeddah') THEN p_city
    ELSE 'makkah'
  END;

  v_existing_id text;
BEGIN
  IF length(v_digits) < 8 THEN
    RETURN;
  END IF;

  -- Serialize operations for the same normalized phone number.
  PERFORM pg_advisory_xact_lock(hashtext(v_digits));

  SELECT id
  INTO v_existing_id
  FROM public.customers
  WHERE id = 'cust-' || v_digits
     OR regexp_replace(COALESCE(phone, ''), '\D', '', 'g') = v_digits
  ORDER BY
    CASE WHEN id = 'cust-' || v_digits THEN 0 ELSE 1 END
  LIMIT 1
  FOR UPDATE;

  IF v_existing_id IS NOT NULL THEN
    UPDATE public.customers
    SET
      user_id = COALESCE(user_id, p_user_id),
      full_name = COALESCE(
        NULLIF(trim(p_full_name), ''),
        full_name
      ),
      email = CASE
        WHEN COALESCE(trim(p_email), '') <> ''
        THEN trim(p_email)
        ELSE email
      END,
      city = v_city,
      orders_count = COALESCE(orders_count, 0) + 1,
      last_order_at = now()
    WHERE id = v_existing_id;

  ELSE
    INSERT INTO public.customers (
      id,
      user_id,
      full_name,
      phone,
      email,
      city,
      orders_count,
      last_order_at
    )
    VALUES (
      'cust-' || v_digits,
      p_user_id,
      COALESCE(NULLIF(trim(p_full_name), ''), 'عميل ارتاح'),
      trim(p_phone),
      COALESCE(trim(p_email), ''),
      v_city,
      1,
      now()
    )
    ON CONFLICT (phone) DO UPDATE SET
      user_id = COALESCE(
        public.customers.user_id,
        EXCLUDED.user_id
      ),
      full_name = EXCLUDED.full_name,
      email = CASE
        WHEN EXCLUDED.email <> ''
        THEN EXCLUDED.email
        ELSE public.customers.email
      END,
      city = EXCLUDED.city,
      orders_count = COALESCE(
        public.customers.orders_count,
        0
      ) + 1,
      last_order_at = now();
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION
  public.upsert_ertah_customer(uuid, text, text, text, text)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.upsert_ertah_customer(uuid, text, text, text, text)
TO service_role;


-- 7. Server-only tables and private receipt storage
-- IMPORTANT: Do not drop email_settings columns or stored data here.

ALTER TABLE public.package_orders
  ADD COLUMN IF NOT EXISTS order_kind text NOT NULL DEFAULT 'priced_order';

ALTER TABLE public.package_orders
  DROP CONSTRAINT IF EXISTS package_orders_order_kind_check;

ALTER TABLE public.package_orders
  ADD CONSTRAINT package_orders_order_kind_check
  CHECK (order_kind IN ('priced_order', 'pricing_request'));

CREATE INDEX IF NOT EXISTS idx_package_orders_order_kind
  ON public.package_orders (order_kind, created_at DESC);


CREATE TABLE IF NOT EXISTS public.order_rate_limits (
  id text PRIMARY KEY,
  ip_hash text NOT NULL,
  phone_digits text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_order_rate_limits_ip_created
  ON public.order_rate_limits (ip_hash, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_order_rate_limits_phone_created
  ON public.order_rate_limits (phone_digits, created_at DESC);


CREATE TABLE IF NOT EXISTS public.package_order_tokens (
  id text PRIMARY KEY,
  order_id text NOT NULL
    REFERENCES public.package_orders(id) ON DELETE CASCADE,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_package_order_tokens_order
  ON public.package_order_tokens (order_id);


ALTER TABLE public.order_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_order_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.email_settings FROM anon, authenticated;
REVOKE ALL ON public.order_rate_limits FROM anon, authenticated;
REVOKE ALL ON public.package_order_tokens FROM anon, authenticated;

REVOKE DELETE ON
  public.package_orders,
  public.customers,
  public.bookings,
  public.orders,
  public.payments,
  public.bank_transfers,
  public.audit_logs
FROM anon, authenticated;


-- 8. Secure bank transfer details RPC
CREATE OR REPLACE FUNCTION public.get_bank_transfer_details(
  p_booking_id text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_id text := trim(COALESCE(p_booking_id, ''));
  v_bank public.store_bank_settings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'يجب تسجيل الدخول لعرض بيانات التحويل البنكي.';
  END IF;

  IF NOT public.is_admin() THEN
    IF v_id = '' THEN
      RAISE EXCEPTION 'يجب تحديد رقم الحجز أو الطلب لعرض بيانات التحويل البنكي.';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.bookings b
      WHERE b.id = v_id
        AND b.user_id = v_uid
        AND b.payment_method = 'bank_transfer'
        AND b.status <> 'cancelled'
    )
    AND NOT EXISTS (
      SELECT 1
      FROM public.package_orders po
      WHERE po.id = v_id
        AND po.user_id = v_uid
        AND po.payment_method = 'bank_transfer'
        AND po.status NOT IN ('cancelled', 'rejected')
    ) THEN
      RAISE EXCEPTION
        'غير مصرح بالوصول إلى بيانات التحويل لهذا الطلب أو الحجز.';
    END IF;
  END IF;

  SELECT *
  INTO v_bank
  FROM public.store_bank_settings
  WHERE id = 'main'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'bank_name', '',
      'bank_account_name', '',
      'bank_account_number', '',
      'bank_iban', ''
    );
  END IF;

  RETURN jsonb_build_object(
    'bank_name', v_bank.bank_name,
    'bank_account_name', v_bank.bank_account_name,
    'bank_account_number', v_bank.bank_account_number,
    'bank_iban', v_bank.bank_iban
  );
END;
$$;

REVOKE ALL ON FUNCTION
  public.get_bank_transfer_details(text)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION
  public.get_bank_transfer_details(text)
TO authenticated, service_role;


-- 9. Package order rate limiting RPC
CREATE OR REPLACE FUNCTION public.check_package_order_rate_limit(
  p_ip_hash text,
  p_phone_digits text,
  p_package_id text DEFAULT '',
  p_event_date date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ip text := COALESCE(NULLIF(trim(p_ip_hash), ''), 'unknown');
  v_phone text := regexp_replace(
    COALESCE(p_phone_digits, ''),
    '\D',
    '',
    'g'
  );
  v_ip_15m integer := 0;
  v_ip_24h integer := 0;
  v_phone_30m integer := 0;
BEGIN
  DELETE FROM public.order_rate_limits
  WHERE created_at < now() - interval '24 hours';

  SELECT count(*) INTO v_ip_15m
  FROM public.order_rate_limits
  WHERE ip_hash = v_ip
    AND created_at >= now() - interval '15 minutes';

  IF v_ip_15m >= 5 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'تم إرسال عدة طلبات متتالية من نفس الاتصال. يرجى الانتظار ١٥ دقيقة ثم المحاولة مجدداً.',
      'retryAfterSeconds', 900
    );
  END IF;

  SELECT count(*) INTO v_ip_24h
  FROM public.order_rate_limits
  WHERE ip_hash = v_ip
    AND created_at >= now() - interval '24 hours';

  IF v_ip_24h >= 25 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'تم بلوغ الحد اليومي للطلبات من نفس الاتصال. للتنسيق العاجل تواصل معنا عبر واتساب.',
      'retryAfterSeconds', 3600
    );
  END IF;

  IF length(v_phone) >= 8 THEN
    SELECT count(*) INTO v_phone_30m
    FROM public.order_rate_limits
    WHERE phone_digits = v_phone
      AND created_at >= now() - interval '30 minutes';

    IF v_phone_30m >= 4 THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'تم تسجيل عدة طلبات لنفس رقم الجوال مؤخراً. يرجى الانتظار قبل إرسال طلب جديد.',
        'retryAfterSeconds', 1800
      );
    END IF;

    IF p_event_date IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.package_orders po
      WHERE regexp_replace(
        COALESCE(po.customer_phone, ''),
        '\D',
        '',
        'g'
      ) = v_phone
        AND po.event_date = p_event_date
        AND COALESCE(po.package_id, '') = COALESCE(p_package_id, '')
        AND po.status NOT IN ('cancelled', 'rejected')
        AND po.created_at >= now() - interval '5 minutes'
    ) THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'تم استلام نفس الطلب مسبقاً قبل قليل. سيتم التواصل معكم قريباً ولا حاجة لإعادة الإرسال.',
        'retryAfterSeconds', 300
      );
    END IF;
  END IF;

  INSERT INTO public.order_rate_limits (
    id,
    ip_hash,
    phone_digits
  )
  VALUES (
    'orl-' ||
    floor(extract(epoch from now()) * 1000)::text ||
    '-' ||
    substr(md5(random()::text), 1, 8),
    v_ip,
    v_phone
  );

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION
  public.check_package_order_rate_limit(text, text, text, date)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.check_package_order_rate_limit(text, text, text, date)
TO service_role;


-- 10. Safe service name and price correction.
-- Do not automatically reactivate services disabled by the administrator.

UPDATE public.services
SET
  price = 200,
  allow_quantity = true
WHERE id = 'svc-privacy-pouches'
  AND (
    price IS NULL
    OR price = 0
    OR updated_at <= created_at + interval '2 seconds'
  );

UPDATE public.services
SET
  name = CASE
    WHEN name IN ('سحب الجوالات', '')
      OR updated_at <= created_at + interval '2 seconds'
    THEN 'سحب جولات'
    ELSE name
  END,
  price = CASE
    WHEN price IS NULL
      OR price = 0
      OR updated_at <= created_at + interval '2 seconds'
    THEN 300
    ELSE price
  END,
  allow_quantity = true
WHERE id = 'svc-phone-collection'
  AND (
    price IS NULL
    OR price = 0
    OR name IN ('سحب الجوالات', '')
    OR updated_at <= created_at + interval '2 seconds'
  );

UPDATE public.services
SET
  name = CASE
    WHEN name IN ('خدمة الزفة والمساعدة', 'ساهر', '')
      OR updated_at <= created_at + interval '2 seconds'
    THEN 'خدمة ساهر'
    ELSE name
  END,
  price = CASE
    WHEN price IS NULL
      OR price = 0
      OR updated_at <= created_at + interval '2 seconds'
    THEN 400
    ELSE price
  END,
  allow_quantity = true
WHERE id = 'svc-zaffa-support'
  AND (
    price IS NULL
    OR price = 0
    OR name IN ('خدمة الزفة والمساعدة', 'ساهر', '')
    OR updated_at <= created_at + interval '2 seconds'
  );


-- 11. Private receipt storage policy
DROP POLICY IF EXISTS "Admin delete ertah receipts"
ON storage.objects;

CREATE POLICY "Admin delete ertah receipts"
ON storage.objects
FOR DELETE
USING (
  bucket_id = 'ertah-receipts'
  AND public.is_admin()
);


-- 12. Enable Realtime only for existing tables.
-- Sensitive server-only tables are intentionally excluded.
DO $$
DECLARE
  tbl text;
  v_tables text[] := ARRAY[
    'packages',
    'services',
    'package_services',
    'bookings',
    'orders',
    'package_orders',
    'payments',
    'bank_transfers',
    'availability',
    'banners',
    'customers',
    'notifications',
    'email_notifications',
    'profiles',
    'staff',
    'faqs',
    'reviews'
  ];
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    FOREACH tbl IN ARRAY v_tables
    LOOP
      IF to_regclass(format('public.%I', tbl)) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = tbl
         )
      THEN
        EXECUTE format(
          'ALTER PUBLICATION supabase_realtime ADD TABLE public.%I',
          tbl
        );
      END IF;
    END LOOP;
  END IF;
END;
$$;

-- ============================================================================
-- END OF MIGRATION 003 FIXED
-- ============================================================================

-- ============================================================================
-- ERTAH (ارتاح) — Migration 001: Hardened PostgreSQL Schema, RLS, Storage & RPCs
-- Cities: makkah, jeddah | Payments: cash, bank_transfer
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger function for updated_at
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Core Identity & Admin RBAC Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.users (
  uid uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin', 'staff')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  uid uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL DEFAULT 'عميل ارتاح',
  phone text DEFAULT '',
  phone_verified boolean NOT NULL DEFAULT false,
  city text DEFAULT '' CHECK (city IN ('', 'makkah', 'jeddah')),
  email text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_roles (
  uid uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text DEFAULT '',
  name text DEFAULT '',
  role text NOT NULL DEFAULT 'manager' CHECK (role IN ('super_admin', 'manager', 'staff')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Hardened security-definer admin helper:
-- Never trusts user_metadata or missing verification claims; verifies auth.users.email_confirmed_at IS NOT NULL.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND (
      EXISTS (
        SELECT 1
        FROM auth.users u
        WHERE u.id = auth.uid()
          AND lower(COALESCE(u.email, '')) = 'artah.store1@gmail.com'
          AND u.email_confirmed_at IS NOT NULL
      )
      OR EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        JOIN auth.users u ON u.id = ar.uid
        WHERE ar.uid = auth.uid()
          AND ar.active = true
          AND u.email_confirmed_at IS NOT NULL
      )
    );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Catalog Tables (Packages, Services, Package-Services Links)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.packages (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  subtitle text DEFAULT '',
  description text NOT NULL,
  tier text NOT NULL DEFAULT 'custom' CHECK (tier IN ('basic', 'gold', 'vip', 'custom')),
  price numeric(10, 2) NULL CHECK (price IS NULL OR price >= 0),
  is_active boolean NOT NULL DEFAULT false,
  is_visible boolean NOT NULL DEFAULT true,
  is_most_popular boolean NOT NULL DEFAULT false,
  duration text NOT NULL DEFAULT '',
  cities jsonb NOT NULL DEFAULT '["makkah","jeddah"]'::jsonb,
  deliverables jsonb NOT NULL DEFAULT '[]'::jsonb,
  image_url text DEFAULT '',
  features jsonb NOT NULL DEFAULT '[]'::jsonb,
  service_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS is_visible boolean NOT NULL DEFAULT true;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS is_most_popular boolean NOT NULL DEFAULT false;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS duration text NOT NULL DEFAULT '';
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS cities jsonb NOT NULL DEFAULT '["makkah","jeddah"]'::jsonb;
ALTER TABLE public.packages ADD COLUMN IF NOT EXISTS deliverables jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS public.services (
  id text PRIMARY KEY,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('privacy', 'hospitality')),
  description text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  pricing_type text NOT NULL DEFAULT 'fixed' CHECK (pricing_type IN ('fixed', 'per_unit', 'starting_from')),
  unit_label text DEFAULT 'للمناسبة',
  price numeric(10, 2) NULL CHECK (price IS NULL OR price >= 0),
  allow_quantity boolean NOT NULL DEFAULT false,
  max_quantity integer DEFAULT 20,
  cities jsonb NOT NULL DEFAULT '["makkah","jeddah"]'::jsonb,
  is_active boolean NOT NULL DEFAULT false,
  image_url text DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.package_services (
  id text PRIMARY KEY,
  package_id text NOT NULL REFERENCES public.packages(id) ON DELETE CASCADE,
  service_id text NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  note text DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0
);

ALTER TABLE public.package_services ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

-- ----------------------------------------------------------------------------
-- 3. Carts, Orders, Bookings, Items, Payments & Bank Transfers
--    Financial & historical records use ON DELETE RESTRICT / SET NULL (no accidental CASCADE wipes).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.carts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bookings (
  id text PRIMARY KEY,
  reference_number text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  city text NOT NULL CHECK (city IN ('makkah', 'jeddah')),
  event_date date NOT NULL,
  start_time text NOT NULL,
  end_time text DEFAULT '',
  duration_hours integer DEFAULT 6,
  hall_name text NOT NULL,
  hall_address text NOT NULL,
  guest_count integer NOT NULL DEFAULT 100 CHECK (guest_count > 0),
  event_type text NOT NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text DEFAULT '',
  notes text DEFAULT '',
  items_summary jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_amount numeric(10, 2) NOT NULL CHECK (total_amount > 0),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'pending_review', 'pending_confirmation', 'confirmed', 'in_progress', 'completed', 'cancelled')),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer')),
  payment_status text NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'pending_verification', 'paid', 'rejected')),
  admin_notes text DEFAULT '',
  assigned_staff_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.orders (
  id text PRIMARY KEY,
  order_number text UNIQUE NOT NULL,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  booking_id text NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  subtotal numeric(10, 2) NOT NULL CHECK (subtotal >= 0),
  total numeric(10, 2) NOT NULL CHECK (total >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK (item_type IN ('package', 'service')),
  ref_id text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  line_total numeric(10, 2) NOT NULL CHECK (line_total >= 0)
);

CREATE TABLE IF NOT EXISTS public.booking_items (
  id text PRIMARY KEY,
  booking_id text NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  item_type text NOT NULL CHECK (item_type IN ('package', 'service')),
  ref_id text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(10, 2) NOT NULL CHECK (unit_price >= 0),
  total_price numeric(10, 2) NOT NULL CHECK (total_price >= 0)
);

CREATE TABLE IF NOT EXISTS public.payments (
  id text PRIMARY KEY,
  booking_id text NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  method text NOT NULL CHECK (method IN ('cash', 'bank_transfer')),
  amount numeric(10, 2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'pending_verification', 'paid', 'rejected')),
  notes text DEFAULT '',
  verified_by text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.bank_transfers (
  id text PRIMARY KEY,
  booking_id text NOT NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  payment_id text NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  bank_name text DEFAULT '',
  account_holder text DEFAULT '',
  transfer_ref text DEFAULT '',
  receipt_path text NOT NULL DEFAULT '',
  receipt_data_url text DEFAULT '',
  status text NOT NULL DEFAULT 'pending_verification' CHECK (status IN ('pending_verification', 'approved', 'rejected')),
  review_notes text DEFAULT '',
  reviewed_by text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bank_transfers ADD COLUMN IF NOT EXISTS receipt_path text NOT NULL DEFAULT '';

-- ----------------------------------------------------------------------------
-- 4. Operations, Content, Settings & Audit Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.availability (
  id text PRIMARY KEY,
  date date NOT NULL,
  city text NOT NULL CHECK (city IN ('makkah', 'jeddah')),
  is_blocked boolean NOT NULL DEFAULT false,
  blocked_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  booked_slots jsonb NOT NULL DEFAULT '[]'::jsonb,
  max_bookings_per_slot integer NOT NULL DEFAULT 1 CHECK (max_bookings_per_slot >= 1),
  note text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (city, date)
);

CREATE TABLE IF NOT EXISTS public.staff (
  id text PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL,
  phone text DEFAULT '',
  city text NOT NULL DEFAULT 'both' CHECK (city IN ('makkah', 'jeddah', 'both')),
  specialty text DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id text PRIMARY KEY,
  target_role text NOT NULL CHECK (target_role IN ('user', 'admin')),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_by text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  type text NOT NULL,
  related_booking_id text DEFAULT '',
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.reviews (
  id text PRIMARY KEY,
  customer_name text NOT NULL,
  city text NOT NULL CHECK (city IN ('makkah', 'jeddah')),
  event_type text NOT NULL,
  rating integer NOT NULL DEFAULT 5 CHECK (rating BETWEEN 1 AND 5),
  comment text NOT NULL,
  is_approved boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.faqs (
  id text PRIMARY KEY,
  question text NOT NULL,
  answer text NOT NULL,
  category text DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Public/Admin Store Settings (Admin-only direct table access; public reads use get_public_store_settings())
CREATE TABLE IF NOT EXISTS public.store_settings (
  id text PRIMARY KEY DEFAULT 'main',
  store_name_ar text NOT NULL DEFAULT 'ارتاح',
  store_name_en text NOT NULL DEFAULT 'ERTAH',
  whatsapp text NOT NULL DEFAULT '0569035974',
  snapchat text NOT NULL DEFAULT 'mmnw_an',
  tiktok text NOT NULL DEFAULT 'zsmnw2',
  cities jsonb NOT NULL DEFAULT '["makkah","jeddah"]'::jsonb,
  working_hours text DEFAULT '',
  cash_payment_policy text DEFAULT 'الدفع نقداً عند الاتفاق أو التنفيذ وفق تنسيق إدارة ارتاح.',
  hero_title text DEFAULT '',
  hero_subtitle text DEFAULT '',
  hero_image_url text DEFAULT '',
  hero_banners jsonb NOT NULL DEFAULT '[]'::jsonb,
  promo_banner jsonb NOT NULL DEFAULT '{}'::jsonb,
  about_content text DEFAULT '',
  booking_policy text DEFAULT '',
  cancellation_policy text DEFAULT '',
  terms_of_use text DEFAULT '',
  privacy_policy text DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS hero_banners jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS promo_banner jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS cash_payment_policy text DEFAULT 'الدفع نقداً عند الاتفاق أو التنفيذ وفق تنسيق إدارة ارتاح.';

-- Separated Sensitive Bank Account Settings (Admin & authenticated checkout RPC ONLY)
CREATE TABLE IF NOT EXISTS public.store_bank_settings (
  id text PRIMARY KEY DEFAULT 'main',
  bank_name text NOT NULL DEFAULT '',
  bank_account_name text NOT NULL DEFAULT '',
  bank_account_number text NOT NULL DEFAULT '',
  bank_iban text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id text PRIMARY KEY,
  actor_uid text NOT NULL,
  actor_email text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  details text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.package_orders (
  id text PRIMARY KEY,
  order_number text UNIQUE NOT NULL,
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text DEFAULT '',
  city text NOT NULL CHECK (city IN ('makkah', 'jeddah')),
  event_type text NOT NULL,
  event_date date NOT NULL,
  event_time text NOT NULL,
  hall_name text NOT NULL,
  guest_count integer NOT NULL DEFAULT 100 CHECK (guest_count > 0),
  package_id text DEFAULT '',
  package_name text DEFAULT '',
  package_price numeric(10, 2) NULL CHECK (package_price IS NULL OR package_price >= 0),
  package_quantity integer NOT NULL DEFAULT 1 CHECK (package_quantity >= 1),
  package_features jsonb NOT NULL DEFAULT '[]'::jsonb,
  services_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  total_amount numeric(10, 2) NULL CHECK (total_amount IS NULL OR total_amount >= 0),
  has_unpriced_items boolean NOT NULL DEFAULT false,
  order_kind text NOT NULL DEFAULT 'priced_order' CHECK (order_kind IN ('priced_order', 'pricing_request')),
  payment_method text NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer')),
  payment_status text NOT NULL DEFAULT 'cash_on_agreement' CHECK (payment_status IN ('cash_on_agreement', 'pending_verification', 'paid', 'rejected')),
  bank_name text DEFAULT '',
  account_holder text DEFAULT '',
  transfer_ref text DEFAULT '',
  receipt_path text DEFAULT '',
  notes text DEFAULT '',
  status text NOT NULL DEFAULT 'new_pending_review' CHECK (status IN ('new_pending_review', 'approved', 'in_progress', 'completed', 'rejected', 'cancelled')),
  admin_notes text DEFAULT '',
  email_status text NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed', 'disabled')),
  email_error text DEFAULT '',
  email_sent_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS package_features jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS order_kind text NOT NULL DEFAULT 'priced_order';
ALTER TABLE public.package_orders DROP CONSTRAINT IF EXISTS package_orders_order_kind_check;
ALTER TABLE public.package_orders ADD CONSTRAINT package_orders_order_kind_check CHECK (order_kind IN ('priced_order', 'pricing_request'));
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'cash_on_agreement';
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS bank_name text DEFAULT '';
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS account_holder text DEFAULT '';
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS transfer_ref text DEFAULT '';
ALTER TABLE public.package_orders ADD COLUMN IF NOT EXISTS receipt_path text DEFAULT '';

CREATE TABLE IF NOT EXISTS public.customers (
  id text PRIMARY KEY,
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  phone text UNIQUE NOT NULL,
  email text DEFAULT '',
  city text NOT NULL DEFAULT 'makkah' CHECK (city IN ('makkah', 'jeddah')),
  orders_count integer NOT NULL DEFAULT 1,
  last_order_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.banners (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'hero' CHECK (kind IN ('hero', 'promo')),
  title text NOT NULL,
  subtitle text DEFAULT '',
  image_url text DEFAULT '',
  target_link text DEFAULT '/services',
  primary_btn_label text DEFAULT '',
  primary_btn_link text DEFAULT '',
  secondary_btn_label text DEFAULT '',
  secondary_btn_link text DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.email_notifications (
  id text PRIMARY KEY,
  order_id text DEFAULT '',
  order_number text NOT NULL,
  notification_type text NOT NULL DEFAULT 'new_order',
  recipient_email text NOT NULL,
  subject text NOT NULL,
  provider text NOT NULL DEFAULT 'resend',
  status text NOT NULL CHECK (status IN ('sending', 'accepted', 'delivered', 'failed', 'pending_retry', 'disabled', 'sent')),
  provider_message_id text DEFAULT '',
  error_message text DEFAULT '',
  retry_count integer NOT NULL DEFAULT 0,
  webhook_event text DEFAULT '',
  sent_at timestamptz NULL,
  delivered_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Server-only email configuration table (NO secrets stored in DB — API keys & webhook secrets live exclusively in Edge Function Secrets / env)
CREATE TABLE IF NOT EXISTS public.email_settings (
  id text PRIMARY KEY DEFAULT 'main',
  service_name text NOT NULL DEFAULT 'Resend',
  provider text NOT NULL DEFAULT 'resend' CHECK (provider IN ('resend', 'smtp')),
  recipient_email text NOT NULL DEFAULT 'artah.store1@gmail.com',
  sender_email text NOT NULL DEFAULT '',
  from_name text NOT NULL DEFAULT 'متجر ارتاح ERTAH',
  reply_to text NOT NULL DEFAULT '',
  sending_domain text NOT NULL DEFAULT '',
  domain_status text NOT NULL DEFAULT 'needs_setup',
  dkim_status text NOT NULL DEFAULT 'unknown',
  spf_status text NOT NULL DEFAULT 'unknown',
  dns_records jsonb NOT NULL DEFAULT '[]'::jsonb,
  connection_status text NOT NULL DEFAULT 'needs_setup',
  webhooks_enabled boolean NOT NULL DEFAULT false,
  smtp_host text NOT NULL DEFAULT '',
  smtp_port integer NOT NULL DEFAULT 587,
  smtp_secure boolean NOT NULL DEFAULT false,
  smtp_user text NOT NULL DEFAULT '',
  notifications_enabled boolean NOT NULL DEFAULT true,
  notification_preferences jsonb NOT NULL DEFAULT '{"newOrder":true,"newBooking":true,"newBankTransfer":true,"bookingConfirmed":true,"bookingCancelled":true,"emailFailed":true}'::jsonb,
  last_sent_at timestamptz NULL,
  last_sent_message_id text DEFAULT '',
  last_sent_subject text DEFAULT '',
  last_sent_recipient text DEFAULT '',
  last_delivery_status text DEFAULT '',
  last_error text DEFAULT '',
  last_tested_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Server-only anti-abuse rate-limiting log (no direct client access)
CREATE TABLE IF NOT EXISTS public.order_rate_limits (
  id text PRIMARY KEY,
  ip_hash text NOT NULL,
  phone_digits text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Server-only one-time upload tokens for guest bank transfer receipts on package_orders
CREATE TABLE IF NOT EXISTS public.package_order_tokens (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES public.package_orders(id) ON DELETE CASCADE,
  token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Indexes for High-Scale Queries
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_packages_sort ON public.packages (sort_order, is_active);
CREATE INDEX IF NOT EXISTS idx_services_sort ON public.services (category, sort_order, is_active);
CREATE INDEX IF NOT EXISTS idx_bookings_user_created ON public.bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_city_date_slot ON public.bookings (city, event_date, start_time);
CREATE INDEX IF NOT EXISTS idx_bookings_status_date ON public.bookings (status, event_date DESC);
CREATE INDEX IF NOT EXISTS idx_package_orders_status_created ON public.package_orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_package_orders_order_kind ON public.package_orders (order_kind, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_package_orders_city_date ON public.package_orders (city, event_date);
CREATE INDEX IF NOT EXISTS idx_package_orders_user ON public.package_orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_notifications_created ON public.email_notifications (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_notifications_status_retry ON public.email_notifications (status, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_notifications_new_order_active
  ON public.email_notifications (order_id, notification_type)
  WHERE notification_type = 'new_order'
    AND order_id <> ''
    AND status IN ('sending', 'accepted', 'delivered', 'sent');

CREATE INDEX IF NOT EXISTS idx_payments_booking ON public.payments (booking_id, status);
CREATE INDEX IF NOT EXISTS idx_bank_transfers_booking_status ON public.bank_transfers (booking_id, status);
CREATE INDEX IF NOT EXISTS idx_availability_city_date ON public.availability (city, date);
CREATE INDEX IF NOT EXISTS idx_notifications_role_user ON public.notifications (target_role, user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON public.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_rate_limits_ip_created ON public.order_rate_limits (ip_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_rate_limits_phone_created ON public.order_rate_limits (phone_digits, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_package_order_tokens_order ON public.package_order_tokens (order_id);

-- ----------------------------------------------------------------------------
-- 6. Triggers for updated_at
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'users', 'profiles', 'packages', 'services', 'carts', 'bookings',
    'orders', 'payments', 'bank_transfers', 'availability', 'staff',
    'faqs', 'store_settings', 'store_bank_settings', 'package_orders',
    'email_settings', 'customers', 'banners'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON public.%I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();', tbl, tbl);
  END LOOP;
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Row Level Security (RLS) Policies (Least Privilege & Immutable Financial History)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.carts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.booking_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bank_transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.faqs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_bank_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.package_order_tokens ENABLE ROW LEVEL SECURITY;

-- Package Orders (Read owner/admin; Write admin/server only — no client DELETE)
DROP POLICY IF EXISTS "Package orders read owner or admin" ON public.package_orders;
CREATE POLICY "Package orders read owner or admin" ON public.package_orders
  FOR SELECT USING (public.is_admin() OR (auth.uid() IS NOT NULL AND auth.uid() = user_id));
DROP POLICY IF EXISTS "Package orders admin manage" ON public.package_orders;
DROP POLICY IF EXISTS "Package orders admin insert" ON public.package_orders;
CREATE POLICY "Package orders admin insert" ON public.package_orders
  FOR INSERT WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Package orders admin update" ON public.package_orders;
CREATE POLICY "Package orders admin update" ON public.package_orders
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Customers CRM (Read owner/admin; Write admin/server only — no client DELETE)
DROP POLICY IF EXISTS "Customers read own or admin" ON public.customers;
CREATE POLICY "Customers read own or admin" ON public.customers
  FOR SELECT USING (public.is_admin() OR (auth.uid() IS NOT NULL AND auth.uid() = user_id));
DROP POLICY IF EXISTS "Customers admin manage" ON public.customers;
DROP POLICY IF EXISTS "Customers admin insert" ON public.customers;
CREATE POLICY "Customers admin insert" ON public.customers
  FOR INSERT WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Customers admin update" ON public.customers;
CREATE POLICY "Customers admin update" ON public.customers
  FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Banners
DROP POLICY IF EXISTS "Public read banners" ON public.banners;
CREATE POLICY "Public read banners" ON public.banners
  FOR SELECT USING (is_active = true OR public.is_admin());
DROP POLICY IF EXISTS "Admin manage banners" ON public.banners;
CREATE POLICY "Admin manage banners" ON public.banners
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Email Notifications & Server-only operational tables
DROP POLICY IF EXISTS "Admin only email notifications" ON public.email_notifications;
CREATE POLICY "Admin only email notifications" ON public.email_notifications
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());
REVOKE ALL ON public.email_settings FROM anon, authenticated;
REVOKE ALL ON public.order_rate_limits FROM anon, authenticated;
REVOKE ALL ON public.package_order_tokens FROM anon, authenticated;
REVOKE DELETE ON public.package_orders, public.customers, public.bookings, public.orders, public.payments, public.bank_transfers, public.audit_logs FROM anon, authenticated;

-- Public catalog & storefront content (Prices editable exclusively by admin)
DROP POLICY IF EXISTS "Public read packages" ON public.packages;
CREATE POLICY "Public read packages" ON public.packages FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin manage packages" ON public.packages;
CREATE POLICY "Admin manage packages" ON public.packages FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read services" ON public.services;
CREATE POLICY "Public read services" ON public.services FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin manage services" ON public.services;
CREATE POLICY "Admin manage services" ON public.services FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read package_services" ON public.package_services;
CREATE POLICY "Public read package_services" ON public.package_services FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin manage package_services" ON public.package_services;
CREATE POLICY "Admin manage package_services" ON public.package_services FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read faqs" ON public.faqs;
CREATE POLICY "Public read faqs" ON public.faqs FOR SELECT USING (is_active = true OR public.is_admin());
DROP POLICY IF EXISTS "Admin manage faqs" ON public.faqs;
CREATE POLICY "Admin manage faqs" ON public.faqs FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read reviews" ON public.reviews;
CREATE POLICY "Public read reviews" ON public.reviews FOR SELECT USING (is_approved = true OR public.is_admin());
DROP POLICY IF EXISTS "Admin manage reviews" ON public.reviews;
CREATE POLICY "Admin manage reviews" ON public.reviews FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Store settings & Bank settings:
-- Direct table SELECT restricted to admin; public storefront uses get_public_store_settings() RPC
DROP POLICY IF EXISTS "Public read store_settings" ON public.store_settings;
DROP POLICY IF EXISTS "Admin read store_settings" ON public.store_settings;
CREATE POLICY "Admin read store_settings" ON public.store_settings
  FOR SELECT USING (public.is_admin());
DROP POLICY IF EXISTS "Admin manage store_settings" ON public.store_settings;
CREATE POLICY "Admin manage store_settings" ON public.store_settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin only store_bank_settings" ON public.store_bank_settings;
CREATE POLICY "Admin only store_bank_settings" ON public.store_bank_settings
  FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Public read availability" ON public.availability;
CREATE POLICY "Public read availability" ON public.availability FOR SELECT USING (true);
DROP POLICY IF EXISTS "Admin manage availability" ON public.availability;
CREATE POLICY "Admin manage availability" ON public.availability FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin read staff" ON public.staff;
CREATE POLICY "Admin read staff" ON public.staff FOR SELECT USING (public.is_admin());
DROP POLICY IF EXISTS "Admin manage staff" ON public.staff;
CREATE POLICY "Admin manage staff" ON public.staff FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Users, Profiles & Admin Roles (Customers cannot elevate roles or add themselves to admin_roles)
DROP POLICY IF EXISTS "Users read own or admin" ON public.users;
CREATE POLICY "Users read own or admin" ON public.users FOR SELECT USING (auth.uid() = uid OR public.is_admin());
DROP POLICY IF EXISTS "Users insert self" ON public.users;
CREATE POLICY "Users insert self" ON public.users FOR INSERT WITH CHECK (auth.uid() = uid AND role = 'customer');
DROP POLICY IF EXISTS "Admin manage users" ON public.users;
CREATE POLICY "Admin manage users" ON public.users FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Profiles read own or admin" ON public.profiles;
CREATE POLICY "Profiles read own or admin" ON public.profiles FOR SELECT USING (auth.uid() = uid OR public.is_admin());
DROP POLICY IF EXISTS "Profiles insert own" ON public.profiles;
CREATE POLICY "Profiles insert own" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = uid);
DROP POLICY IF EXISTS "Profiles update own or admin" ON public.profiles;
CREATE POLICY "Profiles update own or admin" ON public.profiles FOR UPDATE USING (auth.uid() = uid OR public.is_admin()) WITH CHECK (auth.uid() = uid OR public.is_admin());

DROP POLICY IF EXISTS "Admin roles read self or admin" ON public.admin_roles;
CREATE POLICY "Admin roles read self or admin" ON public.admin_roles FOR SELECT USING (auth.uid() = uid OR public.is_admin());
DROP POLICY IF EXISTS "Admin roles manage" ON public.admin_roles;
CREATE POLICY "Admin roles manage" ON public.admin_roles FOR ALL USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Carts (Owner only)
DROP POLICY IF EXISTS "Carts owner manage" ON public.carts;
CREATE POLICY "Carts owner manage" ON public.carts FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Bookings, Orders, Items, Payments, Transfers:
-- Direct client INSERT/DELETE disabled so prices/totals/statuses cannot be tampered with;
-- Customers create records strictly through SECURITY DEFINER RPCs or server routes.
DROP POLICY IF EXISTS "Bookings read owner or admin" ON public.bookings;
CREATE POLICY "Bookings read owner or admin" ON public.bookings FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Bookings insert owner" ON public.bookings;
DROP POLICY IF EXISTS "Bookings update admin" ON public.bookings;
CREATE POLICY "Bookings update admin" ON public.bookings FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Booking items read owner or admin" ON public.booking_items;
CREATE POLICY "Booking items read owner or admin" ON public.booking_items FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Booking items insert owner" ON public.booking_items;

DROP POLICY IF EXISTS "Orders read owner or admin" ON public.orders;
CREATE POLICY "Orders read owner or admin" ON public.orders FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Orders insert owner" ON public.orders;
DROP POLICY IF EXISTS "Orders update admin" ON public.orders;
CREATE POLICY "Orders update admin" ON public.orders FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Order items read owner or admin" ON public.order_items;
CREATE POLICY "Order items read owner or admin" ON public.order_items FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Order items insert owner" ON public.order_items;

DROP POLICY IF EXISTS "Payments read owner or admin" ON public.payments;
CREATE POLICY "Payments read owner or admin" ON public.payments FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Payments insert owner" ON public.payments;
DROP POLICY IF EXISTS "Payments update admin" ON public.payments;
CREATE POLICY "Payments update admin" ON public.payments FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Transfers read owner or admin" ON public.bank_transfers;
CREATE POLICY "Transfers read owner or admin" ON public.bank_transfers FOR SELECT USING (auth.uid() = user_id OR public.is_admin());
DROP POLICY IF EXISTS "Transfers insert owner" ON public.bank_transfers;
DROP POLICY IF EXISTS "Transfers update admin" ON public.bank_transfers;
CREATE POLICY "Transfers update admin" ON public.bank_transfers FOR UPDATE USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Notifications & Immutable Audit Logs
DROP POLICY IF EXISTS "Notifications read owner or admin" ON public.notifications;
CREATE POLICY "Notifications read owner or admin" ON public.notifications FOR SELECT USING (
  (target_role = 'user' AND auth.uid() = user_id)
  OR (target_role = 'admin' AND public.is_admin())
);
DROP POLICY IF EXISTS "Notifications insert authenticated" ON public.notifications;
DROP POLICY IF EXISTS "Notifications insert admin only" ON public.notifications;
CREATE POLICY "Notifications insert admin only" ON public.notifications
  FOR INSERT WITH CHECK (public.is_admin());
DROP POLICY IF EXISTS "Notifications update owner or admin" ON public.notifications;
CREATE POLICY "Notifications update owner or admin" ON public.notifications FOR UPDATE USING (
  (target_role = 'user' AND auth.uid() = user_id)
  OR (target_role = 'admin' AND public.is_admin())
);

DROP POLICY IF EXISTS "Audit logs admin only" ON public.audit_logs;
DROP POLICY IF EXISTS "Audit logs admin read" ON public.audit_logs;
CREATE POLICY "Audit logs admin read" ON public.audit_logs
  FOR SELECT USING (public.is_admin());
DROP POLICY IF EXISTS "Audit logs admin insert" ON public.audit_logs;
CREATE POLICY "Audit logs admin insert" ON public.audit_logs
  FOR INSERT WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. Controlled Settings RPCs + Atomic Booking, Cancellation & Transfer RPCs
-- ----------------------------------------------------------------------------

-- Safe public settings reader (excludes bank account & IBAN completely)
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

-- Least-privilege bank transfer details reader:
-- Only verified admins may omit p_booking_id; customers must pass a non-cancelled bank_transfer booking or package_order they own.
CREATE OR REPLACE FUNCTION public.get_bank_transfer_details(p_booking_id text DEFAULT NULL)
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
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.package_orders po
      WHERE po.id = v_id
        AND po.user_id = v_uid
        AND po.payment_method = 'bank_transfer'
        AND po.status NOT IN ('cancelled', 'rejected')
    ) THEN
      RAISE EXCEPTION 'غير مصرح بالوصول إلى بيانات التحويل لهذا الطلب أو الحجز.';
    END IF;
  END IF;

  SELECT * INTO v_bank FROM public.store_bank_settings WHERE id = 'main' LIMIT 1;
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

REVOKE ALL ON FUNCTION public.get_bank_transfer_details(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_bank_transfer_details(text) TO authenticated, service_role;

-- Server-only sliding-window anti-abuse & duplicate guard for public package order submissions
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
  v_phone text := regexp_replace(COALESCE(p_phone_digits, ''), '\D', '', 'g');
  v_ip_15m integer := 0;
  v_ip_24h integer := 0;
  v_phone_30m integer := 0;
BEGIN
  -- Clean expired rate-limit entries (> 24 hours; never touches orders)
  DELETE FROM public.order_rate_limits WHERE created_at < now() - interval '24 hours';

  SELECT count(*) INTO v_ip_15m
  FROM public.order_rate_limits
  WHERE ip_hash = v_ip AND created_at >= now() - interval '15 minutes';

  IF v_ip_15m >= 5 THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'تم إرسال عدة طلبات متتالية من نفس الاتصال. يرجى الانتظار ١٥ دقيقة ثم المحاولة مجدداً.',
      'retryAfterSeconds', 900
    );
  END IF;

  SELECT count(*) INTO v_ip_24h
  FROM public.order_rate_limits
  WHERE ip_hash = v_ip AND created_at >= now() - interval '24 hours';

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
    WHERE phone_digits = v_phone AND created_at >= now() - interval '30 minutes';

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
      WHERE regexp_replace(po.customer_phone, '\D', '', 'g') = v_phone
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

  INSERT INTO public.order_rate_limits (id, ip_hash, phone_digits)
  VALUES (
    'orl-' || floor(extract(epoch from now()) * 1000)::text || '-' || substr(md5(random()::text), 1, 8),
    v_ip,
    v_phone
  );

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION public.check_package_order_rate_limit(text, text, text, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_package_order_rate_limit(text, text, text, date) TO service_role;

-- Atomic booking creation (server-authoritative prices, cities, quantities & slot lock)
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
  v_avail_id text := p_city || '_' || to_char(p_event_date, 'YYYY-MM-DD');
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
  IF p_event_date < current_date THEN
    RAISE EXCEPTION 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.';
  END IF;
  IF p_payment_method NOT IN ('cash', 'bank_transfer') THEN
    RAISE EXCEPTION 'طريقة الدفع المسموحة هي الدفع النقدي أو التحويل البنكي فقط.';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'سلة الطلبات فارغة.';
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

  UPDATE public.availability
  SET booked_slots = v_avail.booked_slots || jsonb_build_array(p_start_time)
  WHERE id = v_avail_id;

  INSERT INTO public.bookings (
    id, reference_number, user_id, city, event_date, start_time, end_time,
    duration_hours, hall_name, hall_address, guest_count, event_type,
    customer_name, customer_phone, customer_email, notes, items_summary,
    total_amount, status, payment_method, payment_status
  ) VALUES (
    v_booking_id, v_ref, v_uid, p_city, p_event_date, p_start_time, COALESCE(p_end_time, ''),
    COALESCE(p_duration_hours, 6), trim(p_hall_name), trim(p_hall_address), GREATEST(1, p_guest_count), trim(p_event_type),
    trim(p_customer_name), trim(p_customer_phone), COALESCE(trim(p_customer_email), ''), COALESCE(trim(p_notes), ''), v_summary,
    v_total, 'new', p_payment_method, 'unpaid'
  );

  INSERT INTO public.orders (id, order_number, user_id, booking_id, subtotal, total, status)
  VALUES (v_order_id, v_ref, v_uid, v_booking_id, v_total, v_total, 'pending');

  INSERT INTO public.payments (id, booking_id, user_id, method, amount, status)
  VALUES (v_payment_id, v_booking_id, v_uid, p_payment_method, v_total, 'unpaid');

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
    'طلب حجز جديد من ' || trim(p_customer_name) || ' في ' || CASE WHEN p_city = 'makkah' THEN 'مكة المكرمة' ELSE 'جدة' END || ' بتاريخ ' || to_char(p_event_date, 'YYYY-MM-DD') || '.',
    'new_booking', v_booking_id, false
  );

  RETURN jsonb_build_object(
    'bookingId', v_booking_id,
    'paymentId', v_payment_id,
    'referenceNumber', v_ref,
    'totalAmount', v_total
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

DROP FUNCTION IF EXISTS public.submit_ertah_transfer(text, text, text, text, text, text);
CREATE FUNCTION public.submit_ertah_transfer(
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

  -- Reject Data URLs, external URLs, or traversal; enforce private bucket folder ownership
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
  IF v_booking.payment_status NOT IN ('unpaid', 'rejected') THEN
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

  UPDATE public.bookings SET payment_status = 'pending_verification' WHERE id = p_booking_id;
  UPDATE public.payments SET status = 'pending_verification' WHERE id = p_payment_id;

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
-- 9. Storage Buckets & Policies (Media Public, Receipts Private)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES ('ertah-media', 'ertah-media', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO storage.buckets (id, name, public)
VALUES ('ertah-receipts', 'ertah-receipts', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public view ertah media" ON storage.objects;
CREATE POLICY "Public view ertah media" ON storage.objects
  FOR SELECT USING (bucket_id = 'ertah-media');

DROP POLICY IF EXISTS "Admin manage ertah media" ON storage.objects;
CREATE POLICY "Admin manage ertah media" ON storage.objects
  FOR ALL USING (bucket_id = 'ertah-media' AND public.is_admin())
  WITH CHECK (bucket_id = 'ertah-media' AND public.is_admin());

DROP POLICY IF EXISTS "Owner upload ertah receipts" ON storage.objects;
CREATE POLICY "Owner upload ertah receipts" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'ertah-receipts'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Owner or admin read ertah receipts" ON storage.objects;
CREATE POLICY "Owner or admin read ertah receipts" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'ertah-receipts'
    AND (
      public.is_admin()
      OR (storage.foldername(name))[1] = auth.uid()::text
    )
  );

-- ----------------------------------------------------------------------------
-- 10. Idempotent Initial Catalog & Settings Seed
--     NOTE: No invented testimonials (reviews) or fake staff records are seeded.
--     NOTE: Packages keep price NULL and contents empty until set by Admin.
-- ----------------------------------------------------------------------------
INSERT INTO public.store_settings (
  id, store_name_ar, store_name_en, whatsapp, snapchat, tiktok, cities,
  working_hours, cash_payment_policy,
  hero_title, hero_subtitle, hero_image_url, hero_banners, promo_banner, about_content, booking_policy,
  cancellation_policy, terms_of_use, privacy_policy
) VALUES (
  'main', 'ارتاح', 'ERTAH', '0569035974', 'mmnw_an', 'zsmnw2', '["makkah","jeddah"]'::jsonb,
  'يومياً من ٤:٠٠ عصراً حتى ١٢:٠٠ منتصف الليل — وخدمة الفعاليات على مدار الساعة',
  'الدفع نقداً عند الاتفاق أو التنفيذ وفق تنسيق إدارة ارتاح.',
  'مع ارتاح.. مناسبتك أجمل وخصوصيتك بأمان',
  'نقدم لكم خدمات الخصوصية والتنظيم للمناسبات والأعراس، لنمنحكم الراحة والطمأنينة في أجمل لحظاتكم',
  '/src/assets/images/hero_bride_privacy_1796013259790.jpg',
  '[{"id":"hero-1","title":"مع ارتاح.. مناسبتك أجمل وخصوصيتك بأمان","subtitle":"نقدم لكم خدمات الخصوصية والتنظيم للمناسبات والأعراس لنمنحكم الراحة والطمأنينة","imageUrl":"/src/assets/images/hero_bride_privacy_1796013259790.jpg","targetLink":"/services","primaryBtnLabel":"استعرض خدماتنا","primaryBtnLink":"/services","secondaryBtnLabel":"احجز مناسبتك","secondaryBtnLink":"/checkout","sortOrder":1,"isActive":true},{"id":"hero-2","title":"باقات ارتاح المتكاملة لحفلات الزفاف","subtitle":"اختاري بين الباقة الأساسية والذهبية والملكية VIP في مكة المكرمة وجدة","imageUrl":"/src/assets/images/hero_ertah_wedding_1796011897173.jpg","targetLink":"/packages","primaryBtnLabel":"استعرض الباقات","primaryBtnLink":"/packages","secondaryBtnLabel":"احجز مناسبتك","secondaryBtnLink":"/checkout","sortOrder":2,"isActive":true},{"id":"hero-3","title":"تنظيم المناسبات ووصيفات أهل العروس والعريس","subtitle":"طاقم نسائي راقٍ ومدرب لاستقبال ضيوفكم وإدارة الضيافة والزفة بكل ثقة","imageUrl":"/src/assets/images/service_bridal_usher_1796011899197.jpg","targetLink":"/events-hospitality","primaryBtnLabel":"تنظيم المناسبات","primaryBtnLink":"/events-hospitality","secondaryBtnLabel":"احجز مناسبتك","secondaryBtnLink":"/checkout","sortOrder":3,"isActive":true}]'::jsonb,
  '{"title":"احجز مناسبتك الآن بكل سهولة","subtitle":"واستمتع بتجربة مميزة مع ارتاح","buttonLabel":"احجز الآن","targetLink":"/checkout","imageUrl":"/src/assets/images/hero_ertah_wedding_1796011897173.jpg","isActive":true}'::jsonb,
  'مؤسسة ارتاح (ERTAH) متخصصة في حماية الخصوصية ومنع التصوير في حفلات الزفاف والمناسبات النسائية والخاصة، إلى جانب تنظيم المناسبات وتنسيق الضيافة والوصيفات في مكة المكرمة وجدة.',
  '• يتم تقديم طلب الحجز عبر الموقع واختيار المدينة (مكة المكرمة أو جدة فقط).\n• جميع الطلبات تخضع لمراجعة الإدارة والتحقق من توفر الطاقم والمواعيد قبل التأكيد النهائي.',
  '• يمكن للعميل تقديم طلب إلغاء الحجز من صفحة حجوزاتي قبل موعد المناسبة بوقت كافٍ وفق اتفاق الإدارة.',
  '• يلتزم العميل بتزويد بيانات صحيحة لموقع القاعة وتوقيت المناسبة داخل مكة المكرمة أو جدة.',
  '• تحافظ منصة ارتاح على سرية جميع بيانات العملاء وتفاصيل القاعات وأرقام الهواتف وإيصالات التحويل البنكي.'
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.store_bank_settings (
  id, bank_name, bank_account_name, bank_account_number, bank_iban
) VALUES (
  'main', '', '', '', ''
) ON CONFLICT (id) DO NOTHING;

INSERT INTO public.packages (
  id, slug, name, subtitle, description, tier, price, is_active, is_visible, is_most_popular,
  duration, cities, deliverables, image_url, features, service_ids, sort_order
) VALUES
(
  'pkg-basic', 'basic', 'باقة ارتاح الأساسية',
  'الحماية الأساسية لخصوصية المدعوات عند البوابة',
  'باقة مصممة لتأمين مدخل القاعة وخصوصية المناسبات في مكة المكرمة وجدة وفق التفاصيل المعتمدة من الإدارة.',
  'basic', NULL, false, true, false, '', '["makkah","jeddah"]'::jsonb, '[]'::jsonb,
  '/src/assets/images/package_basic_lavender_1796011898421.jpg',
  '[]'::jsonb, '[]'::jsonb, 1
),
(
  'pkg-gold', 'gold', 'باقة ارتاح الذهبية',
  'تفتيش احترافي وتنظيم متكامل لخصوصية المناسبة',
  'الباقة الذهبية لخصوصية الأعراس والمناسبات في مكة المكرمة وجدة، تُحدد محتوياتها وتسعيرتها مباشرة من لوحة تحكم الإدارة.',
  'gold', NULL, false, true, false, '', '["makkah","jeddah"]'::jsonb, '[]'::jsonb,
  '/src/assets/images/package_gold_luxury_1796011897937.jpg',
  '[]'::jsonb, '[]'::jsonb, 2
),
(
  'pkg-vip', 'vip-royal', 'باقة ارتاح الملكية VIP',
  'أعلى درجات الحماية والخصوصية لحفلات الزفاف الكبرى',
  'الباقة الملكية VIP المصممة لليلة العمر في مكة المكرمة وجدة، وتُعرض خدماتها وسعرها المعتمد فور إدخالها من إدارة المتجر.',
  'vip', NULL, false, true, false, '', '["makkah","jeddah"]'::jsonb, '[]'::jsonb,
  '/src/assets/images/package_vip_royal_1796011898939.jpg',
  '[]'::jsonb, '[]'::jsonb, 3
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.services (id, slug, name, category, description, details, pricing_type, unit_label, price, allow_quantity, max_quantity, cities, is_active, image_url, sort_order) VALUES
('svc-door-inspectors', 'door-inspectors', 'مفتشات عند الباب', 'privacy', 'طاقم نسائي متخصص ومؤهل للاستقبال عند بوابات القاعات لتنظيم دخول الضيوف وضمان عدم إدخال أي أجهزة تصوير غير مصرح بها بلباقة واحترافية.', '["مظهر أنيق وموحد يليق بمستوى القاعة","تعامل لطيف وراقٍ مع المدعوات وكبار السن","تنسيق مستمر مع مشرفة القاعة وأهل العروس"]'::jsonb, 'per_unit', 'مفتشة', NULL, true, 20, '["makkah","jeddah"]'::jsonb, false, '/src/assets/images/service_privacy_team_1796011899462.jpg', 1),
('svc-privacy-pouches', 'privacy-pouches', 'جرابات مانعة للتصوير', 'privacy', 'جرابات فاخرة مخصصة لحفظ الجوالات ومنع فتح الكاميرا أو التصوير داخل القاعة مع إبقاء الجوال مع صاحبته بأمان تام.', '["تصميم أنيق يحمي الجوال من الخدوش","إغلاق محكم يُفتح عند المغادرة عبر المفتشة","مناسبة لجميع مقاسات الهواتف الذكية"]'::jsonb, 'fixed', 'للمناسبة', 200, true, 100, '["makkah","jeddah"]'::jsonb, true, '/src/assets/images/package_basic_lavender_1796011898421.jpg', 2),
('svc-phone-collection', 'phone-collection', 'سحب جولات', 'privacy', 'نظام آمن ومنظم لاستلام الجوالات عند البوابة وحفظها في صناديق مرقمة مع تسليم بطاقة أرقام خاصة لكل ضيفة لضمان الاسترجاع السريع.', '["بطاقات ترقيم مزدوجة تمنع أي خطأ عند الاستلام","تأمين كامل لصناديق الحفظ طوال وقت الحفل","فريق سريع عند الخروج لتفادي الازدحام"]'::jsonb, 'fixed', 'للمناسبة', 300, true, 10, '["makkah","jeddah"]'::jsonb, true, '', 3),
('svc-inspection-device', 'inspection-device', 'جهاز التفتيش', 'privacy', 'أجهزة فحص إلكترونية حساسة ودقيقة للكشف عن الجوالات والكاميرات المخفية دون ملامسة الضيوف وبأعلى معايير الاحترام والخصوصية.', '["فحص سريع ودقيق خلال ثوانٍ","آمن تماماً ولا يتسبب بأي إزعاج للمدعوات","تشغيل عبر مفتشات مدربات على استخدامه"]'::jsonb, 'per_unit', 'جهاز', NULL, true, 10, '["makkah","jeddah"]'::jsonb, false, '/src/assets/images/package_gold_luxury_1796011897937.jpg', 4),
('svc-hall-phone-inspectors', 'hall-phone-inspectors', 'مفتشات جوالات الحفلات', 'privacy', 'مفتشات متجولات داخل القاعة لمتابعة الالتزام بسياسة منع التصوير وضمان راحة العروس والمدعوات طوال ساعات الحفل.', '["مراقبة احترافية هادئة دون إفساد أجواء الفرح","تنبيه لبق وحازم عند أي محاولة تصوير","تغطية محيط الكوشة والممرات الرئيسية"]'::jsonb, 'per_unit', 'مفتشة', NULL, true, 15, '["makkah","jeddah"]'::jsonb, false, '', 5),
('svc-zaffa-support', 'zaffa-support', 'خدمة ساهر', 'privacy', 'خدمة ساهر المخصصة لتكثيف الرقابة والخصوصية ومنع التصوير داخل القاعة وخلال لحظة زفة العروس وحتى مغادرتها، لحماية أدق اللحظات وأكثرها خصوصية.', '["تواجد مكثف لمراقبة القاعة وممر الزفة ومنصة العروس","تنظيم وقوف المدعوات لضمان وضوح الرؤية وعدم التصوير","تنسيق مباشر مع المصورة الرسمية المعتمدة فقط"]'::jsonb, 'fixed', 'للمناسبة', 400, true, 10, '["makkah","jeddah"]'::jsonb, true, '', 6),
('svc-authorized-stickers', 'authorized-stickers', 'استكرات للجوالات المصرحة', 'privacy', 'استكرات خاصة عالية الجودة تغطي عدسات الكاميرا للأجهزة المصرح بدخولها دون ترك أي أثر لاصق.', '["آمنة تماماً على عدسات الجوالات ولا تترك بقايا","تصميم مميز يسهل ملاحظته من المفتشات داخل القاعة","تتيح الاحتفاظ بالجوال مع تعطيل الكاميرا بالكامل"]'::jsonb, 'per_unit', 'مجموعة', NULL, true, 50, '["makkah","jeddah"]'::jsonb, false, '', 7),
('svc-qr-service', 'qr-service', 'خدمة باركود بالجوال', 'privacy', 'نظام باركود رقمي أنيق لبطاقات الدعوة وتنظيم الدخول أو تعليمات الخصوصية للضيوف.', '["تحقق سريع من بطاقات الدعوة عبر الجوال","توجيه تلقائي لإرشادات الخصوصية ومنع التصوير","تقليل التكدس عند مداخل القاعات الكبرى"]'::jsonb, 'fixed', 'للمناسبة', NULL, false, 1, '["makkah","jeddah"]'::jsonb, false, '/src/assets/images/package_vip_royal_1796011898939.jpg', 8),
('svc-event-organization', 'event-organization', 'تنظيم المناسبات والفعاليات', 'hospitality', 'إشراف وتنسيق متكامل لحفلات الزفاف والملكات والفعاليات الخاصة في مكة المكرمة وجدة.', '["منسقة ميدانية لإدارة جدول الحفل والزفة والضيافة","استقبال وتسكين المدعوات وفق خطة الطاولات VIP","التنسيق بين فريق القاعة والضيافة والتصوير المعتمد"]'::jsonb, 'starting_from', 'للمناسبة', NULL, false, 1, '["makkah","jeddah"]'::jsonb, false, '/src/assets/images/service_bridal_usher_1796011899197.jpg', 9),
('svc-bridal-ushers', 'bridal-ushers', 'وصيفات أهل العروس والعريس', 'hospitality', 'وصيفات ومضيفات استقبال بزي راقٍ لخدمة ومرافقة أهل العروس وأهل العريس والترحيب بكبار الضيوف طوال الأمسية.', '["مرافقة خاصة لأم العروس وأم العريس وكبار الضيوف","استقبال المدعوات بابتسامة وإرشادهن لأماكنهن","إشراف على تقديم الضيافة والقهوة السعودية والهدايا التذكارية"]'::jsonb, 'per_unit', 'وصيفة', NULL, true, 20, '["makkah","jeddah"]'::jsonb, false, '/src/assets/images/hero_ertah_wedding_1796011897173.jpg', 10)
ON CONFLICT (id) DO NOTHING;

-- Guarded idempotent correction for the three explicitly priced services:
-- Fixes legacy names, NULL/0 prices, or untouched initial seeds while preserving intentional admin edits.
UPDATE public.services
SET
  price = 200,
  is_active = true,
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
    WHEN name IN ('سحب الجوالات', '') OR updated_at <= created_at + interval '2 seconds' THEN 'سحب جولات'
    ELSE name
  END,
  price = CASE
    WHEN price IS NULL OR price = 0 OR updated_at <= created_at + interval '2 seconds' THEN 300
    ELSE price
  END,
  is_active = true,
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
    WHEN name IN ('خدمة الزفة والمساعدة', 'ساهر', '') OR updated_at <= created_at + interval '2 seconds' THEN 'خدمة ساهر'
    ELSE name
  END,
  price = CASE
    WHEN price IS NULL OR price = 0 OR updated_at <= created_at + interval '2 seconds' THEN 400
    ELSE price
  END,
  is_active = true,
  allow_quantity = true
WHERE id = 'svc-zaffa-support'
  AND (
    price IS NULL
    OR price = 0
    OR name IN ('خدمة الزفة والمساعدة', 'ساهر', '')
    OR updated_at <= created_at + interval '2 seconds'
  );

INSERT INTO public.email_settings (id, provider, recipient_email, sender_email, notifications_enabled)
VALUES ('main', 'resend', 'artah.store1@gmail.com', '', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.faqs (id, question, answer, category, sort_order, is_active) VALUES
('faq-1', 'ما هي المدن التي تغطيها خدمات ارتاح؟', 'تتوفر خدمات ارتاح حصرياً في مكة المكرمة وجدة لجميع القاعات والاستراحات والفنادق.', 'التغطية', 1, true),
('faq-2', 'هل يتم تأكيد الحجز تلقائياً بمجرد إرسال الطلب؟', 'لا، بعد إرسال طلب الحجز يصل للإدارة للمراجعة والتحقق من توفر الطاقم والموعد، ثم يتم تأكيد الحجز وإشعاركم عبر حسابكم وواتساب.', 'الحجز', 2, true),
('faq-3', 'ما هي طرق الدفع المتاحة في متجر ارتاح؟', 'نعتمد طريقتين فقط للدفع: الدفع النقدي (كاش) عند تقديم الخدمة أو حسب الاتفاق مع الإدارة، أو التحويل البنكي مع رفع صورة إيصال التحويل لمراجعته واعتماده من الإدارة.', 'الدفع', 3, true),
('faq-4', 'هل تترك استكرات الجوالات المصرحة أثراً على الكاميرا؟', 'نستخدم استكرات مصممة خصيصاً لتغطية عدسة الكاميرا بأمان دون ترك أي بقايا لاصقة أو خدوش عند إزالتها بعد المناسبة.', 'الخدمات', 4, true),
('faq-5', 'كيف يتم التعامل مع الضيوف عند سحب جولات أو التفتيش؟', 'طاقم ارتاح مدرب على أعلى درجات اللباقة والاحترام والهدوء، مع استخدام بطاقات ترقيم دقيقة أو جرابات تحافظ على بقاء الجوال مع صاحبته بأمان.', 'الخصوصية', 5, true)
ON CONFLICT (id) DO NOTHING;

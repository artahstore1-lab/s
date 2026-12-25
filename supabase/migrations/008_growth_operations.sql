-- ============================================================================
-- ERTAH — Migration 008: Growth & operations foundations
--
-- Scope (schema only; apply after 001-007, together with the matching
-- API/frontend/worker release):
--   1. Quote-pricing settings on store_settings.
--   2. staff_assignments with database-enforced time-conflict prevention.
--   3. order_drafts recoverable by a hashed, expiring token (server-only).
--   4. payment_gateway_intents / payment_gateway_events (no secrets, no PAN,
--      no checkout/client secrets, no raw webhook payloads).
--   5. notification_outbox for scheduled, claimable outbound notifications.
--   6. Reporting indexes.
--
-- Conventions carried over from 001-007:
--   * Business entity ids are text (staff, package_orders, bookings,
--     payments); only auth user ids are uuid.
--   * Cities are 'makkah' / 'jeddah'. Money is numeric(10,2), percents
--     numeric(5,2).
--   * Roles: is_admin() = any active admin incl. staff (operational read),
--     is_manager_or_above() = manager/super_admin, is_super_admin().
--   * Financial and token-bearing writes are server/service_role only
--     (007 revoked direct client writes on package_orders/payments).
--   * No DELETE policies on operational/financial history; cancel by status.
--
-- Defaults are deliberately neutral (tax 0, transport 0, custom-bundle
-- discount 0, adjustments disabled): an admin must configure real values.
-- The server remains authoritative for every quote, payment state change and
-- notification send; nothing here trusts client-computed amounts.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Quote-pricing settings on store_settings
--
-- Direct table access stays manager-only (005). Customer-facing values are
-- exposed only through the allowlisted get_public_store_settings() RPC below.
-- Adjustment config shapes (validated semantically by the server before a
-- quote is issued; the database enforces object shape, the enabled flag,
-- tier-array shape and a size cap):
--   guest_adjustment_config / duration_adjustment_config:
--     {"enabled": false,
--      "tiers": [{"min": 0, "max": 100, "type": "percent", "value": 0}]}
--     (guest tiers key on guest count, duration tiers on hours;
--      "max": null means unbounded; type is "percent" or "fixed")
--   city_adjustment_config:
--     {"enabled": false,
--      "makkah": {"type": "percent", "value": 0},
--      "jeddah": {"type": "percent", "value": 0}}
-- A quote issued to a customer must be snapshotted (breakdown + valid-until)
-- onto the draft/order by the server; later settings edits must not silently
-- reprice an already-issued quote.
-- ----------------------------------------------------------------------------
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS tax_percent numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_included_in_prices boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS transport_fee_makkah numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS transport_fee_jeddah numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS quote_validity_days integer NOT NULL DEFAULT 7,
  ADD COLUMN IF NOT EXISTS custom_bundle_discount_percent numeric(5, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS guest_adjustment_config jsonb NOT NULL DEFAULT '{"enabled": false, "tiers": []}'::jsonb,
  ADD COLUMN IF NOT EXISTS duration_adjustment_config jsonb NOT NULL DEFAULT '{"enabled": false, "tiers": []}'::jsonb,
  ADD COLUMN IF NOT EXISTS city_adjustment_config jsonb NOT NULL DEFAULT '{"enabled": false, "makkah": {"type": "percent", "value": 0}, "jeddah": {"type": "percent", "value": 0}}'::jsonb,
  ADD COLUMN IF NOT EXISTS pricing_adjustments jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS online_payment_enabled boolean NOT NULL DEFAULT false;

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_tax_percent_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_tax_percent_check
  CHECK (tax_percent >= 0 AND tax_percent <= 100);

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_transport_fees_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_transport_fees_check
  CHECK (transport_fee_makkah >= 0 AND transport_fee_jeddah >= 0);

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_quote_validity_days_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_quote_validity_days_check
  CHECK (quote_validity_days BETWEEN 1 AND 90);

-- Same 0-90 ceiling as packages.bundle_discount_percent (007).
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_custom_bundle_discount_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_custom_bundle_discount_check
  CHECK (custom_bundle_discount_percent >= 0 AND custom_bundle_discount_percent <= 90);

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_guest_adjustment_config_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_guest_adjustment_config_check
  CHECK (
    jsonb_typeof(guest_adjustment_config) = 'object'
    AND octet_length(guest_adjustment_config::text) <= 8192
    AND (NOT guest_adjustment_config ? 'enabled'
         OR jsonb_typeof(guest_adjustment_config -> 'enabled') = 'boolean')
    AND (NOT guest_adjustment_config ? 'tiers'
         OR (jsonb_typeof(guest_adjustment_config -> 'tiers') = 'array'
             AND jsonb_array_length(guest_adjustment_config -> 'tiers') <= 20))
  );

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_duration_adjustment_config_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_duration_adjustment_config_check
  CHECK (
    jsonb_typeof(duration_adjustment_config) = 'object'
    AND octet_length(duration_adjustment_config::text) <= 8192
    AND (NOT duration_adjustment_config ? 'enabled'
         OR jsonb_typeof(duration_adjustment_config -> 'enabled') = 'boolean')
    AND (NOT duration_adjustment_config ? 'tiers'
         OR (jsonb_typeof(duration_adjustment_config -> 'tiers') = 'array'
             AND jsonb_array_length(duration_adjustment_config -> 'tiers') <= 20))
  );

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_city_adjustment_config_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_city_adjustment_config_check
  CHECK (
    jsonb_typeof(city_adjustment_config) = 'object'
    AND octet_length(city_adjustment_config::text) <= 8192
    AND (NOT city_adjustment_config ? 'enabled'
         OR jsonb_typeof(city_adjustment_config -> 'enabled') = 'boolean')
    AND (NOT city_adjustment_config ? 'makkah'
         OR jsonb_typeof(city_adjustment_config -> 'makkah') = 'object')
    AND (NOT city_adjustment_config ? 'jeddah'
         OR jsonb_typeof(city_adjustment_config -> 'jeddah') = 'object')
  );

-- Public settings reader: previous allowlist (004, incl. deposit config)
-- plus the customer-facing quote settings above. Bank details and every
-- other store_settings column stay excluded. The adjustment configs are
-- pricing inputs a customer sees reflected in a quote; if the business ever
-- treats them as internal, drop them here and compute quotes server-only.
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
        'tax_percent', s.tax_percent,
        'tax_included_in_prices', s.tax_included_in_prices,
        'transport_fee_makkah', s.transport_fee_makkah,
        'transport_fee_jeddah', s.transport_fee_jeddah,
        'quote_validity_days', s.quote_validity_days,
        'custom_bundle_discount_percent', s.custom_bundle_discount_percent,
        'guest_adjustment_config', s.guest_adjustment_config,
        'duration_adjustment_config', s.duration_adjustment_config,
        'city_adjustment_config', s.city_adjustment_config,
        'pricing_adjustments', s.pricing_adjustments,
        'online_payment_enabled', s.online_payment_enabled,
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
-- 2. Staff assignments
--
-- Exactly one parent: a package order XOR a booking. starts_at/ends_at are
-- absolute timestamptz (the server converts the parent event date/time in
-- Asia/Riyadh); adjacent assignments ([) ranges) do not conflict.
-- Conflict prevention is a BEFORE trigger that takes a per-staff advisory
-- transaction lock and then checks overlap, so concurrent inserts/updates
-- for the same staff member serialize instead of racing. This avoids
-- depending on the btree_gist extension for an exclusion constraint.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_assignments (
  id text PRIMARY KEY DEFAULT ('sfa-' || replace(gen_random_uuid()::text, '-', '')),
  staff_id text NOT NULL REFERENCES public.staff(id) ON DELETE RESTRICT,
  package_order_id text NULL REFERENCES public.package_orders(id) ON DELETE RESTRICT,
  booking_id text NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  role_label text NOT NULL DEFAULT '' CHECK (length(role_label) <= 80),
  status text NOT NULL DEFAULT 'assigned'
    CHECK (status IN ('assigned', 'confirmed', 'completed', 'cancelled', 'no_show')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 1000),
  assigned_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT staff_assignments_one_parent_check
    CHECK ((package_order_id IS NOT NULL) <> (booking_id IS NOT NULL)),
  CONSTRAINT staff_assignments_time_range_check
    CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '48 hours')
);

COMMENT ON TABLE public.staff_assignments IS
  'Staff member assigned to exactly one package order or booking for a time window. Active (assigned/confirmed) windows for one staff member cannot overlap; cancel by status, never delete.';

CREATE INDEX IF NOT EXISTS idx_staff_assignments_staff_time
  ON public.staff_assignments (staff_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_package_order
  ON public.staff_assignments (package_order_id, starts_at)
  WHERE package_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staff_assignments_booking
  ON public.staff_assignments (booking_id, starts_at)
  WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staff_assignments_status_time
  ON public.staff_assignments (status, starts_at);

-- One active assignment per staff member per parent record.
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_assignments_active_package_order
  ON public.staff_assignments (staff_id, package_order_id)
  WHERE package_order_id IS NOT NULL AND status IN ('assigned', 'confirmed');
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_assignments_active_booking
  ON public.staff_assignments (staff_id, booking_id)
  WHERE booking_id IS NOT NULL AND status IN ('assigned', 'confirmed');

CREATE OR REPLACE FUNCTION public.prevent_staff_assignment_conflict()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_staff_active boolean;
BEGIN
  IF NEW.status NOT IN ('assigned', 'confirmed') THEN
    RETURN NEW;
  END IF;

  -- Serialize all active-assignment writes for this staff member within the
  -- transaction; the overlap check below then cannot race a concurrent one.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('staff_assignment:' || NEW.staff_id, 0)
  );

  -- A newly assigned (or reassigned) staff member must be active. Rescheduling
  -- an existing assignment for since-deactivated staff stays possible.
  IF TG_OP = 'INSERT' OR NEW.staff_id IS DISTINCT FROM OLD.staff_id THEN
    SELECT s.is_active INTO v_staff_active
    FROM public.staff s
    WHERE s.id = NEW.staff_id;
    IF FOUND AND NOT v_staff_active THEN
      RAISE EXCEPTION 'staff member is inactive';
    END IF;
  END IF;

  -- Do not attach new active assignments to a dead parent record.
  IF TG_OP = 'INSERT'
     OR NEW.package_order_id IS DISTINCT FROM OLD.package_order_id
     OR NEW.booking_id IS DISTINCT FROM OLD.booking_id THEN
    IF NEW.package_order_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.package_orders po
      WHERE po.id = NEW.package_order_id
        AND po.status IN ('cancelled', 'rejected')
    ) THEN
      RAISE EXCEPTION 'package order is cancelled or rejected';
    END IF;
    IF NEW.booking_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = NEW.booking_id
        AND b.status = 'cancelled'
    ) THEN
      RAISE EXCEPTION 'booking is cancelled';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.staff_assignments sa
    WHERE sa.staff_id = NEW.staff_id
      AND sa.id <> NEW.id
      AND sa.status IN ('assigned', 'confirmed')
      AND tstzrange(sa.starts_at, sa.ends_at, '[)')
          && tstzrange(NEW.starts_at, NEW.ends_at, '[)')
  ) THEN
    RAISE EXCEPTION 'staff member already has an assignment overlapping this time window';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_staff_assignment_conflict ON public.staff_assignments;
CREATE TRIGGER prevent_staff_assignment_conflict
BEFORE INSERT OR UPDATE ON public.staff_assignments
FOR EACH ROW EXECUTE FUNCTION public.prevent_staff_assignment_conflict();

DROP TRIGGER IF EXISTS trg_staff_assignments_updated_at ON public.staff_assignments;
CREATE TRIGGER trg_staff_assignments_updated_at
BEFORE UPDATE ON public.staff_assignments
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.staff_assignments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.staff_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.staff_assignments TO authenticated;
GRANT ALL ON public.staff_assignments TO service_role;

-- Operational read for any active admin incl. staff (as with orders/bookings);
-- only managers assign/reschedule. No DELETE policy: cancel by status.
DROP POLICY IF EXISTS "Staff assignments admin read" ON public.staff_assignments;
CREATE POLICY "Staff assignments admin read" ON public.staff_assignments
  FOR SELECT USING (public.is_admin());
DROP POLICY IF EXISTS "Staff assignments manager insert" ON public.staff_assignments;
CREATE POLICY "Staff assignments manager insert" ON public.staff_assignments
  FOR INSERT WITH CHECK (public.is_manager_or_above());
DROP POLICY IF EXISTS "Staff assignments manager update" ON public.staff_assignments;
CREATE POLICY "Staff assignments manager update" ON public.staff_assignments
  FOR UPDATE USING (public.is_manager_or_above())
  WITH CHECK (public.is_manager_or_above());

-- ----------------------------------------------------------------------------
-- 3. Order drafts (server-only)
--
-- The recovery token itself is never stored: the server generates a
-- high-entropy token, returns it to the customer once, and stores only its
-- SHA-256 hex digest in token_hash. Recovery lookups must go through the
-- server (rate-limited via security_rate_limits, 006), must reject expired /
-- revoked / submitted drafts, and should rotate the token on submission.
-- payload may contain customer PII, so there is no client or manager read
-- path at all; expired rows are purged by a server job (index below).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_drafts (
  id text PRIMARY KEY DEFAULT ('drf-' || replace(gen_random_uuid()::text, '-', '')),
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'submitted', 'expired', 'revoked')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload) = 'object'
           AND octet_length(payload::text) <= 65536),
  submitted_package_order_id text NULL
    REFERENCES public.package_orders(id) ON DELETE SET NULL,
  submitted_booking_id text NULL
    REFERENCES public.bookings(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  last_accessed_at timestamptz NULL,
  access_count integer NOT NULL DEFAULT 0 CHECK (access_count >= 0),
  submitted_at timestamptz NULL,
  revoked_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_drafts_one_submitted_parent_check
    CHECK (submitted_package_order_id IS NULL OR submitted_booking_id IS NULL),
  CONSTRAINT order_drafts_expiry_check
    CHECK (expires_at > created_at
           AND expires_at <= created_at + interval '30 days'),
  CONSTRAINT order_drafts_lifecycle_times_check
    CHECK ((submitted_at IS NULL OR submitted_at >= created_at)
           AND (revoked_at IS NULL OR revoked_at >= created_at)
           AND (last_accessed_at IS NULL OR last_accessed_at >= created_at))
);

COMMENT ON TABLE public.order_drafts IS
  'Server-only recoverable order draft. token_hash is the SHA-256 hex digest of the recovery token; the raw token is never stored.';

CREATE INDEX IF NOT EXISTS idx_order_drafts_active_expiry
  ON public.order_drafts (expires_at)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS idx_order_drafts_user_created
  ON public.order_drafts (user_id, created_at DESC)
  WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_order_drafts_status_expiry
  ON public.order_drafts (status, expires_at);

DROP TRIGGER IF EXISTS trg_order_drafts_updated_at ON public.order_drafts;
CREATE TRIGGER trg_order_drafts_updated_at
BEFORE UPDATE ON public.order_drafts
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.order_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_drafts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.order_drafts TO service_role;
-- No policies: service_role (server) only, like package_order_tokens (001).

-- ----------------------------------------------------------------------------
-- 4. Payment gateway intents & events
--
-- Provider-agnostic (provider is a slug, not an enum) and secret-free:
-- gateway API keys/webhook secrets stay in env/Edge Function secrets, card
-- data never reaches this database, and checkout URLs / client secrets are
-- deliberately not stored (they can embed session tokens). metadata and
-- sanitized_payload are allowlisted, size-capped jsonb written by the
-- server only; the database cannot prove they contain no secret, so the
-- server must never copy raw gateway payloads into them (payload_hash keeps
-- a fingerprint of the raw webhook body for forensics instead).
-- Intents link to the existing payments ledger (004) once a ledger row
-- exists; amount/currency here must match what the server asked the gateway
-- to collect, and a captured intent is reconciled into payments by the
-- server state machine, never by the client.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payment_gateway_intents (
  id text PRIMARY KEY DEFAULT ('pgi-' || replace(gen_random_uuid()::text, '-', '')),
  provider text NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  provider_intent_id text NULL
    CHECK (provider_intent_id IS NULL OR length(provider_intent_id) BETWEEN 1 AND 255),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 128),
  package_order_id text NULL REFERENCES public.package_orders(id) ON DELETE RESTRICT,
  booking_id text NULL REFERENCES public.bookings(id) ON DELETE RESTRICT,
  payment_id text NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
  user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  payment_kind text NOT NULL DEFAULT 'full'
    CHECK (payment_kind IN ('full', 'deposit', 'remaining', 'additional', 'refund')),
  amount numeric(10, 2) NOT NULL CHECK (amount > 0 AND amount <= 1000000),
  currency text NOT NULL DEFAULT 'SAR' CHECK (currency ~ '^[A-Z]{3}$'),
  status text NOT NULL DEFAULT 'created'
    CHECK (status IN ('created', 'pending', 'authorized', 'captured',
                      'failed', 'cancelled', 'expired', 'refunded')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(metadata) = 'object'
           AND octet_length(metadata::text) <= 4096),
  failure_code text NULL CHECK (failure_code IS NULL OR length(failure_code) <= 80),
  failure_message text NULL CHECK (failure_message IS NULL OR length(failure_message) <= 500),
  expires_at timestamptz NULL,
  authorized_at timestamptz NULL,
  captured_at timestamptz NULL,
  failed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT payment_gateway_intents_one_parent_check
    CHECK ((package_order_id IS NOT NULL) <> (booking_id IS NOT NULL)),
  CONSTRAINT payment_gateway_intents_provider_idempotency_unique
    UNIQUE (provider, idempotency_key)
);

COMMENT ON TABLE public.payment_gateway_intents IS
  'Server-managed payment-gateway intent for one package order or booking. No secrets, card data, checkout URLs or client secrets are stored.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_gateway_intents_provider_intent
  ON public.payment_gateway_intents (provider, provider_intent_id)
  WHERE provider_intent_id IS NOT NULL;
-- At most one live checkout per parent + payment kind; expire/cancel the old
-- intent before creating a replacement (e.g. after an amount change).
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_gateway_intents_active_package_order
  ON public.payment_gateway_intents (package_order_id, payment_kind)
  WHERE package_order_id IS NOT NULL
    AND status IN ('created', 'pending', 'authorized');
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_gateway_intents_active_booking
  ON public.payment_gateway_intents (booking_id, payment_kind)
  WHERE booking_id IS NOT NULL
    AND status IN ('created', 'pending', 'authorized');
CREATE INDEX IF NOT EXISTS idx_payment_gateway_intents_package_order
  ON public.payment_gateway_intents (package_order_id, created_at DESC)
  WHERE package_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_gateway_intents_booking
  ON public.payment_gateway_intents (booking_id, created_at DESC)
  WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_gateway_intents_provider_status
  ON public.payment_gateway_intents (provider, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payment_gateway_intents_active_expiry
  ON public.payment_gateway_intents (expires_at)
  WHERE status IN ('created', 'pending', 'authorized') AND expires_at IS NOT NULL;

-- A linked ledger row must belong to the same parent as the intent.
CREATE OR REPLACE FUNCTION public.validate_payment_gateway_intent_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.payment_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.payments p
    WHERE p.id = NEW.payment_id
      AND (
        (NEW.package_order_id IS NOT NULL AND p.package_order_id = NEW.package_order_id)
        OR (NEW.booking_id IS NOT NULL AND p.booking_id = NEW.booking_id)
      )
  ) THEN
    RAISE EXCEPTION 'payment ledger row does not belong to the intent parent';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS validate_payment_gateway_intent_payment ON public.payment_gateway_intents;
CREATE TRIGGER validate_payment_gateway_intent_payment
BEFORE INSERT OR UPDATE ON public.payment_gateway_intents
FOR EACH ROW EXECUTE FUNCTION public.validate_payment_gateway_intent_payment();

DROP TRIGGER IF EXISTS trg_payment_gateway_intents_updated_at ON public.payment_gateway_intents;
CREATE TRIGGER trg_payment_gateway_intents_updated_at
BEFORE UPDATE ON public.payment_gateway_intents
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.payment_gateway_intents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_gateway_intents FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_gateway_intents TO authenticated;
GRANT ALL ON public.payment_gateway_intents TO service_role;

-- Owner/manager status read only; every write is server-side (007 pattern).
DROP POLICY IF EXISTS "Payment gateway intents read owner or manager" ON public.payment_gateway_intents;
CREATE POLICY "Payment gateway intents read owner or manager" ON public.payment_gateway_intents
  FOR SELECT USING (
    public.is_manager_or_above()
    OR (auth.uid() IS NOT NULL AND auth.uid() = user_id)
    OR (auth.uid() IS NOT NULL AND package_order_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.package_orders po
      WHERE po.id = package_order_id AND po.user_id = auth.uid()
    ))
    OR (auth.uid() IS NOT NULL AND booking_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.bookings b
      WHERE b.id = booking_id AND b.user_id = auth.uid()
    ))
  );

CREATE TABLE IF NOT EXISTS public.payment_gateway_events (
  id text PRIMARY KEY DEFAULT ('pge-' || replace(gen_random_uuid()::text, '-', '')),
  provider text NOT NULL CHECK (provider ~ '^[a-z0-9][a-z0-9_-]{1,39}$'),
  provider_event_id text NOT NULL CHECK (length(provider_event_id) BETWEEN 1 AND 255),
  event_type text NOT NULL CHECK (length(event_type) BETWEEN 1 AND 120),
  intent_id text NULL REFERENCES public.payment_gateway_intents(id) ON DELETE RESTRICT,
  provider_intent_id text NULL
    CHECK (provider_intent_id IS NULL OR length(provider_intent_id) BETWEEN 1 AND 255),
  signature_verified boolean NOT NULL DEFAULT false,
  processing_status text NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'processing', 'processed', 'ignored', 'failed')),
  payload_hash text NULL CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  sanitized_payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(sanitized_payload) = 'object'
           AND octet_length(sanitized_payload::text) <= 8192),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  processing_error text NULL
    CHECK (processing_error IS NULL OR length(processing_error) <= 500),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Webhook replay protection, as with webhook_events (007).
  CONSTRAINT payment_gateway_events_provider_event_unique
    UNIQUE (provider, provider_event_id),
  CONSTRAINT payment_gateway_events_processed_at_check
    CHECK (processed_at IS NULL OR processed_at >= received_at)
);

COMMENT ON TABLE public.payment_gateway_events IS
  'Deduplicated payment-gateway webhook events. Only a payload hash and a server-sanitized payload are stored; never raw bodies or secrets.';

CREATE INDEX IF NOT EXISTS idx_payment_gateway_events_intent
  ON public.payment_gateway_events (intent_id, received_at DESC)
  WHERE intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_gateway_events_unmatched
  ON public.payment_gateway_events (provider, provider_intent_id)
  WHERE intent_id IS NULL AND provider_intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payment_gateway_events_processing
  ON public.payment_gateway_events (processing_status, received_at)
  WHERE processing_status IN ('received', 'failed');

DROP TRIGGER IF EXISTS trg_payment_gateway_events_updated_at ON public.payment_gateway_events;
CREATE TRIGGER trg_payment_gateway_events_updated_at
BEFORE UPDATE ON public.payment_gateway_events
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.payment_gateway_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.payment_gateway_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.payment_gateway_events TO authenticated;
GRANT ALL ON public.payment_gateway_events TO service_role;

-- Super-admin forensic read only (as with email logs, 005); writes server-only.
DROP POLICY IF EXISTS "Payment gateway events super admin read" ON public.payment_gateway_events;
CREATE POLICY "Payment gateway events super admin read" ON public.payment_gateway_events
  FOR SELECT USING (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- 5. Notification outbox
--
-- Server enqueues, a server worker claims and sends. dedupe_key makes
-- enqueue idempotent (e.g. 'booking_confirmed:<booking_id>'); scheduled_at
-- is the earliest send time, next_attempt_at drives retry backoff, and
-- locked_at/locked_by + claim_notification_outbox() prevent double-sends
-- across workers. recipient/payload may contain PII, so reads are
-- super-admin only (as with email logs, 005) and writes are server-only.
-- payload is template variables only: no secrets, tokens or receipt paths.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id text PRIMARY KEY DEFAULT ('nob-' || replace(gen_random_uuid()::text, '-', '')),
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp', 'push', 'in_app')),
  recipient text NOT NULL CHECK (length(recipient) BETWEEN 1 AND 320),
  recipient_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  template_key text NOT NULL CHECK (template_key ~ '^[a-z0-9][a-z0-9_.-]{0,119}$'),
  locale text NOT NULL DEFAULT 'ar' CHECK (length(locale) BETWEEN 2 AND 10),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(payload) = 'object'
           AND octet_length(payload::text) <= 16384),
  package_order_id text NULL REFERENCES public.package_orders(id) ON DELETE SET NULL,
  booking_id text NULL REFERENCES public.bookings(id) ON DELETE SET NULL,
  dedupe_key text NULL CHECK (dedupe_key IS NULL OR length(dedupe_key) BETWEEN 1 AND 255),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled', 'dead_letter')),
  priority integer NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
  scheduled_at timestamptz NOT NULL DEFAULT now(),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts integer NOT NULL DEFAULT 5 CHECK (max_attempts BETWEEN 1 AND 20),
  locked_at timestamptz NULL,
  locked_by text NULL CHECK (locked_by IS NULL OR length(locked_by) <= 120),
  provider text NULL CHECK (provider IS NULL OR length(provider) <= 40),
  provider_message_id text NULL
    CHECK (provider_message_id IS NULL OR length(provider_message_id) <= 255),
  last_error text NULL CHECK (last_error IS NULL OR length(last_error) <= 1000),
  sent_at timestamptz NULL,
  created_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_outbox_one_parent_check
    CHECK (package_order_id IS NULL OR booking_id IS NULL),
  CONSTRAINT notification_outbox_sent_at_check
    CHECK (sent_at IS NULL OR sent_at >= created_at)
);

COMMENT ON TABLE public.notification_outbox IS
  'Scheduled outbound notifications claimed by a server worker. Enqueue is idempotent via dedupe_key; payload holds template variables only, never secrets.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_outbox_dedupe_key
  ON public.notification_outbox (dedupe_key)
  WHERE dedupe_key IS NOT NULL;
-- Worker claim scan: due rows first, highest priority first.
CREATE INDEX IF NOT EXISTS idx_notification_outbox_claim
  ON public.notification_outbox (next_attempt_at, priority DESC, scheduled_at)
  WHERE status IN ('pending', 'failed');
CREATE INDEX IF NOT EXISTS idx_notification_outbox_stale_processing
  ON public.notification_outbox (locked_at)
  WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS idx_notification_outbox_package_order
  ON public.notification_outbox (package_order_id, created_at DESC)
  WHERE package_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_outbox_booking
  ON public.notification_outbox (booking_id, created_at DESC)
  WHERE booking_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_notification_outbox_status_created
  ON public.notification_outbox (status, created_at DESC);

DROP TRIGGER IF EXISTS trg_notification_outbox_updated_at ON public.notification_outbox;
CREATE TRIGGER trg_notification_outbox_updated_at
BEFORE UPDATE ON public.notification_outbox
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notification_outbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.notification_outbox TO authenticated;
GRANT ALL ON public.notification_outbox TO service_role;

DROP POLICY IF EXISTS "Notification outbox super admin read" ON public.notification_outbox;
CREATE POLICY "Notification outbox super admin read" ON public.notification_outbox
  FOR SELECT USING (public.is_super_admin());

-- Atomic claim for the sending worker: due pending/failed rows, plus
-- processing rows whose lock went stale (>15 minutes, worker presumed dead),
-- are locked with SKIP LOCKED so concurrent workers never send the same row.
-- The worker then marks each row sent, or failed with a backed-off
-- next_attempt_at, or dead_letter once attempt_count reaches max_attempts.
CREATE OR REPLACE FUNCTION public.claim_notification_outbox(
  p_limit integer DEFAULT 20,
  p_worker_id text DEFAULT 'worker'
)
RETURNS SETOF public.notification_outbox
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit integer := LEAST(100, GREATEST(1, COALESCE(p_limit, 20)));
  v_worker text := left(COALESCE(NULLIF(trim(p_worker_id), ''), 'worker'), 120);
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT o.id
    FROM public.notification_outbox o
    WHERE o.attempt_count < o.max_attempts
      AND o.scheduled_at <= now()
      AND (
        (o.status IN ('pending', 'failed') AND o.next_attempt_at <= now())
        OR (o.status = 'processing'
            AND o.locked_at IS NOT NULL
            AND o.locked_at < now() - interval '15 minutes')
      )
    ORDER BY o.priority DESC, o.next_attempt_at, o.scheduled_at
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.notification_outbox o
  SET status = 'processing',
      locked_at = now(),
      locked_by = v_worker,
      attempt_count = o.attempt_count + 1
  FROM claimed
  WHERE o.id = claimed.id
  RETURNING o.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_notification_outbox(integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_notification_outbox(integer, text)
  TO service_role;

-- ----------------------------------------------------------------------------
-- 6. Reporting indexes
--
-- Cover the common admin reports (revenue/status by period and city, event
-- calendar, collected payments, audit trail) without scanning whole tables.
-- INCLUDE keeps the summed/displayed columns in the index. Each index adds
-- write cost, so this set stays deliberately small. Plain CREATE INDEX
-- inside the migration transaction briefly locks writes on existing tables;
-- on a large production table, create these CONCURRENTLY outside the
-- migration transaction instead.
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_package_orders_report_created
  ON public.package_orders (created_at DESC, city, status)
  INCLUDE (total_amount, paid_amount, remaining_amount, payment_status, order_kind);
CREATE INDEX IF NOT EXISTS idx_package_orders_report_event
  ON public.package_orders (event_date, city, status)
  INCLUDE (total_amount, guest_count)
  WHERE event_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bookings_report_created
  ON public.bookings (created_at DESC, city, status)
  INCLUDE (total_amount, paid_amount, remaining_amount, payment_status);
CREATE INDEX IF NOT EXISTS idx_bookings_report_event
  ON public.bookings (event_date, city, status)
  INCLUDE (total_amount, guest_count)
  WHERE event_date IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_report_paid_at
  ON public.payments (paid_at DESC, status, payment_kind)
  INCLUDE (amount, method)
  WHERE paid_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_payments_report_created
  ON public.payments (created_at DESC, status, payment_kind)
  INCLUDE (amount, method, booking_id, package_order_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_created
  ON public.audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_created
  ON public.audit_logs (actor_uid, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_notifications_type_status_created
  ON public.email_notifications (notification_type, status, created_at DESC);

-- ============================================================================
-- END OF MIGRATION 008
-- ============================================================================

ALTER TABLE public.package_orders
  ADD COLUMN IF NOT EXISTS duration_hours integer,
  ADD COLUMN IF NOT EXISTS quote_breakdown jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS quote_valid_until timestamptz;

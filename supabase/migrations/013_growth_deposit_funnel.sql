-- ERTAH — Migration 013: growth (social links, seasonal offer),
-- deposit snapshot + remaining-balance reminder, conversion funnel events.
-- No default deposit percentage/amount and no seasonal offer are invented:
-- deposit stays as configured by admin, offer defaults to disabled.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS instagram text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS seasonal_offer jsonb NOT NULL DEFAULT '{"enabled":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS deposit_reminder_days integer NOT NULL DEFAULT 3;

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_instagram_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_instagram_check CHECK (length(instagram) <= 200);
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_deposit_reminder_days_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_deposit_reminder_days_check
  CHECK (deposit_reminder_days BETWEEN 0 AND 60);

-- Deposit configuration snapshot frozen on each order/booking at creation.
ALTER TABLE public.package_orders
  ADD COLUMN IF NOT EXISTS deposit_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS remaining_reminder_sent_at timestamptz NULL;
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS deposit_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS remaining_reminder_sent_at timestamptz NULL;

-- Privacy-preserving conversion funnel: event name + internal path only.
CREATE TABLE IF NOT EXISTS public.conversion_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event text NOT NULL CHECK (event IN ('package_view','order_start','order_complete')),
  path text NOT NULL CHECK (
    length(path) BETWEEN 1 AND 512
    AND path LIKE '/%'
    AND path NOT LIKE '//%'
    AND position('?' IN path) = 0
    AND position('#' IN path) = 0
    AND position('\' IN path) = 0
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.conversion_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.conversion_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.conversion_events TO service_role;
CREATE INDEX IF NOT EXISTS idx_conversion_events_created_at
  ON public.conversion_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_conversion_events_event_created_at
  ON public.conversion_events (event, created_at DESC);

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
        'logo_url', s.logo_url,
        'whatsapp', s.whatsapp,
        'snapchat', s.snapchat,
        'tiktok', s.tiktok,
        'instagram', s.instagram,
        'seasonal_offer', s.seasonal_offer,
        'deposit_reminder_days', s.deposit_reminder_days,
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

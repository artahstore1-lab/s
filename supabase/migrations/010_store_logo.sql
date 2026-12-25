-- ERTAH — Migration 010: store logo upload
-- Adds logo_url to store_settings and exposes it through the public
-- allowlisted settings reader. Upload itself reuses /api/upload-media
-- (manager+, ertah-media public bucket); empty string = text logo fallback.
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS logo_url text NOT NULL DEFAULT '';

ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_logo_url_check;
ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_logo_url_check
  CHECK (length(logo_url) <= 500);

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

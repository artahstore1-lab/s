-- ============================================================================
-- ERTAH (ارتاح) — Migration 002: Resend Email Settings, Domain Verification,
-- Delivery Logs, Webhooks & Granular Notification Toggles
-- ============================================================================

-- 1. Extend email_settings (Operational config only; RESEND_API_KEY & RESEND_WEBHOOK_SECRET live strictly in Edge Function Secrets / env)
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS service_name text NOT NULL DEFAULT 'Resend';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS from_name text NOT NULL DEFAULT 'متجر ارتاح ERTAH';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS reply_to text NOT NULL DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS sending_domain text NOT NULL DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS domain_status text NOT NULL DEFAULT 'needs_setup';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS dkim_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS spf_status text NOT NULL DEFAULT 'unknown';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS dns_records jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS connection_status text NOT NULL DEFAULT 'needs_setup';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS webhooks_enabled boolean NOT NULL DEFAULT false;
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_sent_at timestamptz NULL;
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_sent_message_id text DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_sent_subject text DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_sent_recipient text DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_delivery_status text DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_error text DEFAULT '';
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS last_tested_at timestamptz NULL;
ALTER TABLE public.email_settings ADD COLUMN IF NOT EXISTS notification_preferences jsonb NOT NULL DEFAULT '{"newOrder":true,"newBooking":true,"newBankTransfer":true,"bookingConfirmed":true,"bookingCancelled":true,"emailFailed":true}'::jsonb;

-- 2. Extend email_notifications for full lifecycle statuses, retry counts, webhooks & idempotency
ALTER TABLE public.email_notifications ADD COLUMN IF NOT EXISTS notification_type text NOT NULL DEFAULT 'new_order';
ALTER TABLE public.email_notifications ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0;
ALTER TABLE public.email_notifications ADD COLUMN IF NOT EXISTS delivered_at timestamptz NULL;
ALTER TABLE public.email_notifications ADD COLUMN IF NOT EXISTS webhook_event text DEFAULT '';

ALTER TABLE public.email_notifications DROP CONSTRAINT IF EXISTS email_notifications_status_check;
ALTER TABLE public.email_notifications
  ADD CONSTRAINT email_notifications_status_check
  CHECK (status IN ('sending', 'accepted', 'delivered', 'failed', 'pending_retry', 'disabled', 'sent'));

-- Prevent duplicate active new-order email notifications for the same order
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_notifications_new_order_active
  ON public.email_notifications (order_id, notification_type)
  WHERE notification_type = 'new_order'
    AND order_id <> ''
    AND status IN ('sending', 'accepted', 'delivered', 'sent');

CREATE INDEX IF NOT EXISTS idx_email_notifications_msg_id
  ON public.email_notifications (provider_message_id)
  WHERE provider_message_id <> '';

CREATE INDEX IF NOT EXISTS idx_email_notifications_status_retry
  ON public.email_notifications (status, created_at DESC);

REVOKE ALL ON public.email_settings FROM anon, authenticated;

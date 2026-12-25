-- ERTAH — Migration 009: Data API grants
-- Production project had no table grants for anon/authenticated, so PostgREST
-- returned 401 despite RLS policies. Grant DML (RLS still governs rows),
-- then re-apply every revoke from migrations 001-008.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;

REVOKE ALL ON public.email_settings, public.financial_action_idempotency,
  public.notification_outbox, public.order_drafts, public.order_rate_limits,
  public.package_order_tokens, public.payment_gateway_events,
  public.payment_gateway_intents, public.security_rate_limits,
  public.staff_assignments, public.webhook_events FROM anon, authenticated;
REVOKE DELETE ON public.package_orders, public.customers, public.bookings,
  public.orders, public.payments, public.bank_transfers, public.audit_logs
  FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.admin_roles, public.bank_transfers,
  public.orders, public.package_orders, public.payments FROM anon, authenticated;

-- Public-read policies call these helpers, so anon needs EXECUTE too.
GRANT EXECUTE ON FUNCTION public.current_admin_role(),
  public.is_manager_or_above(), public.is_super_admin(), public.is_admin()
  TO anon, authenticated;

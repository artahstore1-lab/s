# ERTAH security deployment checklist

Apply these together; do not deploy only one layer:

1. Apply Supabase migrations `005_admin_role_permissions.sql` and
   `006_security_hardening.sql`.
2. Deploy the matching frontend/API and all Supabase Edge Functions.
3. Set `APP_URL` to the canonical HTTPS site origin in the API environment
   and in Supabase Edge Function secrets. Set `ALLOWED_ORIGINS` only for
   additional trusted HTTPS origins, comma-separated.
4. In Supabase Auth, require email confirmation, set the minimum password
   length to at least 12, enable leaked-password protection when available,
   and require MFA for admin accounts.
5. Keep `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, SMTP credentials, and
   `RESEND_WEBHOOK_SECRET` only in server/Edge secrets. Never expose them as
   `VITE_*` variables.
6. Make the GitHub repository private if it does not need to be public; it
   contains database schema, authorization logic, and operational details.
7. Run `bun install --frozen-lockfile` and `bun run check` before deployment.

The browser uses the Supabase anon key by design. Authorization must remain
enforced by RLS, Storage policies, RPC checks, and server-side role checks.

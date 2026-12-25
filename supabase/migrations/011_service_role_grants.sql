-- The production project granted table privileges to anon/authenticated
-- (migration 009) but not to service_role. The Worker API and Edge
-- Functions use the service role key for all privileged reads/writes
-- (admin role resolution, orders, payments, email logs), and every such
-- query failed with 42501 permission denied despite bypassrls.
-- service_role is server-only and bypasses RLS by design, so it needs
-- full DML on public tables and sequences, including future objects.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select, update on all sequences in schema public to service_role;
alter default privileges in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public
  grant usage, select, update on sequences to service_role;

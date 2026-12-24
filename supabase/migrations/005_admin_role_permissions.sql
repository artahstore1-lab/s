-- ============================================================================
-- ERTAH — Migration 005: Admin role separation
--
-- Roles:
--   staff       operational read access to orders/bookings/calendar
--   manager     staff + catalog, customers, payments and store operations
--   super_admin manager + email settings/logs and admin-role management
--   root email  treated as super_admin (bootstrap owner)
--
-- This migration only tightens authorization. It does not delete or rewrite
-- business data. Apply it together with the matching API/frontend release;
-- older clients that relied on direct admin_roles upserts will be rejected.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_admin_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT CASE
    WHEN EXISTS (
      SELECT 1
      FROM auth.users u
      WHERE u.id = auth.uid()
        AND lower(COALESCE(u.email, '')) = 'artah.store1@gmail.com'
        AND u.email_confirmed_at IS NOT NULL
    ) THEN 'super_admin'
    ELSE (
      SELECT ar.role
      FROM public.admin_roles ar
      JOIN auth.users u ON u.id = ar.uid
      WHERE ar.uid = auth.uid()
        AND ar.active = true
        AND u.email_confirmed_at IS NOT NULL
      LIMIT 1
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.is_manager_or_above()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.current_admin_role() IN ('manager', 'super_admin');
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT public.current_admin_role() = 'super_admin';
$$;

REVOKE ALL ON FUNCTION public.current_admin_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_manager_or_above() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_admin_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_manager_or_above() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- Admin roles: a user may read their own role; managers may read the list;
-- only super_admin/root may create, update or delete role assignments.
DROP POLICY IF EXISTS "Admin roles read self or admin" ON public.admin_roles;
CREATE POLICY "Admin roles read self or manager" ON public.admin_roles
  FOR SELECT USING (auth.uid() = uid OR public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin roles manage" ON public.admin_roles;
CREATE POLICY "Admin roles manage super admin" ON public.admin_roles
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- Email delivery logs/settings are super_admin-only at the table layer.
-- The server normally uses the service role, which bypasses RLS.
DROP POLICY IF EXISTS "Admin only email notifications" ON public.email_notifications;
CREATE POLICY "Super admin only email notifications" ON public.email_notifications
  FOR ALL USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());

-- Audit history: managers may read it; any active admin may append their own
-- operational actions. No update/delete policy is created.
DROP POLICY IF EXISTS "Audit logs admin read" ON public.audit_logs;
CREATE POLICY "Audit logs manager read" ON public.audit_logs
  FOR SELECT USING (public.is_manager_or_above());

-- Catalog and storefront management requires manager or above. Public reads
-- remain governed by the existing SELECT policies.
DROP POLICY IF EXISTS "Admin manage packages" ON public.packages;
CREATE POLICY "Manager manage packages" ON public.packages
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage services" ON public.services;
CREATE POLICY "Manager manage services" ON public.services
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage package_services" ON public.package_services;
CREATE POLICY "Manager manage package_services" ON public.package_services
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage faqs" ON public.faqs;
CREATE POLICY "Manager manage faqs" ON public.faqs
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage reviews" ON public.reviews;
CREATE POLICY "Manager manage reviews" ON public.reviews
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage banners" ON public.banners;
CREATE POLICY "Manager manage banners" ON public.banners
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage availability" ON public.availability;
CREATE POLICY "Manager manage availability" ON public.availability
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage staff" ON public.staff;
CREATE POLICY "Manager manage staff" ON public.staff
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

-- Store and bank settings: managers may operate the store; staff may not
-- read or change bank details directly.
DROP POLICY IF EXISTS "Admin read store_settings" ON public.store_settings;
CREATE POLICY "Manager read store_settings" ON public.store_settings
  FOR SELECT USING (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage store_settings" ON public.store_settings;
CREATE POLICY "Manager manage store_settings" ON public.store_settings
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin only store_bank_settings" ON public.store_bank_settings;
CREATE POLICY "Manager only store_bank_settings" ON public.store_bank_settings
  FOR ALL USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

-- Operational writes require manager or above. Staff retain the existing
-- admin read policies for orders/bookings, but cannot mutate financial or
-- customer records directly through PostgREST.
DROP POLICY IF EXISTS "Package orders admin insert" ON public.package_orders;
CREATE POLICY "Package orders manager insert" ON public.package_orders
  FOR INSERT WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Package orders admin update" ON public.package_orders;
CREATE POLICY "Package orders manager update" ON public.package_orders
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Customers admin insert" ON public.customers;
CREATE POLICY "Customers manager insert" ON public.customers
  FOR INSERT WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Customers admin update" ON public.customers;
CREATE POLICY "Customers manager update" ON public.customers
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Bookings update admin" ON public.bookings;
CREATE POLICY "Bookings update manager" ON public.bookings
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Orders update admin" ON public.orders;
CREATE POLICY "Orders update manager" ON public.orders
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Payments update admin" ON public.payments;
CREATE POLICY "Payments update manager" ON public.payments
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Transfers update admin" ON public.bank_transfers;
CREATE POLICY "Transfers update manager" ON public.bank_transfers
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

DROP POLICY IF EXISTS "Admin manage users" ON public.users;
CREATE POLICY "Manager manage users" ON public.users
  FOR UPDATE USING (public.is_manager_or_above()) WITH CHECK (public.is_manager_or_above());

-- Profiles: owners keep self-service; only managers may update another
-- person's profile.
DROP POLICY IF EXISTS "Profiles update own or admin" ON public.profiles;
CREATE POLICY "Profiles update own or manager" ON public.profiles
  FOR UPDATE
  USING (auth.uid() = uid OR public.is_manager_or_above())
  WITH CHECK (auth.uid() = uid OR public.is_manager_or_above());

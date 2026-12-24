import React, { useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  Bell,
  CalendarDays,
  ClipboardList,
  CreditCard,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Package,
  Settings,
  Shield,
  Sparkles,
  Store,
  Users,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';

export const AdminLayout: React.FC = () => {
  const { supabaseReady, user, authReady, isAdmin, isManagerOrAbove, isSuperAdmin, unreadCount, loginWithGoogle, loginWithEmail, logout } = useApp();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [loginErr, setLoginErr] = useState<string | null>(null);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#FCFBFD] flex items-center justify-center text-sm text-[#5A4E6E]">
        جارٍ التحقق من الصلاحيات...
      </div>
    );
  }

  if (!user || !isAdmin) {
    return (
      <div className="min-h-screen bg-[#FCFBFD] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E9DFF5] p-8 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center mx-auto">
            <Shield className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-2xl font-bold text-[#1E162B]">لوحة تحكم إدارة ارتاح</h1>
            <p className="text-sm text-[#5A4E6E] leading-relaxed">
              هذه المنطقة محمية ومخصصة لمدير المتجر والموظفين المصرح لهم فقط.
            </p>
            {!supabaseReady && (
              <p className="text-xs text-amber-800 bg-[#FAF6EC] border border-[#C49A45]/40 rounded-xl p-3">
                بانتظار ربط مفاتيح Supabase (<span dir="ltr">VITE_SUPABASE_URL</span> و <span dir="ltr">VITE_SUPABASE_ANON_KEY</span>) وتطبيق ملف التهجير SQL.
              </p>
            )}
            {user && !isAdmin && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3">
                الحساب الحالي ({user.email}) لا يملك صلاحية الإدارة.
              </p>
            )}
          </div>
          <div className="flex flex-col gap-3">
            {!user ? (
              <>
                <button
                  type="button"
                  onClick={() => void loginWithGoogle().catch((e) => setLoginErr(e instanceof Error ? e.message : 'تعذر تسجيل الدخول'))}
                  className="w-full py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
                >
                  تسجيل دخول المدير عبر Google
                </button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setLoginErr(null);
                    void loginWithEmail(adminEmail, adminPass).catch((err) =>
                      setLoginErr(err instanceof Error ? err.message : 'بيانات الدخول غير صحيحة')
                    );
                  }}
                  className="space-y-2 pt-2 border-t border-[#F4EFF9] text-right"
                >
                  <input
                    type="email"
                    required
                    dir="ltr"
                    placeholder="البريد الإداري"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
                  />
                  <input
                    type="password"
                    required
                    placeholder="كلمة المرور"
                    value={adminPass}
                    onChange={(e) => setAdminPass(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs"
                  />
                  {loginErr && <p className="text-xs text-red-700">{loginErr}</p>}
                  <button
                    type="submit"
                    className="w-full py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-xs font-semibold hover:bg-[#F4EFF9]"
                  >
                    دخول بالبريد الإلكتروني
                  </button>
                </form>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void logout()}
                className="w-full py-3 rounded-xl bg-[#1E162B] text-white text-sm font-semibold"
              >
                تسجيل الخروج والتبديل لحساب الإدارة
              </button>
            )}
            <Link
              to="/"
              className="w-full py-2.5 rounded-xl border border-[#D4C2EB] text-sm font-medium text-[#5A4E6E]"
            >
              العودة إلى المتجر
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const allNavItems = [
    { to: '/admin', label: 'لوحة القيادة', icon: LayoutDashboard, end: true, access: 'staff' },
    { to: '/admin/orders', label: 'الطلبات الجديدة والمراجعة', icon: ClipboardList, access: 'staff' },
    { to: '/admin/bookings', label: 'إدارة الحجوزات', icon: CalendarDays, access: 'staff' },
    { to: '/admin/packages', label: 'إدارة الباقات والأسعار', icon: Package, access: 'manager' },
    { to: '/admin/services', label: 'إدارة الخدمات المنفردة', icon: Sparkles, access: 'manager' },
    { to: '/admin/settings?tab=banners', label: 'إدارة البنرات', icon: ImageIcon, access: 'manager' },
    { to: '/admin/payments', label: 'إدارة المدفوعات', icon: CreditCard, access: 'manager' },
    { to: '/admin/customers', label: 'بيانات العملاء', icon: Users, access: 'manager' },
    { to: '/admin/calendar', label: 'التقويم والتوفر', icon: CalendarDays, access: 'staff' },
    { to: '/admin/email-settings', label: 'إعدادات البريد – Resend', icon: Mail, access: 'super_admin' },
    { to: '/admin/settings', label: 'الإعدادات والمحتوى', icon: Settings, access: 'manager' },
  ];
  const navItems = allNavItems.filter(
    (item) =>
      item.access === 'staff' ||
      (item.access === 'manager' && isManagerOrAbove) ||
      (item.access === 'super_admin' && isSuperAdmin)
  );

  const managerOnlyPaths = [
    '/admin/packages',
    '/admin/services',
    '/admin/payments',
    '/admin/customers',
    '/admin/settings',
  ];
  const routeForbidden =
    (location.pathname.startsWith('/admin/email-settings') && !isSuperAdmin) ||
    (managerOnlyPaths.some((path) => location.pathname.startsWith(path)) &&
      !isManagerOrAbove);

  if (routeForbidden) {
    return (
      <div className="min-h-screen bg-[#FCFBFD] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-3xl border border-[#E9DFF5] p-8 text-center space-y-4">
          <Shield className="w-10 h-10 text-[#6D4C9E] mx-auto" />
          <h1 className="text-xl font-bold text-[#1E162B]">صلاحية غير كافية</h1>
          <p className="text-sm text-[#5A4E6E]">
            هذه الصفحة متاحة لدور إداري أعلى من دور حسابك الحالي.
          </p>
          <Link
            to="/admin"
            className="inline-block px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
          >
            العودة إلى لوحة القيادة
          </Link>
        </div>
      </div>
    );
  }

  const isNavItemActive = (to: string, defaultActive: boolean) => {
    if (to === '/admin/settings?tab=banners') {
      return location.pathname === '/admin/settings' && location.search.includes('tab=banners');
    }
    if (to === '/admin/settings') {
      return location.pathname === '/admin/settings' && !location.search.includes('tab=banners');
    }
    return defaultActive;
  };

  const linkClass = (to: string) => ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium transition-colors ${
      isNavItemActive(to, isActive)
        ? 'bg-[#6D4C9E] text-white'
        : 'text-[#4A3E5C] hover:bg-[#F4EFF9] hover:text-[#1E162B]'
    }`;

  return (
    <div className="min-h-screen bg-[#FCFBFD] flex flex-col lg:flex-row">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-white border-l border-[#E9DFF5] p-4 justify-between shrink-0 no-print">
        <div className="space-y-6">
          <div className="px-2 pt-2 flex items-center justify-between">
            <Link to="/admin" className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl bg-[#6D4C9E] text-white flex items-center justify-center">
                <Shield className="w-4 h-4" />
              </span>
              <div>
                <span className="block text-base font-bold text-[#1E162B]">إدارة ارتاح</span>
                <span className="block text-[11px] text-[#A67F31]">ERTAH Admin</span>
              </div>
            </Link>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end} className={linkClass(item.to)}>
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="space-y-2 pt-4 border-t border-[#F4EFF9]">
          <Link
            to="/"
            className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl text-sm font-medium text-[#5B3A8C] hover:bg-[#F4EFF9]"
          >
            <Store className="w-4 h-4" />
            <span>عرض المتجر</span>
          </Link>
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2.5 px-4 py-2.5 rounded-xl text-sm font-medium text-red-700 hover:bg-red-50"
          >
            <LogOut className="w-4 h-4" />
            <span>تسجيل الخروج</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-[#E9DFF5] px-4 sm:px-6 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="lg:hidden p-2 rounded-xl hover:bg-[#F4EFF9]"
              aria-label="قائمة الإدارة"
            >
              {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <span className="text-sm font-semibold text-[#1E162B]">لوحة التحكم الإدارية</span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              to="/admin"
              className="relative p-2 rounded-xl hover:bg-[#F4EFF9] text-[#5A4E6E]"
              aria-label="تنبيهات الإدارة"
            >
              <Bell className="w-5 h-5" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -left-0.5 min-w-4 h-4 px-1 rounded-full bg-[#C49A45] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </Link>
            <span className="text-xs text-[#5A4E6E] hidden sm:inline" dir="ltr">
              {user.email}
            </span>
          </div>
        </header>

        {sidebarOpen && (
          <div className="lg:hidden bg-white border-b border-[#E9DFF5] p-3 space-y-1 no-print">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={() => setSidebarOpen(false)}
                className={linkClass(item.to)}
              >
                <item.icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </NavLink>
            ))}
            <Link
              to="/"
              onClick={() => setSidebarOpen(false)}
              className="flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-medium text-[#5B3A8C]"
            >
              <Store className="w-4 h-4" />
              <span>العودة للمتجر</span>
            </Link>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

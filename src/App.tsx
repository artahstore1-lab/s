import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { AppProvider } from './context/AppContext';
import { AboutPage } from './pages/AboutPage';
import { AccountPage, BookingDetailsPage, MyBookingsPage } from './pages/AccountPages';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/AuthPages';
import { EventsHospitalityPage } from './pages/EventsHospitalityPage';
import { HomePage } from './pages/HomePage';
import { LANDING_PAGES, LandingPage } from './pages/LandingPages';
import { ContactPage, FaqPage, PolicyPage } from './pages/InfoPages';
import { PackageDetailsPage } from './pages/PackageDetailsPage';
import { OrderPage } from './pages/OrderPage';
import { PackagesPage } from './pages/PackagesPage';
import { BookingSuccessPage, PaymentSelectPage, TransferUploadPage } from './pages/PaymentPages';
import { ServiceDetailsPage } from './pages/ServiceDetailsPage';
import { ServicesPage } from './pages/ServicesPage';
const AdminLayout = lazy(() =>
  import('./pages/admin/AdminLayout').then((m) => ({ default: m.AdminLayout }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/admin/AdminDashboardPage').then((m) => ({
    default: m.AdminDashboardPage,
  }))
);
const AdminNewOrdersPage = lazy(() =>
  import('./pages/admin/AdminNewOrdersPage').then((m) => ({
    default: m.AdminNewOrdersPage,
  }))
);
const AdminBookingsPage = lazy(() =>
  import('./pages/admin/AdminBookingsPage').then((m) => ({
    default: m.AdminBookingsPage,
  }))
);
const AdminPackagesPage = lazy(() =>
  import('./pages/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminPackagesPage,
  }))
);
const AdminServicesPage = lazy(() =>
  import('./pages/admin/AdminCatalogPages').then((m) => ({
    default: m.AdminServicesPage,
  }))
);
const AdminPaymentsPage = lazy(() =>
  import('./pages/admin/AdminPaymentsPage').then((m) => ({
    default: m.AdminPaymentsPage,
  }))
);
const AdminCustomersPage = lazy(() =>
  import('./pages/admin/AdminCustomersPage').then((m) => ({
    default: m.AdminCustomersPage,
  }))
);
const AdminCalendarPage = lazy(() =>
  import('./pages/admin/AdminCalendarPage').then((m) => ({
    default: m.AdminCalendarPage,
  }))
);
const AdminEmailSettingsPage = lazy(() =>
  import('./pages/admin/AdminEmailSettingsPage').then((m) => ({
    default: m.AdminEmailSettingsPage,
  }))
);
const AdminSettingsPage = lazy(() =>
  import('./pages/admin/AdminSettingsPage').then((m) => ({
    default: m.AdminSettingsPage,
  }))
);
const RouteSeoAndScroll: React.FC = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);

    const titles: Record<string, string> = {
      '/': 'ارتاح | ERTAH — خدمات منع التصوير وحماية الخصوصية وتنظيم المناسبات في مكة وجدة',
      '/about': 'من نحن | ارتاح لتنظيم المناسبات وخدمات خصوصية الأعراس',
      '/packages': 'باقات ارتاح | الباقة الأساسية والذهبية والملكية VIP في مكة وجدة',
      '/services': 'خدماتنا | مفتشات حفلات وجرابات منع التصوير وتنظيم المناسبات',
      '/events-hospitality': 'تنظيم المناسبات والوصيفات | ارتاح مكة المكرمة وجدة',
      '/order': 'طلب باقة أو خدمة | ارتاح ERTAH',
      '/cart': 'سلة الطلبات | ارتاح ERTAH',
      '/checkout': 'إتمام الحجز الإلكتروني | ارتاح ERTAH',
      '/checkout/payment': 'طرق الدفع المعتمدة | ارتاح ERTAH',
      '/login': 'تسجيل الدخول | ارتاح ERTAH',
      '/register': 'إنشاء حساب عميل | ارتاح ERTAH',
      '/forgot-password': 'استعادة كلمة المرور | ارتاح ERTAH',
      '/account': 'حساب العميل | ارتاح ERTAH',
      '/account/bookings': 'حجوزاتي | ارتاح ERTAH',
      '/contact': 'تواصل معنا | ارتاح ERTAH',
      '/faq': 'الأسئلة الشائعة | ارتاح ERTAH',
      '/privacy-policy': 'سياسة الخصوصية | ارتاح ERTAH',
      '/terms': 'الشروط والأحكام | ارتاح ERTAH',
      '/cancellation-policy': 'سياسة الإلغاء والاسترداد | ارتاح ERTAH',
    };

    const landing = LANDING_PAGES.find((p) => p.path === pathname);
    if (landing) {
      document.title = landing.title;
    } else if (pathname.startsWith('/admin')) {
      document.title = 'لوحة تحكم الإدارة | ارتاح ERTAH';
    } else if (titles[pathname]) {
      document.title = titles[pathname];
    } else {
      document.title = 'ارتاح | ERTAH — خدمات الخصوصية وتنظيم المناسبات';
    }
    const description = landing?.description ||
      'خدمات منع التصوير وحماية الخصوصية وتنظيم المناسبات والضيافة في مكة المكرمة وجدة، بباقات تتكون من خدمات مخفضة.';
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    meta.content = description;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = `${window.location.origin}${pathname}`;
  }, [pathname]);

  return null;
};

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <BrowserRouter>
          <RouteSeoAndScroll />
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center text-sm text-[#5A4E6E]">
                جارٍ التحميل...
              </div>
            }
          >
          <Routes>
            {/* Admin Routes (Protected & Independent Layout) */}
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminDashboardPage />} />
              <Route path="orders" element={<AdminNewOrdersPage />} />
              <Route path="bookings" element={<AdminBookingsPage />} />
              <Route path="packages" element={<AdminPackagesPage />} />
              <Route path="services" element={<AdminServicesPage />} />
              <Route path="payments" element={<AdminPaymentsPage />} />
              <Route path="customers" element={<AdminCustomersPage />} />
              <Route path="calendar" element={<AdminCalendarPage />} />
              <Route path="email-settings" element={<AdminEmailSettingsPage />} />
              <Route path="settings" element={<AdminSettingsPage />} />
            </Route>

            {/* Storefront & Customer Routes */}
            <Route
              path="*"
              element={
                <Layout>
                  <Routes>
                    <Route path="/" element={<HomePage />} />
                    <Route path="/about" element={<AboutPage />} />
                    <Route path="/packages" element={<PackagesPage />} />
                    <Route path="/packages/:id" element={<PackageDetailsPage />} />
                    <Route path="/services" element={<ServicesPage />} />
                    <Route path="/services/:id" element={<ServiceDetailsPage />} />
                    <Route path="/events-hospitality" element={<EventsHospitalityPage />} />
                    {LANDING_PAGES.map((page) => (
                      <Route key={page.slug} path={page.path} element={<LandingPage page={page} />} />
                    ))}
                    <Route path="/order" element={<OrderPage />} />
                    <Route path="/cart" element={<Navigate to="/order" replace />} />
                    <Route path="/checkout" element={<Navigate to="/order" replace />} />
                    <Route path="/checkout/payment" element={<PaymentSelectPage />} />
                    <Route path="/checkout/transfer/:bookingId" element={<TransferUploadPage />} />
                    <Route path="/checkout/success/:bookingId" element={<BookingSuccessPage />} />
                    <Route path="/login" element={<LoginPage />} />
                    <Route path="/register" element={<RegisterPage />} />
                    <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                    <Route path="/account" element={<AccountPage />} />
                    <Route path="/account/bookings" element={<MyBookingsPage />} />
                    <Route path="/account/bookings/:id" element={<BookingDetailsPage />} />
                    <Route path="/contact" element={<ContactPage />} />
                    <Route path="/faq" element={<FaqPage />} />
                    <Route path="/privacy-policy" element={<PolicyPage type="privacy" />} />
                    <Route path="/terms" element={<PolicyPage type="terms" />} />
                    <Route
                      path="/cancellation-policy"
                      element={<PolicyPage type="cancellation" />}
                    />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Layout>
              }
            />
          </Routes>
          </Suspense>
        </BrowserRouter>
      </AppProvider>
    </ErrorBoundary>
  );
}

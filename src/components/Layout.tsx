import React, { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import {
  Bell,
  CalendarCheck,
  ChevronDown,
  Headphones,
  Home,
  LayoutGrid,
  MapPin,
  MessageCircle,
  ShoppingBag,
  ShoppingCart,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { AssistantWidget } from './AssistantWidget';
import { buildInstagramLink, buildSnapchatLink, buildTiktokLink, buildWhatsappLink } from '../lib/storeApi';
import { safeImageUrl } from '../lib/safeUrl';
import { CITY_LABELS, type CityCode } from '../types/ertah';

export const ErtahLogo: React.FC<{ stacked?: boolean; logoUrl?: string }> = ({
  stacked = true,
  logoUrl,
}) => {
  const uploadedLogo = safeImageUrl(logoUrl);
  if (uploadedLogo) {
    return (
      <img
        src={uploadedLogo}
        alt="شعار ارتاح ERTAH"
        className={
          stacked
            ? 'h-12 sm:h-14 w-auto max-w-[180px] object-contain shrink-0 select-none'
            : 'h-11 w-auto max-w-[170px] object-contain shrink-0 select-none'
        }
      />
    );
  }
  return (
  <span className="inline-flex flex-col items-center justify-center leading-none whitespace-nowrap shrink-0 select-none">
    {stacked ? (
      <>
        <span className="inline-flex items-center gap-1 relative">
          <svg
            viewBox="0 0 28 24"
            className="w-5 h-4 text-[#6D4C9E] -mb-0.5"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M14 2.5C15.8 5.2 15.8 8.3 14 11C12.2 8.3 12.2 5.2 14 2.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M7 5.5C10 6.5 12 8.8 13.5 11.5C10.3 11.5 7.8 9.2 7 5.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M21 5.5C18 6.5 16 8.8 14.5 11.5C17.7 11.5 20.2 9.2 21 5.5Z"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <circle cx="14" cy="11.5" r="1.4" fill="#C49A45" />
          </svg>
        </span>
        <span className="text-[22px] sm:text-2xl font-extrabold text-[#4C2C7A] tracking-tight leading-none">
          ارتاح
        </span>
        <span className="text-[9px] sm:text-[10px] font-semibold text-[#6D4C9E] tracking-[0.26em] mt-0.5">
          ERTAH
        </span>
      </>
    ) : (
      <span className="inline-flex items-baseline gap-2">
        <span className="text-xl font-extrabold text-[#4C2C7A]">ارتاح</span>
        <span className="text-xs font-semibold text-[#A67F31] tracking-[0.22em]">ERTAH</span>
      </span>
    )}
  </span>
  );
};

export const Layout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    supabaseReady,
    authReady,
    user,
    isAdmin,
    cart,
    settings,
    unreadCount,
    toastMessage,
    selectedCity,
    setSelectedCity,
    showToast,
  } = useApp();
  const { pathname } = useLocation();

  // Analytics pageview: path only, never for admin/account areas.
  const lastPageviewRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      pathname.startsWith('/admin') ||
      pathname.startsWith('/account') ||
      lastPageviewRef.current === pathname
    ) {
      return;
    }
    lastPageviewRef.current = pathname;
    const payload = JSON.stringify({ path: pathname });
    try {
      const sent =
        typeof navigator !== 'undefined' &&
        typeof navigator.sendBeacon === 'function' &&
        navigator.sendBeacon(
          '/api/analytics/pageview',
          new Blob([payload], { type: 'application/json' })
        );
      if (!sent) {
        void fetch('/api/analytics/pageview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          keepalive: true,
        }).catch(() => undefined);
      }
    } catch {
      // Analytics must never break the storefront.
    }
  }, [pathname]);

  const whatsappHref = settings.whatsapp
    ? buildWhatsappLink(settings.whatsapp, 'السلام عليكم، أرغب بالاستفسار عن خدمات ارتاح للخصوصية والمناسبات.')
    : '';
  const snapHref = settings.snapchat ? buildSnapchatLink(settings.snapchat) : '';
  const tiktokHref = settings.tiktok ? buildTiktokLink(settings.tiktok) : '';
  const instagramHref = settings.instagram ? buildInstagramLink(settings.instagram) : '';
  const offer = settings.seasonalOffer;
  const nowMs = Date.now();
  const offerActive = Boolean(
    offer?.enabled && offer.title &&
    (!offer.startsAt || new Date(offer.startsAt).getTime() <= nowMs) &&
    (!offer.endsAt || new Date(offer.endsAt).getTime() >= nowMs)
  );

  const cartItemCount = cart.reduce((acc, i) => acc + i.quantity, 0);

  const handleCityChange = (nextCity: CityCode) => {
    setSelectedCity(nextCity);
    showToast(`تم اختيار مدينة الخدمة: ${CITY_LABELS[nextCity]}`);
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `text-sm font-semibold whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
      isActive
        ? 'text-[#5B3A8C] border-[#5B3A8C]'
        : 'text-[#4A3866] border-transparent hover:text-[#1E162B] hover:border-[#D4C2EB]'
    }`;

  const mobileTabs = [
    { to: '/', label: 'الرئيسية', icon: Home, matchExact: true },
    { to: '/services', label: 'الخدمات', icon: LayoutGrid, matchExact: false },
    { to: '/cart', label: 'السلة', icon: ShoppingCart, matchExact: true, badge: cartItemCount },
    {
      to: user ? '/account/bookings' : '/login',
      label: 'حجوزاتي',
      icon: CalendarCheck,
      matchExact: false,
    },
    { to: '/contact', label: 'تواصل معنا', icon: Headphones, matchExact: true },
  ];

  const isTabActive = (tabPath: string, matchExact: boolean) => {
    if (matchExact) return pathname === tabPath;
    if (tabPath === '/services') {
      return (
        pathname.startsWith('/services') ||
        pathname.startsWith('/packages') ||
        pathname.startsWith('/events-hospitality')
      );
    }
    return pathname.startsWith('/account/bookings') || pathname === '/login';
  };

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#F4EEFA] via-[#FAF8FE] to-[#F6F1FC] text-[#2B1D42]">
      {/* Sticky Single-Row Centered-Brand Header */}
      <header className="sticky top-0 z-40 bg-gradient-to-b from-[#EFE6FA]/95 to-[#F7F2FC]/95 backdrop-blur-md border-b border-[#E4D5F5] no-print">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-4">
          {/* Right Side (RTL Start): Cart + Account + Desktop Primary Links */}
          <div className="flex items-center justify-start gap-2 sm:gap-3 min-w-0">
            <Link
              to="/order"
              aria-label="سلة الطلبات"
              className="relative w-10 h-10 rounded-full bg-white/95 border border-[#E4D5F5] shadow-[0_2px_10px_rgba(91,58,140,0.08)] flex items-center justify-center text-[#5B3A8C] hover:bg-white shrink-0"
            >
              <ShoppingBag className="w-[18px] h-[18px] stroke-[1.9]" />
              {cartItemCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#E53935] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shadow-sm">
                  {cartItemCount}
                </span>
              )}
            </Link>

            <Link
              to={user ? '/account' : '/login'}
              aria-label="حساب العميل"
              className="relative w-10 h-10 rounded-full bg-white/95 border border-[#E4D5F5] shadow-[0_2px_10px_rgba(91,58,140,0.08)] flex items-center justify-center text-[#5B3A8C] hover:bg-white shrink-0"
            >
              {user && unreadCount > 0 ? (
                <Bell className="w-[18px] h-[18px] text-[#6D4C9E] stroke-[1.9]" />
              ) : (
                <UserIcon className="w-[18px] h-[18px] stroke-[1.9]" />
              )}
              {user && unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#C49A45] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount}
                </span>
              )}
            </Link>

            <nav
              className="hidden lg:flex items-center gap-4 xl:gap-5 mr-2"
              aria-label="التنقل الرئيسي"
            >
              <NavLink to="/" className={navLinkClass} end>
                الرئيسية
              </NavLink>
              <NavLink to="/packages" className={navLinkClass}>
                الباقات
              </NavLink>
              <NavLink to="/services" className={navLinkClass}>
                الخدمات
              </NavLink>
              <NavLink to="/events-hospitality" className={navLinkClass}>
                تنظيم المناسبات
              </NavLink>
            </nav>
          </div>

          {/* Center: Brand Logo (ارتاح + ERTAH underneath) */}
          <Link to="/" className="justify-self-center px-1">
            <ErtahLogo stacked logoUrl={settings.logoUrl} />
          </Link>

          {/* Left Side (RTL End): City Selector + Desktop Contact / Book CTA */}
          <div className="flex items-center justify-end gap-2 sm:gap-2.5 min-w-0">
            <div className="relative inline-flex items-center">
              <MapPin
                className="w-3.5 h-3.5 text-[#6D4C9E] absolute right-2.5 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="اختيار المدينة"
                value={selectedCity}
                onChange={(e) => handleCityChange(e.target.value as CityCode)}
                className="appearance-none bg-white/95 border border-[#DECFF2] rounded-full pr-7 pl-6 py-1.5 min-h-[38px] text-xs sm:text-[13px] font-bold text-[#3B2660] shadow-[0_2px_10px_rgba(91,58,140,0.08)] hover:border-[#6D4C9E] focus:outline-none cursor-pointer whitespace-nowrap"
              >
                <option value="makkah">{CITY_LABELS.makkah}</option>
                <option value="jeddah">{CITY_LABELS.jeddah}</option>
              </select>
              <ChevronDown
                className="w-3.5 h-3.5 text-[#6D4C9E] absolute left-2 pointer-events-none"
                aria-hidden="true"
              />
            </div>

            {isAdmin ? (
              <Link
                to="/admin"
                className="hidden lg:inline-flex items-center justify-center px-4 py-2 rounded-full bg-[#2B1D42] text-white text-xs font-semibold hover:bg-[#3F2B60] whitespace-nowrap shrink-0"
              >
                لوحة الإدارة
              </Link>
            ) : (
              <Link
                to="/order"
                className="hidden lg:inline-flex items-center justify-center px-4 py-2 rounded-full bg-[#6D4C9E] text-white text-xs font-semibold hover:bg-[#5B3A8C] shadow-sm whitespace-nowrap shrink-0"
              >
                احجز مناسبتك
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">{offerActive && offer && (
        <div className="bg-gradient-to-l from-[#4C2C7A] to-[#6D4C9E] text-white text-center px-4 py-2.5 text-sm font-bold no-print">
          <Link to={offer.targetLink || '/packages'} className="hover:underline">
            {offer.title}
            {offer.discountPercent > 0 ? ` — خصم ${offer.discountPercent}٪` : ''}
            {offer.subtitle ? ` · ${offer.subtitle}` : ''}
          </Link>
        </div>
      )}
      {children}</main>

      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-24 lg:bottom-6 right-4 sm:right-6 z-50 max-w-sm bg-[#2B1D42] text-white px-4 py-3 rounded-2xl shadow-lg border border-[#D4AF63]/45 text-sm font-medium no-print"
        >
          {toastMessage}
        </div>
      )}

      {/* Floating Green WhatsApp Button (only when a number is configured) */}
      {whatsappHref && (<a
        href={whatsappHref}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="تواصل عبر واتساب"
        className="fixed bottom-[88px] left-4 lg:bottom-6 lg:left-6 z-40 w-12 h-12 sm:w-13 sm:h-13 rounded-full bg-[#25D366] text-white shadow-[0_6px_20px_rgba(37,211,102,0.4)] hover:bg-[#1FB857] hover:scale-105 flex items-center justify-center no-print"
      >
        <MessageCircle className="w-6 h-6 stroke-[2]" />
      </a>)}

      {/* Local smart assistant (answers from live store data, no external keys) */}
      <AssistantWidget />

      {/* Mobile Fixed Frosted Bottom Navigation Bar (5 Tabs) */}
      <nav
        aria-label="شريط التنقل السفلي"
        className="lg:hidden fixed bottom-2.5 inset-x-3 z-40 bg-white/95 backdrop-blur-md border border-[#E5D7F4] rounded-[26px] shadow-[0_8px_28px_rgba(91,58,140,0.16)] px-2 py-1.5 pb-safe no-print"
      >
        <div className="grid grid-cols-5 items-center">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = isTabActive(tab.to, tab.matchExact);
            return (
              <Link
                key={tab.label}
                to={tab.to}
                className={`relative flex flex-col items-center justify-center py-1 rounded-2xl text-center ${
                  active ? 'text-[#5B3A8C]' : 'text-[#5A4875]'
                }`}
              >
                <span className="relative inline-flex items-center justify-center">
                  <Icon className={`w-5 h-5 ${active ? 'stroke-[2.2]' : 'stroke-[1.7]'}`} />
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span className="absolute -top-1.5 -left-2.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#E53935] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                      {tab.badge}
                    </span>
                  )}
                </span>
                <span className={`text-[11px] mt-0.5 leading-tight ${active ? 'font-bold' : 'font-medium'}`}>
                  {tab.label}
                </span>
                {active && (
                  <span className="mt-0.5 w-6 h-0.5 rounded-full bg-[#5B3A8C]" aria-hidden="true" />
                )}
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Non-sticky Supabase Setup Notice (when unconfigured) */}
      {authReady && !supabaseReady && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-6 no-print">
          <div className="rounded-2xl bg-[#FAF6EC] border border-[#C49A45]/40 px-4 py-2.5 text-center text-xs text-[#3A2E4D]">
            وضع المعاينة المحلي: بانتظار ربط مفاتيح Supabase (
            <span dir="ltr">VITE_SUPABASE_URL</span> و <span dir="ltr">VITE_SUPABASE_ANON_KEY</span>
            ) وتطبيق ملف <span dir="ltr">supabase/migrations/001_ertah_schema.sql</span> لتفعيل
            الحفظ السحابي للحجوزات والحسابات.
          </div>
        </div>
      )}

      {/* Store Footer */}
      <footer className="bg-white/90 border-t border-[#E6D9F5] mt-12 pb-24 lg:pb-0 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 md:grid-cols-4 gap-8">
          <div className="space-y-3">
            <ErtahLogo stacked={false} logoUrl={settings.logoUrl} />
            <p className="text-sm text-[#5A4E6E] leading-relaxed">
              خدمات حماية الخصوصية ومنع التصوير وتنظيم المناسبات والأعراس والضيافة.
            </p>
            <p className="text-xs font-semibold text-[#6D4C9E]">
              خدماتنا متوفرة حصرياً في مكة المكرمة وجدة
            </p>
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#1E162B] mb-3">روابط سريعة</h3>
            <ul className="space-y-2 text-sm text-[#5A4E6E]">
              <li>
                <Link to="/packages" className="hover:text-[#6D4C9E]">
                  باقات ارتاح
                </Link>
              </li>
              <li>
                <Link to="/services" className="hover:text-[#6D4C9E]">
                  الخدمات المنفردة
                </Link>
              </li>
              <li>
                <Link to="/events-hospitality" className="hover:text-[#6D4C9E]">
                  تنظيم المناسبات والوصيفات
                </Link>
              </li>
              <li>
                <Link to="/faq" className="hover:text-[#6D4C9E]">
                  الأسئلة الشائعة
                </Link>
              </li>
              <li>
                <Link to="/about" className="hover:text-[#6D4C9E]">
                  من نحن
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#1E162B] mb-3">السياسات والدعم</h3>
            <ul className="space-y-2 text-sm text-[#5A4E6E]">
              <li>
                <Link to="/privacy-policy" className="hover:text-[#6D4C9E]">
                  سياسة الخصوصية
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-[#6D4C9E]">
                  الشروط والأحكام
                </Link>
              </li>
              <li>
                <Link to="/cancellation-policy" className="hover:text-[#6D4C9E]">
                  سياسة الإلغاء والاسترداد
                </Link>
              </li>
              <li>
                <Link to="/contact" className="hover:text-[#6D4C9E]">
                  تواصل معنا
                </Link>
              </li>
              <li>
                <Link to="/admin" className="hover:text-[#6D4C9E]">
                  دخول الإدارة
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#1E162B] mb-3">تواصل معنا</h3>
            <div className="space-y-2.5 text-sm text-[#5A4E6E]">
              {whatsappHref && (<div>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#6D4C9E] font-medium inline-flex items-center gap-2"
                >
                  <span>واتساب:</span>
                  <span dir="ltr" className="tabular-nums">
                    {settings.whatsapp}
                  </span>
                </a>
              </div>)}
              {snapHref && (<div>
                <a
                  href={snapHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#6D4C9E] inline-flex items-center gap-2"
                >
                  <span>سناب شات:</span>
                  <span dir="ltr">{settings.snapchat}</span>
                </a>
              </div>)}
              {tiktokHref && (<div>
                <a
                  href={tiktokHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[#6D4C9E] inline-flex items-center gap-2"
                >
                  <span>تيك توك:</span>
                  <span dir="ltr">@{settings.tiktok}</span>
                </a>
              </div>)}
              {instagramHref && (<div>
                <a href={instagramHref} target="_blank" rel="noopener noreferrer" className="hover:text-[#6D4C9E] inline-flex items-center gap-2">
                  <span>إنستغرام:</span>
                  <span dir="ltr">@{settings.instagram?.replace(/^@/, '')}</span>
                </a>
              </div>)}
            </div>
          </div>
        </div>
        <div className="border-t border-[#F4EFF9] py-4 px-4 text-center text-xs text-[#6E6282]">
          جميع الحقوق محفوظة © {new Date().getFullYear()} {settings.storeNameAr} ({settings.storeNameEn}) · مكة المكرمة وجدة
        </div>
      </footer>
    </div>
  );
};

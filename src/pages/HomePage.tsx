import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  CalendarCheck,
  CameraOff,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gem,
  Headphones,
  HeartHandshake,
  MapPin,
  QrCode,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  UserCheck,
  Users,
} from 'lucide-react';
import { PackageCard } from '../components/CatalogCards';
import { TestimonialsSection } from '../components/TestimonialsSection';
import { useApp } from '../context/AppContext';
import { DEFAULT_HERO_BANNERS, DEFAULT_PROMO_BANNER } from '../data/seedCatalog';
import { formatPrice } from '../lib/storeApi';
import { safeImageUrl, safeInternalPath } from '../lib/safeUrl';
import { type ServiceItem } from '../types/ertah';

const GoldSectionHeading: React.FC<{ title: string }> = ({ title }) => (
  <div className="flex items-center justify-center gap-3 sm:gap-5 px-2">
    <span
      className="h-[1.5px] flex-1 max-w-[110px] sm:max-w-[180px] bg-gradient-to-l from-[#C49A45] to-transparent"
      aria-hidden="true"
    />
    <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF63]" aria-hidden="true" />
    <h2 className="text-2xl sm:text-3xl font-extrabold text-[#4C2C7A] text-center whitespace-nowrap">
      {title}
    </h2>
    <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF63]" aria-hidden="true" />
    <span
      className="h-[1.5px] flex-1 max-w-[110px] sm:max-w-[180px] bg-gradient-to-r from-[#C49A45] to-transparent"
      aria-hidden="true"
    />
  </div>
);

function pickServiceTileIcon(svc: ServiceItem) {
  if (svc.slug.includes('door-inspector')) return ShieldCheck;
  if (svc.slug.includes('privacy-pouch')) return CameraOff;
  if (svc.slug.includes('phone-collection')) return Smartphone;
  if (svc.slug.includes('inspection-device')) return ScanLine;
  if (svc.slug.includes('authorized-sticker')) return Tag;
  if (svc.slug.includes('qr-service')) return QrCode;
  if (svc.slug.includes('event-organization')) return Sparkles;
  if (svc.slug.includes('bridal-usher')) return Users;
  if (svc.slug.includes('zaffa')) return HeartHandshake;
  return UserCheck;
}

export const HomePage: React.FC = () => {
  const { packages, services, faqs, settings } = useApp();
  const navigate = useNavigate();

  const [openFaqId, setOpenFaqId] = useState<string | null>(null);
  const [slideIndex, setSlideIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const touchStartX = useRef<number | null>(null);

  const activeBanners = useMemo(() => {
    const source =
      settings.heroBanners && settings.heroBanners.length > 0
        ? settings.heroBanners
        : DEFAULT_HERO_BANNERS;
    const filtered = source.filter((b) => b.isActive !== false);
    const list = filtered.length > 0 ? filtered : DEFAULT_HERO_BANNERS;
    return [...list].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
  }, [settings.heroBanners]);

  const promoBanner = useMemo(() => {
    return settings.promoBanner && settings.promoBanner.title
      ? settings.promoBanner
      : DEFAULT_PROMO_BANNER;
  }, [settings.promoBanner]);

  const currentSlideIdx = slideIndex % activeBanners.length;
  const activeBanner = activeBanners[currentSlideIdx] || DEFAULT_HERO_BANNERS[0];

  useEffect(() => {
    if (isPaused || activeBanners.length <= 1) return;
    const timer = window.setInterval(() => {
      setSlideIndex((prev) => (prev + 1) % activeBanners.length);
    }, 6000);
    return () => window.clearInterval(timer);
  }, [isPaused, activeBanners.length]);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || activeBanners.length <= 1) {
      setIsPaused(false);
      return;
    }
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    if (Math.abs(delta) > 40) {
      if (delta > 0) {
        setSlideIndex((prev) => (prev + 1) % activeBanners.length);
      } else {
        setSlideIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length);
      }
    }
    touchStartX.current = null;
    setIsPaused(false);
  };

  const orderedPackages = useMemo(
    () =>
      packages
        .filter((p) => p.isVisible !== false)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [packages]
  );

  const orderedServices = useMemo(
    () => [...services].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [services]
  );

  const activeFaqs = faqs.filter((f) => f.isActive);

  return (
    <div className="space-y-10 sm:space-y-14 pb-28 lg:pb-14">
      {/* 1. Hero Banner Carousel + Features Strip */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 pt-3 sm:pt-5">
        <div
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onClick={() => navigate(safeInternalPath(activeBanner.targetLink, '/services'))}
          role="region"
          aria-label="بنر العروض والخدمات الرئيسية"
          className="relative rounded-[26px] sm:rounded-[32px] overflow-hidden border border-[#E5D7F4] shadow-[0_12px_36px_rgba(91,58,140,0.12)] cursor-pointer select-none min-h-[290px] sm:min-h-[390px] lg:min-h-[440px] flex items-center"
        >
          {/* Slide Image */}
          <img loading="lazy" decoding="async"
            src={
              safeImageUrl(activeBanner.imageUrl) ||
              safeImageUrl(settings.heroImageUrl) ||
              '/src/assets/images/hero_bride_privacy_1796013259790.jpg'
            }
            alt={activeBanner.title}
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover object-left sm:object-center transition-opacity duration-500"
          />

          {/* Soft Lavender & Cream Right-Weighted Gradient Scrim for Crisp RTL Typography */}
          <div
            className="absolute inset-0 bg-gradient-to-l from-[#F7F1FC]/96 via-[#F2E9FB]/82 sm:via-[#F2E9FB]/68 to-transparent"
            aria-hidden="true"
          />

          {/* Subtle Decorative Gold Arc */}
          <svg
            viewBox="0 0 800 120"
            preserveAspectRatio="none"
            className="absolute bottom-0 inset-x-0 w-full h-10 sm:h-14 pointer-events-none opacity-60"
            aria-hidden="true"
          >
            <path
              d="M0 95 Q 250 30 560 72 T 800 40"
              stroke="#D4AF63"
              strokeWidth="2"
              fill="none"
            />
          </svg>

          {/* Hero Copy & Dual CTAs */}
          <div className="relative z-10 w-full px-5 sm:px-10 lg:px-14 py-8 sm:py-12">
            <div className="max-w-xl space-y-3.5 sm:space-y-5">
              <h1 className="text-[24px] sm:text-4xl lg:text-[44px] font-extrabold text-[#3B2063] leading-[1.24] drop-shadow-[0_1px_1px_rgba(255,255,255,0.7)]">
                {activeBanner.title}
              </h1>

              <p className="text-xs sm:text-base lg:text-lg font-medium text-[#4E3A6B] leading-relaxed max-w-md">
                {activeBanner.subtitle}
              </p>

              <div
                className="flex flex-wrap items-center gap-2.5 sm:gap-3 pt-1"
                onClick={(e) => e.stopPropagation()}
              >
                <Link
                  to={activeBanner.primaryBtnLink || '/services'}
                  className="px-4 sm:px-6 py-2.5 sm:py-3 rounded-full bg-gradient-to-l from-[#5B3A8C] to-[#7451A8] text-white text-xs sm:text-sm font-bold shadow-[0_6px_18px_rgba(91,58,140,0.3)] hover:brightness-105 inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <span>{activeBanner.primaryBtnLabel || 'استعرض خدماتنا'}</span>
                  <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </Link>

                <Link
                  to={activeBanner.secondaryBtnLink || '/checkout'}
                  className="px-4 sm:px-6 py-2.5 sm:py-3 rounded-full bg-gradient-to-l from-[#DFC07A] via-[#EDD59C] to-[#F7E8BE] border border-[#C49A45]/45 text-[#2B1D42] text-xs sm:text-sm font-bold shadow-[0_6px_16px_rgba(196,154,69,0.25)] hover:brightness-95 inline-flex items-center gap-2 whitespace-nowrap"
                >
                  <Calendar className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#5B3A8C]" />
                  <span>{activeBanner.secondaryBtnLabel || 'احجز مناسبتك'}</span>
                </Link>
              </div>
            </div>
          </div>

          {/* Prev / Next Carousel Buttons (Desktop & Tablet) */}
          {activeBanners.length > 1 && (
            <>
              <button
                type="button"
                aria-label="الشريحة السابقة"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIndex((prev) => (prev - 1 + activeBanners.length) % activeBanners.length);
                }}
                className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/80 backdrop-blur-sm border border-[#E4D5F5] text-[#5B3A8C] items-center justify-center hover:bg-white shadow-sm"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="الشريحة التالية"
                onClick={(e) => {
                  e.stopPropagation();
                  setSlideIndex((prev) => (prev + 1) % activeBanners.length);
                }}
                className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 rounded-full bg-white/80 backdrop-blur-sm border border-[#E4D5F5] text-[#5B3A8C] items-center justify-center hover:bg-white shadow-sm"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            </>
          )}

          {/* 3 Indicator Dots */}
          {activeBanners.length > 1 && (
            <div
              className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5"
              onClick={(e) => e.stopPropagation()}
            >
              {activeBanners.map((b, idx) => (
                <button
                  key={b.id}
                  type="button"
                  aria-label={`بنر ${idx + 1}`}
                  onClick={() => setSlideIndex(idx)}
                  className={`h-2 rounded-full transition-all ${
                    idx === currentSlideIdx
                      ? 'w-6 bg-[#5B3A8C]'
                      : 'w-2 bg-[#5B3A8C]/35 hover:bg-[#5B3A8C]/60'
                  }`}
                />
              ))}
            </div>
          )}
        </div>

        {/* 2. 4-Item Features Bar directly under Hero */}
        <div className="mt-3 sm:mt-4 bg-white/90 backdrop-blur-sm rounded-2xl border border-[#E6D9F5] shadow-[0_6px_22px_rgba(91,58,140,0.06)] overflow-hidden">
          <div className="grid grid-cols-4 divide-x divide-x-reverse divide-[#EEE5F8]">
            {[
              { icon: MapPin, label: 'خدماتنا في مكة المكرمة وجدة' },
              { icon: Calendar, label: 'حجز إلكتروني' },
              { icon: ShieldCheck, label: 'خصوصية تامة' },
              { icon: Headphones, label: 'دعم متواصل' },
            ].map((feat, idx) => (
              <div
                key={idx}
                className="px-1.5 sm:px-4 py-3 sm:py-4 flex flex-col items-center justify-center text-center gap-1.5"
              >
                <feat.icon className="w-5 h-5 sm:w-6 sm:h-6 text-[#6D4C9E] stroke-[1.7]" />
                <span className="text-[10px] sm:text-xs font-bold text-[#3B2660] leading-tight">
                  {feat.label}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. باقات ارتاح */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 space-y-6">
        <GoldSectionHeading title="باقات ارتاح" />

        <div className="flex md:grid md:grid-cols-3 gap-3.5 sm:gap-6 overflow-x-auto md:overflow-visible snap-x snap-mandatory pb-2 md:pb-0 no-scrollbar">
          {orderedPackages.map((pkg) => (
            <div
              key={pkg.id}
              className="min-w-[78%] xs:min-w-[65%] sm:min-w-[46%] md:min-w-0 snap-center flex"
            >
              <div className="w-full flex flex-col">
                <PackageCard pkg={pkg} showcase />
              </div>
            </div>
          ))}
        </div>

        <div className="text-center">
          <Link
            to="/packages"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-[#6D4C9E] hover:text-[#4C2C7A]"
          >
            <span>استعرض ومقارنة كل تفاصيل الباقات</span>
            <ArrowLeft className="w-4 h-4" />
          </Link>
        </div>
      </section>

      {/* 4. خدماتنا (All 8+ Privacy & Hospitality Services) */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#4C2C7A]">خدماتنا</h2>
          <p className="text-xs sm:text-sm text-[#5A4875]">
            اختاري الخدمة المطلوبة للاطلاع على التفاصيل والحجز في مكة المكرمة وجدة
          </p>
        </div>

        <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-3 sm:gap-4">
          {orderedServices.map((svc) => {
            const Icon = pickServiceTileIcon(svc);
            const hasPrice = svc.isActive && svc.price !== null && svc.price > 0;
            return (
              <article
                key={svc.id}
                className="group bg-white/95 rounded-2xl border border-[#E6D9F5] shadow-[0_4px_16px_rgba(91,58,140,0.06)] hover:border-[#6D4C9E] hover:-translate-y-0.5 p-3.5 sm:p-4 flex flex-col justify-between text-center gap-2.5 min-h-[148px] transition-transform"
              >
                <Link
                  to={`/services/${svc.id}`}
                  className="flex flex-col items-center justify-center gap-2 flex-1"
                >
                  <span className="w-11 h-11 rounded-2xl bg-[#F5EEFD] text-[#6D4C9E] group-hover:bg-[#6D4C9E] group-hover:text-white flex items-center justify-center transition-colors">
                    <Icon className="w-5 h-5 stroke-[1.8]" />
                  </span>
                  <span className="text-xs sm:text-sm font-bold text-[#2B1D42] leading-snug">
                    {svc.name}
                  </span>
                  {hasPrice && (
                    <span className="text-xs font-extrabold text-[#5B3A8C] bg-[#F5EEFD] px-2.5 py-0.5 rounded-full tabular-nums">
                      {formatPrice(svc.price)}
                    </span>
                  )}
                </Link>

                <Link
                  to={`/order?service=${encodeURIComponent(svc.id)}`}
                  className="w-full py-1.5 px-3 rounded-full bg-[#6D4C9E] text-white text-[11px] sm:text-xs font-bold hover:bg-[#5B3A8C] whitespace-nowrap"
                >
                  اطلب الخدمة
                </Link>
              </article>
            );
          })}
        </div>
      </section>

      {/* 5. لماذا تختار ارتاح؟ */}
      <section className="max-w-7xl mx-auto px-3 sm:px-6 space-y-6">
        <GoldSectionHeading title="لماذا تختار ارتاح؟" />

        <div className="bg-white/85 backdrop-blur-sm rounded-[24px] border border-[#E6D9F5] shadow-[0_6px_24px_rgba(91,58,140,0.06)] p-4 sm:p-7">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
            {[
              {
                icon: ShieldCheck,
                title: 'أمان وخصوصية',
                desc: 'بأعلى معايير الحماية والستر',
              },
              {
                icon: Gem,
                title: 'خدمة احترافية',
                desc: 'فريق نسائي مدرب ومتخصص',
              },
              {
                icon: Clock,
                title: 'الالتزام بالمواعيد',
                desc: 'دقة تامة في التنفيذ',
              },
              {
                icon: Headphones,
                title: 'دعم متواصل',
                desc: 'قبل وأثناء وبعد الخدمة',
              },
            ].map((item, idx) => (
              <div
                key={idx}
                className="rounded-2xl bg-[#FAF7FE] border border-[#EDE3F8] p-4 flex flex-col items-center text-center gap-2"
              >
                <div className="w-11 h-11 rounded-2xl bg-white border border-[#E5D7F4] text-[#6D4C9E] flex items-center justify-center shadow-2xs">
                  <item.icon className="w-5 h-5 stroke-[1.8]" />
                </div>
                <h3 className="text-sm sm:text-base font-extrabold text-[#2B1D42]">
                  {item.title}
                </h3>
                <p className="text-xs text-[#5A4875] leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Bottom Booking Promo Banner */}
      {promoBanner.isActive !== false && (
        <section className="max-w-7xl mx-auto px-3 sm:px-6">
          <Link
            to={safeInternalPath(promoBanner.targetLink, '/checkout')}
            className="group relative block rounded-[24px] overflow-hidden shadow-[0_12px_32px_rgba(91,58,140,0.2)] border border-[#7E5BB3]/40 min-h-[150px] sm:min-h-[175px]"
          >
            <img loading="lazy" decoding="async"
              src={safeImageUrl(promoBanner.imageUrl) || '/src/assets/images/hero_ertah_wedding_1796011897173.jpg'}
              alt={promoBanner.title}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover object-left"
            />
            <div
              className="absolute inset-0 bg-gradient-to-l from-[#4F2D7F] via-[#66419C]/95 to-[#66419C]/35"
              aria-hidden="true"
            />

            <div className="relative z-10 px-5 sm:px-10 py-6 sm:py-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
              <div className="flex items-center gap-3.5 sm:gap-5 text-white">
                <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/10 border border-[#D4AF63]/50 text-[#E5C57B] flex items-center justify-center shrink-0">
                  <CalendarCheck className="w-6 h-6 sm:w-7 sm:h-7 stroke-[1.7]" />
                </span>
                <div className="space-y-1">
                  <h2 className="text-lg sm:text-2xl font-extrabold leading-snug">
                    {promoBanner.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#EFE6FA]">{promoBanner.subtitle}</p>
                </div>
              </div>

              <span className="px-5 sm:px-7 py-2.5 rounded-full bg-white/18 backdrop-blur-sm border border-white/35 text-white text-xs sm:text-sm font-bold group-hover:bg-white group-hover:text-[#4C2C7A] inline-flex items-center gap-2 whitespace-nowrap shrink-0">
                <span>{promoBanner.buttonLabel || 'احجز الآن'}</span>
                <ArrowLeft className="w-4 h-4" />
              </span>
            </div>
          </Link>
        </section>
      )}

      {/* 7. Customer & Couple Testimonials */}
      <TestimonialsSection />

      {/* 8. FAQs Accordion */}
      {activeFaqs.length > 0 && (
        <section className="max-w-4xl mx-auto px-3 sm:px-6 space-y-5">
          <div className="text-center space-y-1.5">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#4C2C7A]">الأسئلة الشائعة</h2>
            <p className="text-xs sm:text-sm text-[#5A4875]">
              إجابات واضحة حول الحجز، المدن المغطاة، وطرق الدفع
            </p>
          </div>

          <div className="space-y-3">
            {activeFaqs.map((faq) => {
              const isOpen = openFaqId === faq.id;
              return (
                <div
                  key={faq.id}
                  className="bg-white/95 rounded-2xl border border-[#E6D9F5] overflow-hidden shadow-[0_3px_12px_rgba(91,58,140,0.04)]"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaqId(isOpen ? null : faq.id)}
                    className="w-full px-5 py-4 flex items-center justify-between gap-4 text-right font-bold text-[#2B1D42] hover:bg-[#FAF7FE]"
                  >
                    <span className="text-sm sm:text-base">{faq.question}</span>
                    <ChevronDown
                      className={`w-4 h-4 shrink-0 text-[#6D4C9E] transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-[#5A4E6E] leading-relaxed border-t border-[#F4EFF9] pt-3">
                      {faq.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};

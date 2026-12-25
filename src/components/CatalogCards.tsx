import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, Clock, Crown, MapPin, MessageCircle, ShoppingBag, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink, formatPrice, getPackageBundlePricing } from '../lib/storeApi';
import { CITY_LABELS, PRICING_TYPE_LABELS, type PackageItem, type ServiceItem } from '../types/ertah';
import { ServiceVisual } from './ServiceVisual';

const FloralEmblem: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
    <path
      d="M18 5C20.2 9 20.2 13 18 17C15.8 13 15.8 9 18 5Z"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M18 31C15.8 27 15.8 23 18 19C20.2 23 20.2 27 18 31Z"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M5 18C9 15.8 13 15.8 17 18C13 20.2 9 20.2 5 18Z"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M31 18C27 20.2 23 20.2 19 18C23 15.8 27 15.8 31 18Z"
      stroke="currentColor"
      strokeWidth="1.5"
    />
    <path
      d="M9 9C12.8 10 15.2 12.4 16.2 16.2C12.4 15.2 10 12.8 9 9Z"
      stroke="currentColor"
      strokeWidth="1.4"
    />
    <path
      d="M27 9C26 12.8 23.6 15.2 19.8 16.2C20.8 12.4 23.2 10 27 9Z"
      stroke="currentColor"
      strokeWidth="1.4"
    />
    <circle cx="18" cy="18" r="2.2" fill="#C49A45" />
  </svg>
);

export const PackageCard: React.FC<{ pkg: PackageItem; showcase?: boolean }> = ({
  pkg,
  showcase = false,
}) => {
  const { addToCart, settings, packageServices, services } = useApp();
  const navigate = useNavigate();

  const includedItems = useMemo(() => {
    const linked = packageServices
      .filter((ps) => ps.packageId === pkg.id)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((ps) => {
        const svc = services.find((s) => s.id === ps.serviceId);
        if (!svc) return '';
        const qtyStr = ps.quantity > 1 ? ` × ${ps.quantity}` : '';
        const noteStr = ps.note ? ` (${ps.note})` : '';
        return `${svc.name}${qtyStr}${noteStr}`;
      })
      .filter(Boolean);

    return Array.from(new Set([...linked, ...(pkg.features || []).filter(Boolean)]));
  }, [packageServices, services, pkg.id, pkg.features]);

  const pricing = getPackageBundlePricing(pkg, packageServices, services);
  const bundlePrice = pricing.bundleTotal;
  const hasPrice = pricing.isPriced && bundlePrice !== null && bundlePrice > 0;
  const canBook = pkg.isActive && hasPrice && pricing.isDiscounted;

  const isVip = pkg.tier === 'vip';
  const isGold = pkg.tier === 'gold';

  const cardSurface = isVip
    ? 'bg-gradient-to-b from-[#F5EEFD] via-[#EADCF9] to-[#D9C2F3] text-[#2B1D42] border-[#C9AEEA] shadow-[0_8px_24px_rgba(91,58,140,0.10)]'
    : isGold
      ? 'bg-gradient-to-b from-[#FFFDF7] via-[#F9EED7] to-[#EFE0BC] text-[#2B1D42] border-[#E3C884] shadow-[0_8px_24px_rgba(196,154,69,0.14)]'
      : 'bg-gradient-to-b from-[#FAF7FE] via-[#F3EBFC] to-[#E8DAF7] text-[#2B1D42] border-[#E0D0F2] shadow-[0_8px_24px_rgba(91,58,140,0.08)]';

  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أرغب بالاستفسار عن "${pkg.name}" من ارتاح.`
  );

  const handleBookNow = () => {
    if (!canBook || bundlePrice === null) return;
    addToCart({
      key: `package_${pkg.id}`,
      itemType: 'package',
      refId: pkg.id,
      name: pkg.name,
      quantity: 1,
      unitPrice: bundlePrice,
      allowQuantity: false,
      imageUrl: pkg.imageUrl,
    });
    navigate(`/order?package=${encodeURIComponent(pkg.id)}`);
  };

  const citiesText =
    (pkg.cities && pkg.cities.length > 0 ? pkg.cities : (['makkah', 'jeddah'] as const))
      .map((c) => CITY_LABELS[c])
      .join(' و');

  if (showcase) {
    return (
      <article
        className={`relative rounded-[24px] border p-4 sm:p-5 flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5 ${cardSurface}`}
      >
        {(isVip || pkg.isMostPopular) && (
          <div className="flex flex-wrap items-center justify-center gap-1.5 mb-2">
            {isVip && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#4C2C7A] text-[#F7E8BE] text-[11px] font-extrabold">
                <Crown className="w-3 h-3 text-[#E8CF96]" />
                <span>VIP الملكية</span>
              </span>
            )}
            {pkg.isMostPopular && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#C49A45] text-white text-[11px] font-extrabold">
                <Sparkles className="w-3 h-3" />
                <span>الأكثر طلباً</span>
              </span>
            )}
          </div>
        )}

        <div className="space-y-3 text-center">
          <div className="flex justify-center pt-1">
            {isGold ? (
              <Crown className="w-7 h-7 text-[#C49A45] fill-[#D4AF63]" />
            ) : isVip ? (
              <Crown className="w-7 h-7 text-[#4C2C7A] stroke-[1.7]" />
            ) : (
              <FloralEmblem className="w-7 h-7 text-[#6D4C9E]" />
            )}
          </div>

          <div className="space-y-1">
            <h3 className="text-lg sm:text-xl font-extrabold text-[#2B1D42] leading-snug">
              {pkg.name}
            </h3>
            {pkg.subtitle && (
              <p className="text-xs sm:text-sm text-[#5A4875] leading-relaxed line-clamp-2 min-h-[2.4rem]">
                {pkg.subtitle}
              </p>
            )}
          </div>

          <Link
            to={`/packages/${pkg.id}`}
            className="block rounded-2xl overflow-hidden border border-white/80 shadow-inner bg-white/60"
          >
            <ServiceVisual
              imageUrl={pkg.imageUrl}
              alt={pkg.name}
              tier={pkg.tier}
              className="aspect-[4/3] w-full"
            />
          </Link>

          <div className="pt-1 space-y-1">
            {hasPrice ? (
              <div className="inline-flex items-baseline gap-1.5 text-base font-extrabold text-[#4C2C7A] tabular-nums">
                <span>{formatPrice(bundlePrice)}</span>
              </div>
            ) : (
              <p className="text-xs font-bold text-[#6E5C8A]">تواصل معنا لمعرفة التفاصيل</p>
            )}

            {pricing.isDiscounted && pricing.standaloneTotal !== null && (
              <p className="text-[11px] text-emerald-700 font-bold">
                بدلاً من {formatPrice(pricing.standaloneTotal)} · وفّري{' '}
                {formatPrice(pricing.savings)}
              </p>
            )}
            <p className="text-[11px] text-[#5A4875]">
              {includedItems.length > 0
                ? `${includedItems.length} خدمات مشمولة${pkg.duration ? ` · ${pkg.duration}` : ''}`
                : 'تواصل معنا لمعرفة التفاصيل'}
            </p>
          </div>
        </div>

        <div className="pt-3 space-y-2">
          <Link
            to={`/order?package=${encodeURIComponent(pkg.id)}`}
            className="w-full py-2.5 px-4 rounded-full bg-[#6D4C9E] text-white text-sm font-bold shadow-[0_4px_12px_rgba(91,58,140,0.22)] hover:bg-[#5B3A8C] inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>اطلب الباقة الآن</span>
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <Link
            to={`/packages/${pkg.id}`}
            className="w-full py-2 px-4 rounded-full bg-gradient-to-l from-[#D4AF63] via-[#DFC17D] to-[#E8CF96] text-[#2B1D42] text-xs sm:text-sm font-bold shadow-[0_4px_12px_rgba(196,154,69,0.22)] hover:brightness-95 inline-flex items-center justify-center gap-2 whitespace-nowrap"
          >
            <span>عرض تفاصيل الباقة</span>
          </Link>

          {canBook && bundlePrice !== null && (
            <button
              type="button"
              onClick={handleBookNow}
              className="w-full py-1.5 px-4 rounded-full bg-white/80 border border-[#D4C2EB] text-[#5B3A8C] text-xs font-semibold hover:bg-white whitespace-nowrap"
            >
              إضافة للسلة والدفع السريع
            </button>
          )}
        </div>
      </article>
    );
  }

  return (
    <article
      className={`rounded-[24px] border overflow-hidden flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5 ${cardSurface}`}
    >
      <div>
        <div className="relative">
          <ServiceVisual
            imageUrl={pkg.imageUrl}
            alt={pkg.name}
            tier={pkg.tier}
            className="aspect-[4/3] w-full"
          />
          {(isVip || pkg.isMostPopular) && (
            <div className="absolute top-3 right-3 flex flex-wrap gap-1.5">
              {isVip && (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#4C2C7A] text-[#F7E8BE] text-xs font-extrabold shadow-sm">
                  <Crown className="w-3.5 h-3.5 text-[#E8CF96]" />
                  <span>الباقة الملكية VIP</span>
                </span>
              )}
              {pkg.isMostPopular && (
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#C49A45] text-white text-xs font-extrabold shadow-sm">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>الأكثر طلباً</span>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="p-6 space-y-4">
          <div className="space-y-1.5">
            <div
              className={`flex flex-wrap items-center gap-1.5 text-xs font-bold ${
                isGold ? 'text-[#A67F31]' : 'text-[#5B3A8C]'
              }`}
            >
              {isGold ? (
                <Crown className="w-4 h-4 text-[#C49A45] fill-[#D4AF63]" />
              ) : isVip ? (
                <Crown className="w-4 h-4 text-[#5B3A8C]" />
              ) : (
                <FloralEmblem className="w-4 h-4 text-[#6D4C9E]" />
              )}
              <span>
                {isVip
                  ? 'الباقة الملكية · VIP'
                  : isGold
                    ? 'الفئة الذهبية'
                    : pkg.tier === 'basic'
                      ? 'الفئة الأساسية'
                      : 'باقة مخصصة'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#5A4875] font-medium">
                <MapPin className="w-3.5 h-3.5" />
                {citiesText}
              </span>
            </div>

            <h3 className="text-xl font-extrabold leading-snug text-[#2B1D42]">{pkg.name}</h3>
            {pkg.description ? (
              <p className="text-sm text-[#5A4875] leading-relaxed">{pkg.description}</p>
            ) : pkg.subtitle ? (
              <p className="text-sm text-[#5A4875]">{pkg.subtitle}</p>
            ) : null}

            {pkg.duration && (
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#4C2C7A] bg-white/60 px-2.5 py-1 rounded-lg">
                <Clock className="w-3.5 h-3.5" />
                <span>المدة: {pkg.duration}</span>
              </p>
            )}
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-xs font-bold text-[#4C2C7A]">الخدمات المشمولة:</p>
            {includedItems.length > 0 ? (
              <ul className="space-y-2">
                {includedItems.map((feat, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-sm">
                    <Check
                      className={`w-4 h-4 mt-0.5 shrink-0 ${
                        isGold ? 'text-[#A67F31]' : 'text-[#6D4C9E]'
                      }`}
                    />
                    <span className="text-[#3A2E4D]">{feat}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-[#5A4875] bg-white/55 rounded-xl px-3 py-2.5">
                تواصل معنا لمعرفة التفاصيل
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="p-6 pt-4 border-t border-white/60 space-y-4">
        <div>
          {hasPrice ? (
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-[#5A4875]">سعر الباقة</span>
              <span className="text-xl font-extrabold text-[#2B1D42] tabular-nums">
                {formatPrice(bundlePrice)}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between">
              <span className="text-xs text-[#5A4875]">السعر</span>
              <span className="text-sm font-bold text-[#4C2C7A]">تواصل معنا لمعرفة التفاصيل</span>
            </div>
          )}
          {pricing.isDiscounted && pricing.standaloneTotal !== null && (
            <p className="text-xs text-emerald-700 font-bold mt-1">
              مجموع الخدمات منفردة {formatPrice(pricing.standaloneTotal)} · توفيرك{' '}
              {formatPrice(pricing.savings)} ({pricing.savingsPercent}٪)
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            to={`/order?package=${encodeURIComponent(pkg.id)}`}
            className="w-full py-2.5 px-4 rounded-full bg-[#6D4C9E] text-white text-sm font-bold text-center inline-flex items-center justify-center gap-1.5 hover:bg-[#5B3A8C] whitespace-nowrap"
          >
            <span>اطلب الباقة الآن</span>
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <Link
            to={`/packages/${pkg.id}`}
            className="flex-1 py-2.5 px-4 rounded-full bg-gradient-to-l from-[#D4AF63] via-[#DFC17D] to-[#E8CF96] text-[#2B1D42] text-sm font-bold text-center inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <span>عرض تفاصيل الباقة</span>
          </Link>

          {canBook && bundlePrice !== null ? (
            <>
              <button
                type="button"
                onClick={() =>
                  addToCart({
                    key: `package_${pkg.id}`,
                    itemType: 'package',
                    refId: pkg.id,
                    name: pkg.name,
                    quantity: 1,
                    unitPrice: bundlePrice,
                    allowQuantity: false,
                    imageUrl: pkg.imageUrl,
                  })
                }
                className="px-4 py-2.5 rounded-full bg-white/90 border border-[#D4C2EB] text-[#5B3A8C] text-sm font-semibold hover:bg-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>للسلة</span>
              </button>
              <button
                type="button"
                onClick={handleBookNow}
                className="w-full py-2 rounded-full bg-white/80 border border-[#D4C2EB] text-[#4C2C7A] text-xs font-bold hover:bg-white whitespace-nowrap"
              >
                إتمام الحجز عبر السلة
              </button>
            </>
          ) : (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-4 py-2.5 rounded-full bg-white/90 border border-[#D4C2EB] text-[#5B3A8C] text-sm font-semibold hover:bg-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              <span>واتساب</span>
            </a>
          )}
        </div>
      </div>
    </article>
  );
};

export const ServiceCard: React.FC<{ svc: ServiceItem }> = ({ svc }) => {
  const { addToCart, settings } = useApp();
  const [qty, setQty] = useState(1);
  const canBook = svc.isActive && svc.price !== null && svc.price > 0;

  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أرغب بالاستفسار عن خدمة "${svc.name}" من ارتاح.`
  );

  return (
    <article className="bg-white rounded-2xl border border-[#E6D9F5] shadow-[0_4px_18px_rgba(91,58,140,0.06)] overflow-hidden flex flex-col justify-between transition-transform duration-200 hover:-translate-y-0.5">
      <div>
        <ServiceVisual
          imageUrl={svc.imageUrl}
          alt={svc.name}
          slug={svc.slug}
          className="aspect-[4/3] w-full"
        />
        <div className="p-5 space-y-2.5">
          <div className="text-xs text-[#6D4C9E] font-medium flex items-center gap-1.5">
            <span>{svc.category === 'privacy' ? 'خدمة خصوصية' : 'تنظيم مناسبات وضيافة'}</span>
            <span aria-hidden="true">·</span>
            <span>{svc.cities.map((c) => CITY_LABELS[c]).join(' و')}</span>
          </div>
          <h3 className="text-lg font-bold text-[#2B1D42]">{svc.name}</h3>
          <p className="text-sm text-[#5A4E6E] line-clamp-2 leading-relaxed">{svc.description}</p>
        </div>
      </div>

      <div className="p-5 pt-3 border-t border-[#F4EFF9] space-y-3">
        {canBook ? (
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#6E6282]">
              {PRICING_TYPE_LABELS[svc.pricingType]}
              {svc.unitLabel ? ` (${svc.unitLabel})` : ''}
            </span>
            <span className="text-base font-bold text-[#2B1D42] tabular-nums">
              {formatPrice(svc.price)}
            </span>
          </div>
        ) : (
          <p className="text-xs text-[#6E6282]">
            تواصل معنا لمعرفة التفاصيل — يتاح الحجز فور تفعيله من الإدارة.
          </p>
        )}

        {canBook && svc.allowQuantity && (
          <div className="flex items-center justify-between text-xs text-[#5A4E6E] bg-[#FCFBFD] border border-[#E9DFF5] rounded-xl px-3 py-1.5">
            <span>الكمية المطلوبة</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] font-bold"
              >
                -
              </button>
              <span className="w-6 text-center font-semibold tabular-nums">{qty}</span>
              <button
                type="button"
                onClick={() => setQty((q) => Math.min(svc.maxQuantity || 50, q + 1))}
                className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] font-bold"
              >
                +
              </button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <Link
            to={`/order?service=${encodeURIComponent(svc.id)}${svc.allowQuantity ? `&qty=${qty}` : ''}`}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-full bg-[#6D4C9E] text-white text-sm font-bold hover:bg-[#5B3A8C] whitespace-nowrap"
          >
            <span>اطلب الخدمة</span>
            <ArrowLeft className="w-4 h-4" />
          </Link>

          <div className="flex gap-2">
            <Link
              to={`/services/${svc.id}`}
              className="flex-1 text-center px-3.5 py-2 rounded-full border border-[#D4C2EB] text-xs sm:text-sm font-medium text-[#2B1D42] hover:bg-[#F4EFF9] whitespace-nowrap"
            >
              عرض التفاصيل
            </Link>
            {canBook && svc.price !== null ? (
              <button
                type="button"
                onClick={() =>
                  addToCart({
                    key: `service_${svc.id}`,
                    itemType: 'service',
                    refId: svc.id,
                    name: svc.name,
                    quantity: svc.allowQuantity ? qty : 1,
                    unitPrice: svc.price!,
                    allowQuantity: svc.allowQuantity,
                    maxQuantity: svc.maxQuantity,
                    imageUrl: svc.imageUrl,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4EFF9] text-[#5B3A8C] text-xs sm:text-sm font-semibold hover:bg-[#E9DFF5] whitespace-nowrap"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>للسلة</span>
              </button>
            ) : (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-full bg-[#F4EFF9] text-[#5B3A8C] text-xs sm:text-sm font-semibold hover:bg-[#E9DFF5] whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                <span>واتساب</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

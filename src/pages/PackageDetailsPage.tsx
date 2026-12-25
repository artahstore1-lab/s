import React, { useEffect, useMemo } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Crown,
  Gift,
  MapPin,
  MessageCircle,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import { ServiceVisual } from '../components/ServiceVisual';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink, formatPrice, getPackageBundlePricing } from '../lib/storeApi';
import { trackConversion } from '../lib/conversion';
import { CITY_LABELS } from '../types/ertah';

export const PackageDetailsPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { packages, packageServices, services, addToCart, settings } = useApp();
  const navigate = useNavigate();
  useEffect(() => { if (id) trackConversion('package_view', `/packages/${id}`); }, [id]);

  const pkg = packages.find((p) => p.id === id || p.slug === id);

  const resolvedLinks = useMemo(() => {
    if (!pkg) return [];
    return packageServices
      .filter((ps) => ps.packageId === pkg.id)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((ps) => {
        const svc = services.find((s) => s.id === ps.serviceId);
        return { ps, svc };
      })
      .filter((item) => Boolean(item.svc));
  }, [pkg, packageServices, services]);

  if (!pkg) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-[#1E162B]">الباقة غير موجودة</h1>
        <Link
          to="/packages"
          className="inline-block px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-medium"
        >
          العودة إلى باقات ارتاح
        </Link>
      </div>
    );
  }

  const pricing = getPackageBundlePricing(pkg, packageServices, services);
  const bundlePrice = pricing.bundleTotal;
  const hasPrice = pricing.isPriced && bundlePrice !== null && bundlePrice > 0;
  const canBook = pkg.isActive && hasPrice && pricing.isDiscounted;

  const combinedFeatures = Array.from(
    new Set([
      ...resolvedLinks.map(
        ({ ps, svc }) =>
          `${svc!.name}${ps.quantity > 1 ? ` × ${ps.quantity}` : ''}${ps.note ? ` (${ps.note})` : ''}`
      ),
      ...(pkg.features || []).filter(Boolean),
    ])
  );

  const deliverables = (pkg.deliverables || []).filter(Boolean);
  const citiesLabel =
    (pkg.cities && pkg.cities.length > 0 ? pkg.cities : (['makkah', 'jeddah'] as const))
      .map((c) => CITY_LABELS[c])
      .join(' و');

  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أرغب بالاستفسار أو حجز "${pkg.name}" من ارتاح.`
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

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8 pb-28 lg:pb-14">
      <Link
        to="/packages"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6D4C9E] hover:underline"
      >
        <ArrowRight className="w-4 h-4" />
        <span>العودة إلى الباقات</span>
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-[#E9DFF5] bg-white relative">
          <ServiceVisual
            imageUrl={pkg.imageUrl}
            alt={pkg.name}
            tier={pkg.tier}
            className="aspect-[4/3] w-full"
          />
          {(pkg.tier === 'vip' || pkg.isMostPopular) && (
            <div className="absolute top-4 right-4 flex flex-wrap gap-2">
              {pkg.tier === 'vip' && (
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

        <div className="lg:col-span-6 bg-white rounded-2xl border border-[#E9DFF5] p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#A67F31]">
              {pkg.tier === 'vip' && <Crown className="w-4 h-4" />}
              <span>
                {pkg.tier === 'vip'
                  ? 'الباقة الملكية VIP'
                  : pkg.tier === 'gold'
                    ? 'الباقة الذهبية'
                    : pkg.tier === 'basic'
                      ? 'الباقة الأساسية'
                      : 'باقة مخصصة'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#6D4C9E]">
                <MapPin className="w-3.5 h-3.5" />
                {citiesLabel}
              </span>
              {pkg.duration && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-[#5A4875]">
                    <Clock className="w-3.5 h-3.5" />
                    {pkg.duration}
                  </span>
                </>
              )}
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold text-[#1E162B]">{pkg.name}</h1>
            <p className="text-sm sm:text-base text-[#5A4E6E] leading-relaxed">
              {pkg.description || pkg.subtitle || 'تواصل معنا لمعرفة التفاصيل'}
            </p>
          </div>

          {/* Included Services */}
          <div className="space-y-3 pt-2 border-t border-[#F4EFF9]">
            <h2 className="text-sm font-bold text-[#1E162B]">الخدمات المشمولة في الباقة:</h2>
            {combinedFeatures.length > 0 ? (
              <ul className="space-y-2.5">
                {combinedFeatures.map((feat, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-sm text-[#3A2E4D]">
                    <Check className="w-4 h-4 text-[#6D4C9E] mt-0.5 shrink-0" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-xl bg-[#FAF7FE] border border-[#E9DFF5] p-3.5 text-sm text-[#5A4E6E]">
                تواصل معنا لمعرفة التفاصيل
              </div>
            )}
          </div>

          {/* Linked Services Breakdown when defined relationally */}
          {resolvedLinks.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-[#F4EFF9]">
              <h3 className="text-xs font-bold text-[#4C2C7A]">تفاصيل الخدمات المرتبطة:</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {resolvedLinks.map(({ ps, svc }) => (
                  <Link
                    key={ps.id}
                    to={`/services/${svc!.id}`}
                    className="p-3 rounded-xl border border-[#EDE3F8] bg-[#FCFBFD] hover:border-[#6D4C9E] transition-colors"
                  >
                    <p className="text-xs font-bold text-[#2B1D42]">
                      {svc!.name}
                      {ps.quantity > 1 ? ` × ${ps.quantity}` : ''}
                    </p>
                    <p className="text-[11px] text-[#6E6282] mt-0.5 line-clamp-1">
                      {ps.note || svc!.description}
                    </p>
                    {(() => {
                      const line = pricing.lines.find((item) => item.serviceId === svc!.id);
                      return line?.standaloneUnitPrice && line.bundleUnitPrice !== null ? (
                        <p className="text-[11px] mt-1 tabular-nums">
                          <span className="line-through text-[#6E6282]">
                            {formatPrice(line.standaloneUnitPrice)}
                          </span>{' '}
                          <strong className="text-emerald-700">
                            داخل الباقة {formatPrice(line.bundleUnitPrice)}
                          </strong>
                        </p>
                      ) : null;
                    })()}
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Deliverables */}
          {deliverables.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-[#F4EFF9]">
              <h2 className="text-sm font-bold text-[#1E162B] flex items-center gap-1.5">
                <Gift className="w-4 h-4 text-[#C49A45]" />
                <span>تفاصيل ما يحصل عليه العميل:</span>
              </h2>
              <ul className="space-y-2">
                {deliverables.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-sm text-[#3A2E4D]">
                    <Check className="w-4 h-4 text-[#C49A45] mt-0.5 shrink-0" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Price + CTAs */}
          <div className="pt-4 border-t border-[#E9DFF5] space-y-4">
            {hasPrice ? (
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-[#5A4E6E]">السعر المعتمد للباقة</span>
                <span className="text-2xl font-extrabold text-[#1E162B] tabular-nums">
                  {formatPrice(bundlePrice)}
                </span>
              </div>
            ) : (
              <div className="rounded-xl bg-[#FAF6EC] border border-[#C49A45]/40 p-4 text-sm text-[#5A4E6E]">
                <strong className="text-[#2B1D42]">السعر والتفاصيل:</strong> تواصل معنا لمعرفة التفاصيل أو قدِّم طلبك عبر النموذج التالي ليتم التواصل معك وتأكيد الترتيبات.
              </div>
            )}
            {pricing.isDiscounted && pricing.standaloneTotal !== null && (
              <p className="text-sm text-emerald-700 font-bold">
                مجموع الخدمات منفردة {formatPrice(pricing.standaloneTotal)} · توفيرك{' '}
                {formatPrice(pricing.savings)} ({pricing.savingsPercent}٪)
              </p>
            )}

            <div className="flex flex-wrap gap-3">
              <Link
                to={`/order?package=${encodeURIComponent(pkg.id)}`}
                className="w-full py-3.5 px-5 rounded-xl bg-[#6D4C9E] text-white font-bold text-sm text-center hover:bg-[#5B3A8C] inline-flex items-center justify-center gap-2"
              >
                <span>اطلب الباقة الآن</span>
                <ArrowLeft className="w-4 h-4" />
              </Link>

              {canBook && bundlePrice !== null && (
                <>
                  <button
                    type="button"
                    onClick={handleBookNow}
                    className="flex-1 py-3 px-5 rounded-xl bg-[#4C2C7A] text-white font-semibold text-sm hover:bg-[#3B2063]"
                  >
                    حجز سريع عبر السلة
                  </button>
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
                    className="py-3 px-5 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] font-semibold text-sm hover:bg-[#E9DFF5] inline-flex items-center gap-2"
                  >
                    <ShoppingBag className="w-4 h-4" />
                    <span>إضافة إلى السلة</span>
                  </button>
                </>
              )}

              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="py-3 px-5 rounded-xl border border-[#25D366] text-[#15803D] font-semibold text-sm hover:bg-[#F0FDF4] inline-flex items-center gap-2"
              >
                <MessageCircle className="w-4 h-4" />
                <span>تواصل عبر واتساب</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

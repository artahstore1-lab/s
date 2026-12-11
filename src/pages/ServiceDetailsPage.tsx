import React, { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Check, MapPin, MessageCircle, ShoppingBag } from 'lucide-react';
import { ServiceVisual } from '../components/ServiceVisual';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink, formatPrice } from '../lib/storeApi';
import { CITY_LABELS, PRICING_TYPE_LABELS } from '../types/ertah';

export const ServiceDetailsPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { services, addToCart, settings } = useApp();
  const [qty, setQty] = useState(1);

  const svc = services.find((s) => s.id === id || s.slug === id);

  if (!svc) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-[#1E162B]">الخدمة غير موجودة</h1>
        <Link
          to="/services"
          className="inline-block px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-medium"
        >
          العودة إلى الخدمات
        </Link>
      </div>
    );
  }

  const canBook = svc.isActive && svc.price !== null && svc.price > 0;
  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أرغب بالاستفسار عن خدمة "${svc.name}" من ارتاح.`
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <Link
        to="/services"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6D4C9E] hover:underline"
      >
        <ArrowRight className="w-4 h-4" />
        <span>العودة إلى جميع الخدمات</span>
      </Link>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-6 rounded-2xl overflow-hidden border border-[#E9DFF5] bg-white">
          <ServiceVisual
            imageUrl={svc.imageUrl}
            alt={svc.name}
            slug={svc.slug}
            className="aspect-[4/3] w-full"
          />
        </div>

        <div className="lg:col-span-6 bg-white rounded-2xl border border-[#E9DFF5] p-6 sm:p-8 space-y-6">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#6D4C9E]">
              <span>
                {svc.category === 'privacy' ? 'خدمات الخصوصية ومنع التصوير' : 'تنظيم المناسبات والوصيفات'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 text-[#A67F31]">
                <MapPin className="w-3.5 h-3.5" />
                {svc.cities.map((c) => CITY_LABELS[c]).join(' و ')}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#1E162B]">{svc.name}</h1>
            <p className="text-sm sm:text-base text-[#5A4E6E] leading-relaxed">{svc.description}</p>
          </div>

          <div className="space-y-3 pt-2 border-t border-[#F4EFF9]">
            <h2 className="text-sm font-bold text-[#1E162B]">ما تتضمنه الخدمة:</h2>
            <ul className="space-y-2.5">
              {svc.details.map((d, idx) => (
                <li key={idx} className="flex items-start gap-2.5 text-sm text-[#3A2E4D]">
                  <Check className="w-4 h-4 text-[#6D4C9E] mt-0.5 shrink-0" />
                  <span>{d}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="pt-4 border-t border-[#E9DFF5] space-y-4">
            {canBook ? (
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-[#5A4E6E]">
                  {PRICING_TYPE_LABELS[svc.pricingType]}
                  {svc.unitLabel ? ` (${svc.unitLabel})` : ''}
                </span>
                <span className="text-2xl font-extrabold text-[#1E162B] tabular-nums">
                  {formatPrice(svc.price)}
                </span>
              </div>
            ) : (
              <div className="rounded-xl bg-[#FAF6EC] border border-[#C49A45]/40 p-4 text-sm text-[#5A4E6E]">
                السعر غير محدد بعد — تتاح الخدمة للحجز المباشر فور تحديد سعرها وتفعيلها من لوحة الإدارة.
              </div>
            )}

            {canBook && svc.allowQuantity && (
              <div className="flex items-center justify-between bg-[#FCFBFD] border border-[#E9DFF5] rounded-xl px-4 py-2.5">
                <span className="text-sm font-medium text-[#1E162B]">الكمية المطلوبة</span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-lg bg-white border border-[#D4C2EB] font-bold"
                  >
                    -
                  </button>
                  <span className="w-8 text-center font-bold tabular-nums">{qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty((q) => Math.min(svc.maxQuantity || 50, q + 1))}
                    className="w-8 h-8 rounded-lg bg-white border border-[#D4C2EB] font-bold"
                  >
                    +
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <Link
                to={`/order?service=${encodeURIComponent(svc.id)}${svc.allowQuantity ? `&qty=${qty}` : ''}`}
                className="w-full py-3.5 px-5 rounded-xl bg-[#6D4C9E] text-white font-bold text-sm text-center hover:bg-[#5B3A8C]"
              >
                اطلب الخدمة
              </Link>

              {canBook && svc.price !== null && (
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
                  className="flex-1 py-3 px-5 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] font-semibold text-sm hover:bg-[#E9DFF5] inline-flex items-center justify-center gap-2"
                >
                  <ShoppingBag className="w-4 h-4" />
                  <span>إضافة إلى السلة</span>
                </button>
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

import React, { useState } from 'react';
import { ChevronDown, Clock, MapPin, MessageCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildSnapchatLink, buildTiktokLink, buildWhatsappLink } from '../lib/storeApi';

export const ContactPage: React.FC = () => {
  const { settings } = useApp();
  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    'السلام عليكم، أرغب بالتواصل مع فريق ارتاح.'
  );

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-[#1E162B]">تواصل معنا</h1>
        <p className="text-base text-[#5A4E6E]">
          يسعدنا الرد على استفساراتكم وحجوزاتكم في مكة المكرمة وجدة عبر قنواتنا الرسمية.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
          <h2 className="text-lg font-bold text-[#1E162B]">قنوات التواصل المباشر</h2>
          <div className="space-y-3 text-sm">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between p-3.5 rounded-xl bg-[#F0FDF4] border border-[#25D366]/40 text-[#15803D] font-semibold"
            >
              <span className="inline-flex items-center gap-2">
                <MessageCircle className="w-4 h-4" />
                <span>واتساب مباشر</span>
              </span>
              <span dir="ltr" className="tabular-nums">{settings.whatsapp || '0569035974'}</span>
            </a>

            <a
              href={buildSnapchatLink(settings.snapchat || 'mmnw_an')}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between p-3.5 rounded-xl bg-[#FCFBFD] border border-[#E9DFF5] text-[#1E162B] font-medium hover:border-[#6D4C9E]"
            >
              <span>سناب شات</span>
              <span dir="ltr" className="text-[#6D4C9E]">{settings.snapchat || 'mmnw_an'}</span>
            </a>

            <a
              href={buildTiktokLink(settings.tiktok || 'zsmnw2')}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between p-3.5 rounded-xl bg-[#FCFBFD] border border-[#E9DFF5] text-[#1E162B] font-medium hover:border-[#6D4C9E]"
            >
              <span>تيك توك</span>
              <span dir="ltr" className="text-[#6D4C9E]">@{settings.tiktok || 'zsmnw2'}</span>
            </a>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
          <h2 className="text-lg font-bold text-[#1E162B]">نطاق الخدمة وساعات العمل</h2>
          <div className="space-y-3 text-sm text-[#5A4E6E]">
            <div className="flex items-start gap-2.5">
              <MapPin className="w-4 h-4 text-[#6D4C9E] mt-0.5 shrink-0" />
              <span>نخدم حصرياً مدينة مكة المكرمة ومدينة جدة.</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-[#A67F31] mt-0.5 shrink-0" />
              <span>{settings.workingHours}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const FaqPage: React.FC = () => {
  const { faqs } = useApp();
  const [openId, setOpenId] = useState<string | null>(null);
  const activeFaqs = faqs.filter((f) => f.isActive);

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-8">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold text-[#1E162B]">الأسئلة الشائعة</h1>
        <p className="text-sm text-[#5A4E6E]">
          كل ما تحتاجين معرفته عن خدمات منع التصوير، التفتيش، وتنظيم المناسبات في مكة وجدة.
        </p>
      </div>

      <div className="space-y-3">
        {activeFaqs.map((faq) => {
          const isOpen = openId === faq.id;
          return (
            <div key={faq.id} className="bg-white rounded-2xl border border-[#E9DFF5] overflow-hidden">
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : faq.id)}
                className="w-full px-6 py-4 flex items-center justify-between gap-4 text-right font-semibold text-[#1E162B]"
              >
                <span>{faq.question}</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <div className="px-6 pb-5 pt-3 border-t border-[#F4EFF9] text-sm text-[#5A4E6E] leading-relaxed">
                  {faq.answer}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const PolicyPage: React.FC<{ type: 'privacy' | 'terms' | 'cancellation' }> = ({ type }) => {
  const { settings } = useApp();
  const title =
    type === 'privacy'
      ? 'سياسة الخصوصية'
      : type === 'terms'
        ? 'الشروط والأحكام'
        : 'سياسة الإلغاء والاسترداد';

  const body =
    type === 'privacy'
      ? settings.privacyPolicy
      : type === 'terms'
        ? [settings.bookingPolicy, settings.termsOfUse].filter(Boolean).join('\n\n')
        : settings.cancellationPolicy;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-8 sm:p-10 space-y-5">
        <h1 className="text-3xl font-bold text-[#1E162B]">{title}</h1>
        <div className="text-sm sm:text-base text-[#4A3E5C] leading-loose whitespace-pre-line">
          {body}
        </div>
      </div>
    </div>
  );
};

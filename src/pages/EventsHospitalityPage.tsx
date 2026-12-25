import React from 'react';
import { Sparkles } from 'lucide-react';
import { ServiceCard } from '../components/CatalogCards';
import { useApp } from '../context/AppContext';
import { buildWhatsappLink } from '../lib/storeApi';

export const EventsHospitalityPage: React.FC = () => {
  const { services, settings } = useApp();
  const hospitality = services.filter((s) => s.category === 'hospitality');
  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    'السلام عليكم، أرغب بالاستفسار عن خدمات تنظيم المناسبات والوصيفات من ارتاح.'
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-12">
      <section className="bg-white rounded-3xl border border-[#E9DFF5] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-center space-y-4">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#A67F31]">
            <Sparkles className="w-4 h-4" />
            <span>القسم المستقل للضيافة والتنسيق</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#1E162B]">
            تنظيم المناسبات ووصيفات أهل العروس والعريس
          </h1>
          <p className="text-base text-[#5A4E6E] leading-relaxed">
            بالإضافة إلى خدمات منع التصوير وحماية الخصوصية، يوفر فريق ارتاح كوادر متخصصة لتنسيق قاعات الزفاف والملكات ومرافقة أهل العروس والعريس والاهتمام بالضيوف في مكة المكرمة وجدة.
          </p>
          <div className="pt-2">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
            >
              تنسيق مناسبة عبر واتساب
            </a>
          </div>
        </div>
        <div className="lg:col-span-6 min-h-[280px]">
          <img loading="lazy" decoding="async"
            src="/src/assets/images/service_bridal_usher_1796011899197.jpg"
            alt="تنظيم المناسبات والضيافة ارتاح"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
      </section>

      <section className="space-y-6">
        <h2 className="text-2xl font-bold text-[#1E162B]">الخدمات المتوفرة في قسم التنظيم والضيافة</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {hospitality.map((svc) => (
            <ServiceCard key={svc.id} svc={svc} />
          ))}
        </div>
      </section>
    </div>
  );
};

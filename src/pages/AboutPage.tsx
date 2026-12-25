import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const AboutPage: React.FC = () => {
  const { settings } = useApp();

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] overflow-hidden">
        <div className="aspect-[16/7] w-full bg-[#F4EFF9]">
          <img loading="lazy" decoding="async"
            src="/src/assets/images/service_privacy_team_1796011899462.jpg"
            alt="عن ارتاح لخدمات الخصوصية وتنظيم المناسبات"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="p-8 sm:p-10 space-y-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#6D4C9E]">
            <ShieldCheck className="w-4 h-4 text-[#C49A45]" />
            <span>من نحن · ارتاح (ERTAH)</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold text-[#1E162B]">
            رسالتنا: راحتكِ وخصوصيتكِ في أجمل ليالي العمر
          </h1>
          <p className="text-base text-[#4A3E5C] leading-loose whitespace-pre-line">
            {settings.aboutContent}
          </p>
          <div className="rounded-2xl bg-[#F4EFF9]/70 border border-[#E9DFF5] p-5 flex items-center gap-3 text-sm font-medium text-[#1E162B]">
            <MapPin className="w-5 h-5 text-[#6D4C9E] shrink-0" />
            <span>تُقدَّم جميع خدمات ارتاح الميدانية حصرياً في مكة المكرمة وجدة.</span>
          </div>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              to="/packages"
              className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
            >
              تصفح الباقات
            </Link>
            <Link
              to="/contact"
              className="px-5 py-2.5 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold hover:bg-[#F4EFF9]"
            >
              تواصل معنا
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};

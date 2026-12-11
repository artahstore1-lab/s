import React, { useMemo } from 'react';
import { MapPin } from 'lucide-react';
import { PackageCard } from '../components/CatalogCards';
import { useApp } from '../context/AppContext';

export const PackagesPage: React.FC = () => {
  const { packages } = useApp();

  const visiblePackages = useMemo(
    () =>
      packages
        .filter((p) => p.isVisible !== false)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [packages]
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-10 pb-28 lg:pb-14">
      <div className="max-w-3xl space-y-3">
        <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6D4C9E]">
          <MapPin className="w-4 h-4 text-[#C49A45]" />
          <span>مكة المكرمة وجدة</span>
        </p>
        <h1 className="text-3xl sm:text-4xl font-bold text-[#1E162B]">باقات ارتاح</h1>
        <p className="text-base text-[#5A4E6E] leading-relaxed">
          باقاتنا الثلاث المصممة لحماية الخصوصية وتنظيم المناسبات في مكة المكرمة وجدة. يمكنك استعراض تفاصيل كل باقة أو طلبها مباشرة ليصل طلبك فوراً لإدارة ارتاح.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {visiblePackages.map((pkg) => (
          <PackageCard key={pkg.id} pkg={pkg} />
        ))}
      </div>
    </div>
  );
};

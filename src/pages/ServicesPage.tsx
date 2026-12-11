import React, { useState } from 'react';
import { ServiceCard } from '../components/CatalogCards';
import { useApp } from '../context/AppContext';
import type { CityCode } from '../types/ertah';

export const ServicesPage: React.FC = () => {
  const { services } = useApp();
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'privacy' | 'hospitality'>('all');
  const [cityFilter, setCityFilter] = useState<'all' | CityCode>('all');

  const filtered = services.filter((svc) => {
    if (categoryFilter !== 'all' && svc.category !== categoryFilter) return false;
    if (cityFilter !== 'all' && !svc.cities.includes(cityFilter)) return false;
    return true;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-12 space-y-10">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        <div className="max-w-2xl space-y-2">
          <h1 className="text-3xl sm:text-4xl font-bold text-[#1E162B]">خدمات ارتاح</h1>
          <p className="text-base text-[#5A4E6E]">
            خدمات الخصوصية ومنع التصوير بالإضافة إلى قسم مستقل لتنظيم المناسبات والوصيفات في مكة المكرمة وجدة.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#F4EFF9] rounded-xl border border-[#E9DFF5]">
            {[
              { id: 'all', label: 'الكل' },
              { id: 'privacy', label: 'خدمات الخصوصية' },
              { id: 'hospitality', label: 'تنظيم المناسبات والوصيفات' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id as typeof categoryFilter)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  categoryFilter === tab.id
                    ? 'bg-white text-[#1E162B] shadow-sm'
                    : 'text-[#5A4E6E] hover:text-[#1E162B]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F4EFF9] rounded-xl border border-[#E9DFF5]">
            {[
              { id: 'all', label: 'كل المدن' },
              { id: 'makkah', label: 'مكة المكرمة' },
              { id: 'jeddah', label: 'جدة' },
            ].map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCityFilter(c.id as typeof cityFilter)}
                className={`px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                  cityFilter === c.id
                    ? 'bg-white text-[#1E162B] shadow-sm'
                    : 'text-[#5A4E6E] hover:text-[#1E162B]'
                }`}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-12 text-center text-sm text-[#5A4E6E]">
          لا توجد خدمات مطابقة للتصفية المختارة.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((svc) => (
            <ServiceCard key={svc.id} svc={svc} />
          ))}
        </div>
      )}
    </div>
  );
};

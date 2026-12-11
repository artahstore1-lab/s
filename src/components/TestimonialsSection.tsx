import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown, ChevronUp, Quote, Star } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CITY_LABELS, type CityCode } from '../types/ertah';

type CityFilter = 'all' | CityCode;

export const TestimonialsSection: React.FC = () => {
  const { reviews } = useApp();
  const [cityFilter, setCityFilter] = useState<CityFilter>('all');
  const [showAll, setShowAll] = useState(false);

  const approvedReviews = useMemo(
    () =>
      reviews
        .filter((r) => r.isApproved)
        .sort((a, b) => {
          const da = a.createdAt ? Date.parse(String(a.createdAt)) || 0 : 0;
          const db = b.createdAt ? Date.parse(String(b.createdAt)) || 0 : 0;
          return db - da;
        }),
    [reviews]
  );

  const cityCounts = useMemo(() => {
    let makkah = 0;
    let jeddah = 0;
    for (const rev of approvedReviews) {
      if (rev.city === 'makkah') makkah += 1;
      else if (rev.city === 'jeddah') jeddah += 1;
    }
    return {
      all: approvedReviews.length,
      makkah,
      jeddah,
    };
  }, [approvedReviews]);

  const filteredReviews = useMemo(() => {
    if (cityFilter === 'all') return approvedReviews;
    return approvedReviews.filter((r) => r.city === cityFilter);
  }, [approvedReviews, cityFilter]);

  const averageRating = useMemo(() => {
    if (approvedReviews.length === 0) return '5.0';
    const total = approvedReviews.reduce(
      (sum, item) => sum + Math.max(1, Math.min(5, Number(item.rating || 5))),
      0
    );
    return (total / approvedReviews.length).toFixed(1);
  }, [approvedReviews]);

  const visibleReviews = showAll ? filteredReviews : filteredReviews.slice(0, 3);
  const hasMoreThanThree = filteredReviews.length > 3;

  if (approvedReviews.length === 0) {
    return null;
  }

  return (
    <section
      aria-labelledby="testimonials-heading"
      className="max-w-7xl mx-auto px-3 sm:px-6 space-y-6"
    >
      {/* Editorial Section Heading */}
      <div className="space-y-2.5 text-center">
        <div className="flex items-center justify-center gap-3 sm:gap-5 px-2">
          <span
            className="h-[1.5px] flex-1 max-w-[110px] sm:max-w-[180px] bg-gradient-to-l from-[#C49A45] to-transparent"
            aria-hidden="true"
          />
          <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF63]" aria-hidden="true" />
          <h2
            id="testimonials-heading"
            className="text-2xl sm:text-3xl font-extrabold text-[#4C2C7A] text-center whitespace-nowrap"
          >
            تجارب العرسان وعملائنا
          </h2>
          <span className="w-1.5 h-1.5 rounded-full bg-[#D4AF63]" aria-hidden="true" />
          <span
            className="h-[1.5px] flex-1 max-w-[110px] sm:max-w-[180px] bg-gradient-to-r from-[#C49A45] to-transparent"
            aria-hidden="true"
          />
        </div>

        <p className="text-xs sm:text-sm text-[#5A4875] max-w-xl mx-auto leading-relaxed">
          آراء وتجارب حقيقية لعائلات وعرسان وثقوا بفريق ارتاح لحماية الخصوصية وتنظيم الضيافة في مكة المكرمة وجدة
        </p>

        {/* Grounded Summary + City Segmented Filter */}
        <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-b border-[#EDE3F8] pb-4">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-[#4E3A6B]">
            <span className="inline-flex items-center gap-0.5 text-[#C49A45]" aria-hidden="true">
              <Star className="w-4 h-4 fill-current" />
            </span>
            <span className="font-extrabold text-[#2B1D42] tabular-nums">{averageRating} / 5</span>
            <span aria-hidden="true" className="text-[#C7B7DE]">·</span>
            <span className="tabular-nums">
              بناءً على {approvedReviews.length} تجربة معتمدة في مكة وجدة
            </span>
          </div>

          <div
            role="tablist"
            aria-label="تصفية التقييمات حسب المدينة"
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F2EBF9] border border-[#E5D7F4]"
          >
            {(
              [
                { id: 'all' as const, label: 'الكل', count: cityCounts.all },
                { id: 'makkah' as const, label: 'مكة المكرمة', count: cityCounts.makkah },
                { id: 'jeddah' as const, label: 'جدة', count: cityCounts.jeddah },
              ]
            ).map((tab) => {
              const active = cityFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setCityFilter(tab.id);
                    setShowAll(false);
                  }}
                  className={`px-3.5 py-2 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B3A8C] ${
                    active
                      ? 'bg-white text-[#4C2C7A] shadow-2xs'
                      : 'text-[#5A4875] hover:text-[#2B1D42]'
                  }`}
                >
                  {tab.label}
                  <span className="mr-1.5 text-[11px] font-semibold text-[#7A6899] tabular-nums">
                    ({tab.count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Testimonials Grid or Filtered Empty State */}
      {visibleReviews.length === 0 ? (
        <div className="bg-white/90 rounded-2xl border border-[#E6D9F5] p-8 text-center space-y-3">
          <p className="text-sm font-bold text-[#2B1D42]">
            لا توجد تقييمات منشورة حالياً لهذه المدينة.
          </p>
          <button
            type="button"
            onClick={() => setCityFilter('all')}
            className="px-5 py-2 rounded-full bg-[#F4EFF9] text-[#4C2C7A] text-xs font-bold hover:bg-[#E9DFF5] whitespace-nowrap"
          >
            عرض تقييمات مكة وجدة معاً
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {visibleReviews.map((rev) => {
            const safeRating = Math.max(1, Math.min(5, Number(rev.rating || 5)));
            return (
              <article
                key={rev.id}
                className="bg-white rounded-2xl border border-[#E6D9F5] p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-[0_4px_16px_rgba(91,58,140,0.05)] transition-transform duration-200 hover:-translate-y-0.5"
              >
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className="flex items-center gap-0.5 text-[#C49A45]"
                      aria-label={`تقييم ${safeRating} من 5`}
                    >
                      {Array.from({ length: 5 }).map((_, idx) => (
                        <Star
                          key={idx}
                          className={`w-4 h-4 ${
                            idx < safeRating ? 'fill-current text-[#C49A45]' : 'text-[#E5D7F4]'
                          }`}
                        />
                      ))}
                    </div>
                    <Quote className="w-4 h-4 text-[#D4AF63]" aria-hidden="true" />
                  </div>

                  <p className="text-sm text-[#3A2E4D] leading-[1.75]">«{rev.comment}»</p>
                </div>

                <footer className="pt-3 border-t border-[#F4EFF9] flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6E6282]">
                  <span className="font-bold text-[#2B1D42]">{rev.customerName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{rev.eventType}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#5B3A8C]">{CITY_LABELS[rev.city]}</span>
                </footer>
              </article>
            );
          })}
        </div>
      )}

      {/* Expand / Collapse + Claim-to-Proof Booking CTA */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        {hasMoreThanThree && (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="px-5 py-2.5 rounded-full bg-white border border-[#D4C2EB] text-[#4C2C7A] text-xs sm:text-sm font-bold hover:bg-[#FAF7FE] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <span>
              {showAll
                ? 'عرض مختصر'
                : `عرض كل التقييمات (${filteredReviews.length})`}
            </span>
            {showAll ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        )}

        <Link
          to="/order"
          className="px-5 py-2.5 rounded-full bg-[#6D4C9E] text-white text-xs sm:text-sm font-bold hover:bg-[#5B3A8C] inline-flex items-center gap-2 whitespace-nowrap shrink-0"
        >
          <span>احجز مناسبتك بثقة</span>
          <ArrowLeft className="w-4 h-4" />
        </Link>
      </div>
    </section>
  );
};

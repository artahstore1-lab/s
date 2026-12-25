import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, ChevronDown, ChevronUp, PenLine, Quote, Star } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CITY_LABELS, type CityCode } from '../types/ertah';

type CityFilter = 'all' | CityCode;

const EVENT_TYPE_SUGGESTIONS = [
  'حفل زفاف',
  'ملكة / عقد قران',
  'ليلة حناء',
  'حفل تخرج',
  'استقبال مولود',
  'مناسبة عائلية',
];

const inputClass =
  'w-full rounded-xl border border-[#DECFF2] bg-[#FAF7FE] px-3.5 py-2.5 text-sm text-[#2B1D42] placeholder:text-[#8A77A8] focus:outline-none focus:border-[#6D4C9E]';

/** نموذج إرسال تقييم جديد — يُرسل للاعتماد ولا يظهر فوراً. */
const ReviewForm: React.FC = () => {
  const [customerName, setCustomerName] = useState('');
  const [city, setCity] = useState<CityCode>('makkah');
  const [eventType, setEventType] = useState('');
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState(''); // honeypot anti-spam
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (customerName.trim().length < 2) {
      setError('فضلاً أدخل الاسم.');
      return;
    }
    if (eventType.trim().length < 2) {
      setError('فضلاً أدخل نوع المناسبة.');
      return;
    }
    if (comment.trim().length < 5) {
      setError('فضلاً اكتب تعليقاً قصيراً عن تجربتك.');
      return;
    }
    setSubmitting(true);
    try {
      const resp = await fetch('/api/reviews', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerName: customerName.trim(),
          city,
          eventType: eventType.trim(),
          rating,
          comment: comment.trim(),
          companyWebsite,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذر إرسال التقييم حالياً، حاول مرة أخرى.');
      }
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال التقييم حالياً، حاول مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return (
      <div
        role="status"
        className="bg-white rounded-2xl border border-[#C49A45]/50 p-6 sm:p-8 text-center space-y-3 shadow-[0_4px_16px_rgba(91,58,140,0.05)]"
      >
        <CheckCircle2 className="w-10 h-10 mx-auto text-[#6D4C9E]" aria-hidden="true" />
        <p className="text-base font-extrabold text-[#2B1D42]">شكراً لك، تم استلام تقييمك بنجاح 🌸</p>
        <p className="text-sm text-[#5A4875] leading-relaxed max-w-md mx-auto">
          تقييمك الآن بانتظار الاعتماد من إدارة ارتاح، وسيظهر في هذا القسم بعد مراجعته واعتماده.
        </p>
        <button
          type="button"
          onClick={() => {
            setSubmitted(false);
            setCustomerName('');
            setEventType('');
            setRating(5);
            setComment('');
          }}
          className="px-5 py-2 rounded-full bg-[#F4EFF9] text-[#4C2C7A] text-xs font-bold hover:bg-[#E9DFF5]"
        >
          إرسال تقييم آخر
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      aria-labelledby="review-form-heading"
      className="bg-white rounded-2xl border border-[#E6D9F5] p-5 sm:p-7 space-y-4 shadow-[0_4px_16px_rgba(91,58,140,0.05)] text-right"
    >
      <div className="flex items-center gap-2">
        <PenLine className="w-5 h-5 text-[#C49A45]" aria-hidden="true" />
        <h3 id="review-form-heading" className="text-base sm:text-lg font-extrabold text-[#4C2C7A]">
          شاركنا تجربتك مع ارتاح
        </h3>
      </div>
      <p className="text-xs sm:text-sm text-[#5A4875] leading-relaxed">
        رأيك يساعد عائلات أخرى في مكة المكرمة وجدة. سيظهر تقييمك بعد اعتماده من الإدارة.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="review-name" className="block text-xs font-bold text-[#4E3A6B] mb-1.5">
            الاسم
          </label>
          <input
            id="review-name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            maxLength={80}
            required
            placeholder="مثال: أم فيصل"
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="review-city" className="block text-xs font-bold text-[#4E3A6B] mb-1.5">
            المدينة
          </label>
          <select
            id="review-city"
            value={city}
            onChange={(e) => setCity(e.target.value as CityCode)}
            className={inputClass}
          >
            <option value="makkah">{CITY_LABELS.makkah}</option>
            <option value="jeddah">{CITY_LABELS.jeddah}</option>
          </select>
        </div>
        <div>
          <label htmlFor="review-event" className="block text-xs font-bold text-[#4E3A6B] mb-1.5">
            نوع المناسبة
          </label>
          <input
            id="review-event"
            value={eventType}
            onChange={(e) => setEventType(e.target.value)}
            maxLength={80}
            required
            list="review-event-suggestions"
            placeholder="مثال: حفل زفاف"
            className={inputClass}
          />
          <datalist id="review-event-suggestions">
            {EVENT_TYPE_SUGGESTIONS.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
      </div>

      <div>
        <span className="block text-xs font-bold text-[#4E3A6B] mb-1.5" id="review-rating-label">
          تقييمك بالنجوم
        </span>
        <div className="flex items-center gap-1" role="radiogroup" aria-labelledby="review-rating-label">
          {Array.from({ length: 5 }).map((_, idx) => {
            const value = idx + 1;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={rating === value}
                aria-label={`${value} من 5 نجوم`}
                onClick={() => setRating(value)}
                className="p-1 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5B3A8C]"
              >
                <Star
                  className={`w-7 h-7 ${value <= rating ? 'fill-current text-[#C49A45]' : 'text-[#E5D7F4]'}`}
                  aria-hidden="true"
                />
              </button>
            );
          })}
          <span className="mr-2 text-sm font-bold text-[#2B1D42] tabular-nums">{rating} / 5</span>
        </div>
      </div>

      <div>
        <label htmlFor="review-comment" className="block text-xs font-bold text-[#4E3A6B] mb-1.5">
          تعليقك
        </label>
        <textarea
          id="review-comment"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={1000}
          required
          rows={4}
          placeholder="كيف كانت تجربتك مع فريق ارتاح في مناسبتك؟"
          className={`${inputClass} resize-y`}
        />
      </div>

      {/* Honeypot: hidden from humans, bots that fill it are rejected server-side */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="review-company-website">الموقع الإلكتروني</label>
        <input
          id="review-company-website"
          value={companyWebsite}
          onChange={(e) => setCompanyWebsite(e.target.value)}
          tabIndex={-1}
          autoComplete="off"
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-[#FDECEC] border border-[#F3C2C2] px-4 py-2.5 text-sm font-semibold text-[#8C2B2B]">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting}
        className="w-full sm:w-auto px-8 py-3 rounded-full bg-gradient-to-b from-[#6D4C9E] to-[#4C2C7A] text-white text-sm font-extrabold hover:opacity-90 disabled:opacity-60"
      >
        {submitting ? 'جارٍ إرسال التقييم…' : 'إرسال التقييم'}
      </button>
    </form>
  );
};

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
    if (approvedReviews.length === 0) return '';
    const total = approvedReviews.reduce(
      (sum, item) => sum + Math.max(1, Math.min(5, Number(item.rating || 5))),
      0
    );
    return (total / approvedReviews.length).toFixed(1);
  }, [approvedReviews]);

  const visibleReviews = showAll ? filteredReviews : filteredReviews.slice(0, 3);
  const hasMoreThanThree = filteredReviews.length > 3;

  const hasApproved = approvedReviews.length > 0;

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

        {/* Grounded Summary + City Segmented Filter (only with approved reviews) */}
        {hasApproved && (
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
        )}
      </div>

      {/* Testimonials Grid or Empty State */}
      {!hasApproved ? (
        <div className="bg-white/90 rounded-2xl border border-[#E6D9F5] p-8 text-center space-y-2">
          <p className="text-sm font-bold text-[#2B1D42]">
            لا توجد تقييمات معتمدة منشورة بعد.
          </p>
          <p className="text-xs sm:text-sm text-[#5A4875]">
            جرّبت خدمات ارتاح في مناسبتك؟ كن أول من يشارك تجربته من النموذج بالأسفل.
          </p>
        </div>
      ) : visibleReviews.length === 0 ? (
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

      {/* Submit-a-review form (always visible, pending admin approval) */}
      <div className="max-w-3xl mx-auto w-full">
        <ReviewForm />
      </div>
    </section>
  );
};

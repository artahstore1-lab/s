import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Banknote,
  Building2,
  CheckCircle2,
  Clock,
  MapPin,
  Plus,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  createBookingWithConflictCheck,
  formatPrice,
  getTodayIsoDate,
  previewCheckoutDeposit,
} from '../lib/storeApi';
import {
  CITY_LABELS,
  TIME_SLOTS,
  type CityCode,
  type PackageItem,
  type PaymentMethod,
  type ServiceItem,
} from '../types/ertah';

const EVENT_TYPES = [
  'حفل زفاف',
  'حفل ملكة / خطوبة',
  'حفل تخرج / استقبال',
  'مناسبة عائلية خاصة',
  'فعالية نسائية',
];

export const CheckoutPage: React.FC = () => {
  const {
    user,
    profile,
    packages,
    services,
    availability,
    settings,
    cart,
    cartTotal,
    cartHasUnavailable,
    addToCart,
    clearCart,
    loginWithGoogle,
    selectedCity,
    setSelectedCity,
    showToast,
  } = useApp();
  const navigate = useNavigate();

  const today = getTodayIsoDate();

  const [city, setCity] = useState<CityCode>(
    profile?.city === 'makkah' || profile?.city === 'jeddah' ? profile.city : selectedCity
  );
  const [eventDate, setEventDate] = useState<string>('');
  const [startTime, setStartTime] = useState<string>('');
  const [hallName, setHallName] = useState<string>('');
  const [guestCount, setGuestCount] = useState<string>('150');
  const [eventType, setEventType] = useState<string>('حفل زفاف');

  const [customerName, setCustomerName] = useState<string>(profile?.fullName || '');
  const [customerPhone, setCustomerPhone] = useState<string>(profile?.phone || '');
  const [notes, setNotes] = useState<string>('');

  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (profile) {
      if (!customerName && profile.fullName) setCustomerName(profile.fullName);
      if (!customerPhone && profile.phone) setCustomerPhone(profile.phone);
      if (profile.city === 'makkah' || profile.city === 'jeddah') setCity(profile.city);
    }
  }, [profile, customerName, customerPhone]);

  const activePackages = useMemo(
    () => packages.filter((p) => p.isActive && p.price !== null && p.price > 0),
    [packages]
  );
  const activeServices = useMemo(
    () => services.filter((s) => s.isActive && s.price !== null && s.price > 0),
    [services]
  );

  const matchedCartCatalog = useMemo(() => {
    const pkgs: Array<{ pkg: PackageItem; quantity: number }> = [];
    const svcs: Array<{ service: ServiceItem; quantity: number }> = [];
    for (const item of cart) {
      if (item.itemType === 'package') {
        const found = packages.find((p) => p.id === item.refId);
        if (found) pkgs.push({ pkg: found, quantity: item.quantity });
      } else {
        const found = services.find((s) => s.id === item.refId);
        if (found) svcs.push({ service: found, quantity: item.quantity });
      }
    }
    return { pkgs, svcs };
  }, [cart, packages, services]);

  // Conditional checkout flags
  const requiresSchedule = useMemo(() => {
    if (cart.length === 0) return false;
    return (
      matchedCartCatalog.pkgs.some((p) => p.pkg.requiresSchedule !== false) ||
      matchedCartCatalog.svcs.some((s) => s.service.requiresSchedule !== false)
    );
  }, [cart.length, matchedCartCatalog]);

  const requiresHall = useMemo(() => {
    if (cart.length === 0) return false;
    return (
      matchedCartCatalog.pkgs.some((p) => p.pkg.requiresHall !== false) ||
      matchedCartCatalog.svcs.some((s) => s.service.requiresHall !== false)
    );
  }, [cart.length, matchedCartCatalog]);

  const requiresGuestInfo = useMemo(() => {
    if (cart.length === 0) return false;
    return (
      matchedCartCatalog.pkgs.some((p) => p.pkg.requiresGuestInfo === true) ||
      matchedCartCatalog.svcs.some((s) => s.service.requiresGuestInfo === true)
    );
  }, [cart.length, matchedCartCatalog]);

  const depositPreview = useMemo(
    () =>
      previewCheckoutDeposit({
        selectedPackages: matchedCartCatalog.pkgs,
        selectedServices: matchedCartCatalog.svcs,
        settings,
      }),
    [matchedCartCatalog, settings]
  );

  const dayAvailability = useMemo(() => {
    if (!city || !eventDate) return null;
    return availability.find((a) => a.city === city && a.date === eventDate) || null;
  }, [availability, city, eventDate]);

  const slotStates = useMemo(() => {
    return TIME_SLOTS.map((slot) => {
      if (!dayAvailability) {
        return { slot, available: true, reason: '' };
      }
      if (dayAvailability.isBlocked) {
        return { slot, available: false, reason: 'اليوم مغلق' };
      }
      if ((dayAvailability.blockedSlots || []).includes(slot)) {
        return { slot, available: false, reason: 'مغلق' };
      }
      const bookedCount = (dayAvailability.bookedSlots || []).filter((s) => s === slot).length;
      if (bookedCount >= (dayAvailability.maxBookingsPerSlot || 1)) {
        return { slot, available: false, reason: 'محجوز' };
      }
      return { slot, available: true, reason: '' };
    });
  }, [dayAvailability]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!user) {
      setErrorMsg('يرجى تسجيل الدخول أولاً لإرسال الطلب وحفظه في حسابك.');
      return;
    }
    if (cart.length === 0) {
      setErrorMsg('يرجى اختيار باقة أو خدمة واحدة على الأقل.');
      return;
    }
    if (cartHasUnavailable || cartTotal <= 0) {
      setErrorMsg('توجد عناصر غير مفعلة أو غير مسعرة في السلة.');
      return;
    }
    if (depositPreview.configError) {
      setErrorMsg(depositPreview.configError);
      return;
    }
    if (requiresSchedule) {
      if (!eventDate || eventDate < today) {
        setErrorMsg('يرجى اختيار تاريخ صحيح للمناسبة (من اليوم فصاعداً).');
        return;
      }
      if (!startTime) {
        setErrorMsg('يرجى اختيار وقت المناسبة المتاح.');
        return;
      }
      const chosenSlot = slotStates.find((s) => s.slot === startTime);
      if (chosenSlot && !chosenSlot.available) {
        setErrorMsg(`الوقت المختار (${startTime}) غير متاح حالياً.`);
        return;
      }
    }
    if (requiresHall && !hallName.trim()) {
      setErrorMsg('يرجى إدخال اسم القاعة أو الموقع.');
      return;
    }
    if (!customerName.trim() || !customerPhone.trim()) {
      setErrorMsg('يرجى إدخال الاسم الكامل ورقم الجوال.');
      return;
    }

    setSubmitting(true);
    try {
      const effectiveDate = requiresSchedule ? eventDate : '';
      const effectiveTime = requiresSchedule ? startTime : '';

      const result = await createBookingWithConflictCheck({
        userId: user.uid,
        city,
        eventDate: effectiveDate,
        startTime: effectiveTime,
        endTime: '',
        durationHours: 6,
        hallName: requiresHall ? hallName.trim() : '',
        hallAddress: '',
        guestCount: requiresGuestInfo ? Number(guestCount) || 100 : null,
        eventType: requiresGuestInfo ? eventType : '',
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: user.email || '',
        notes: notes.trim(),
        paymentMethod,
        cartItems: cart,
        livePackages: packages,
        liveServices: services,
      });

      clearCart();
      showToast(`تم استلام طلبك بنجاح برقم ${result.referenceNumber}`);

      if (paymentMethod === 'bank_transfer') {
        navigate(`/checkout/transfer/${result.bookingId}`, {
          state: {
            paymentId: result.paymentId,
            referenceNumber: result.referenceNumber,
            totalAmount: result.totalAmount,
            depositRequired: result.depositRequired,
          },
        });
      } else {
        navigate(`/checkout/success/${result.bookingId}`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء إرسال الطلب');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 sm:py-10 pb-28 lg:pb-14 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#2B1D42]">إتمام الطلب</h1>
        <p className="text-xs sm:text-sm text-[#5A4E6E]">
          مراجعة الطلب وتحديد طريقة الدفع وتأكيد البيانات لمناسبات مكة المكرمة وجدة.
        </p>
      </div>

      {!user && (
        <div className="bg-[#F4EFF9] border border-[#D4C2EB] rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h2 className="text-sm sm:text-base font-bold text-[#2B1D42]">تسجيل الدخول لحفظ الطلب</h2>
            <p className="text-xs text-[#5A4E6E]">
              سجّلي الدخول لمتابعة حالة التأكيد والعربون من حسابك.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loginWithGoogle()}
              className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs sm:text-sm font-semibold hover:bg-[#5B3A8C] whitespace-nowrap"
            >
              الدخول السريع عبر Google
            </button>
            <Link
              to="/login"
              state={{ from: '/checkout' }}
              className="px-4 py-2 rounded-xl bg-white border border-[#D4C2EB] text-[#2B1D42] text-xs sm:text-sm font-semibold whitespace-nowrap"
            >
              تسجيل الدخول
            </Link>
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-5">
          {/* Block 1: Order Summary & Schedule (if needed) */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42]">1. ملخص الطلب</h2>
              <Link to="/order" className="text-xs font-semibold text-[#6D4C9E] hover:underline">
                تعديل السلة
              </Link>
            </div>

            {cart.length === 0 ? (
              <div className="space-y-3">
                <p className="text-xs sm:text-sm text-[#5A4E6E]">
                  سلتك فارغة حالياً. أضيفي من الخيارات المتاحة أدناه:
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {activePackages.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        addToCart({
                          key: `package_${p.id}`,
                          itemType: 'package',
                          refId: p.id,
                          name: p.name,
                          quantity: 1,
                          unitPrice: p.price!,
                          allowQuantity: false,
                          imageUrl: p.imageUrl,
                        })
                      }
                      className="p-3 rounded-xl border border-[#E9DFF5] hover:border-[#6D4C9E] text-right flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs sm:text-sm font-bold text-[#2B1D42]">{p.name}</div>
                        <div className="text-xs text-[#6D4C9E] tabular-nums">{formatPrice(p.price)}</div>
                      </div>
                      <Plus className="w-4 h-4 text-[#6D4C9E]" />
                    </button>
                  ))}
                  {activeServices.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() =>
                        addToCart({
                          key: `service_${s.id}`,
                          itemType: 'service',
                          refId: s.id,
                          name: s.name,
                          quantity: 1,
                          unitPrice: s.price!,
                          allowQuantity: s.allowQuantity,
                          maxQuantity: s.maxQuantity,
                          imageUrl: s.imageUrl,
                        })
                      }
                      className="p-3 rounded-xl border border-[#E9DFF5] hover:border-[#6D4C9E] text-right flex items-center justify-between gap-2"
                    >
                      <div>
                        <div className="text-xs sm:text-sm font-bold text-[#2B1D42]">{s.name}</div>
                        <div className="text-xs text-[#6D4C9E] tabular-nums">{formatPrice(s.price)}</div>
                      </div>
                      <Plus className="w-4 h-4 text-[#6D4C9E]" />
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-[#F4EFF9]">
                {cart.map((item) => (
                  <li key={item.key} className="py-2.5 flex items-center justify-between text-xs sm:text-sm">
                    <span className="font-semibold text-[#2B1D42]">
                      {item.name} × {item.quantity}
                    </span>
                    <span className="font-bold text-[#4C2C7A] tabular-nums">
                      {formatPrice(item.unitPrice * item.quantity)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {requiresSchedule && (
              <div className="space-y-3 pt-3 border-t border-[#F4EFF9]">
                <div>
                  <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                    تاريخ المناسبة *
                  </label>
                  <input
                    type="date"
                    min={today}
                    required
                    value={eventDate}
                    onChange={(e) => {
                      setEventDate(e.target.value);
                      setStartTime('');
                    }}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm focus:outline-none focus:border-[#6D4C9E]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                    الوقت المتاح *
                  </label>
                  {!eventDate ? (
                    <p className="text-xs text-[#6E6282] bg-[#FCFBFD] border border-[#E9DFF5] rounded-xl p-2.5">
                      اختاري التاريخ أولاً لعرض الأوقات المتاحة.
                    </p>
                  ) : dayAvailability?.isBlocked ? (
                    <div className="rounded-xl bg-red-50 border border-red-200 p-2.5 text-xs text-red-800">
                      هذا اليوم غير متاح في {CITY_LABELS[city]}. يرجى اختيار يوم آخر.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {slotStates.map(({ slot, available, reason }) => (
                        <button
                          key={slot}
                          type="button"
                          disabled={!available}
                          onClick={() => setStartTime(slot)}
                          className={`py-2 px-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 tabular-nums ${
                            !available
                              ? 'bg-gray-100 border-gray-200 text-gray-400 cursor-not-allowed line-through'
                              : startTime === slot
                                ? 'bg-[#6D4C9E] border-[#6D4C9E] text-white'
                                : 'bg-white border-[#D4C2EB] text-[#2B1D42] hover:border-[#6D4C9E]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>{slot}</span>
                          {!available && reason && <span className="text-[10px]">({reason})</span>}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Block 2: Customer Data */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4">
            <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42]">2. بيانات العميل</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  الاسم الكامل *
                </label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  رقم الجوال *
                </label>
                <input
                  type="tel"
                  required
                  dir="ltr"
                  placeholder="05XXXXXXXX"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  المدينة *
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['makkah', 'jeddah'] as CityCode[]).map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => {
                        setCity(c);
                        setSelectedCity(c);
                        setStartTime('');
                      }}
                      className={`py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 ${
                        city === c
                          ? 'border-[#6D4C9E] bg-[#6D4C9E] text-white'
                          : 'border-[#E9DFF5] bg-white text-[#2B1D42] hover:border-[#D4C2EB]'
                      }`}
                    >
                      <MapPin className="w-4 h-4" />
                      <span>{CITY_LABELS[c]}</span>
                    </button>
                  ))}
                </div>
              </div>

              {requiresHall && (
                <div className={requiresGuestInfo ? '' : 'sm:col-span-2'}>
                  <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                    اسم القاعة / الموقع *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="مثال: قاعة ليلتي / فندق ريتز كارلتون"
                    value={hallName}
                    onChange={(e) => setHallName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
                  />
                </div>
              )}

              {requiresGuestInfo && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                      عدد الحضور التقريبي
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={5000}
                      value={guestCount}
                      onChange={(e) => setGuestCount(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                      نوع المناسبة
                    </label>
                    <select
                      value={eventType}
                      onChange={(e) => setEventType(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                    >
                      {EVENT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  ملاحظات (اختياري)
                </label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="أي تفاصيل أو متطلبات خاصة..."
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>
          </section>

          {/* Block 3: Payment Method */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4">
            <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42]">3. طريقة الدفع</h2>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPaymentMethod('cash')}
                className={`p-3.5 rounded-xl border text-right ${
                  paymentMethod === 'cash'
                    ? 'border-[#6D4C9E] bg-[#F4EFF9]'
                    : 'border-[#E9DFF5] bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-xs sm:text-sm text-[#2B1D42]">
                    <Banknote className="w-4 h-4 text-[#6D4C9E]" />
                    <span>كاش</span>
                  </span>
                  {paymentMethod === 'cash' && <CheckCircle2 className="w-4 h-4 text-[#6D4C9E]" />}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPaymentMethod('bank_transfer')}
                className={`p-3.5 rounded-xl border text-right ${
                  paymentMethod === 'bank_transfer'
                    ? 'border-[#6D4C9E] bg-[#F4EFF9]'
                    : 'border-[#E9DFF5] bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-xs sm:text-sm text-[#2B1D42]">
                    <Building2 className="w-4 h-4 text-[#A67F31]" />
                    <span>تحويل بنكي</span>
                  </span>
                  {paymentMethod === 'bank_transfer' && (
                    <CheckCircle2 className="w-4 h-4 text-[#6D4C9E]" />
                  )}
                </div>
              </button>
            </div>

            {paymentMethod === 'bank_transfer' && (
              <div className="rounded-xl bg-[#FAF6EC] border border-[#C49A45]/40 p-3.5 text-xs text-[#3A2E4D] space-y-1">
                <p className="font-bold text-[#2B1D42]">
                  {depositPreview.depositRequired > 0
                    ? `بعد تأكيد الطلب، ستنتقلين لرفع إيصال تحويل العربون (${formatPrice(depositPreview.depositRequired)}).`
                    : 'بعد تأكيد الطلب، ستنتقلين لصفحة رفع إيصال التحويل البنكي.'}
                </p>
                {settings.bankName && <p>البنك المعتمد: {settings.bankName}</p>}
              </div>
            )}
          </section>
        </div>

        {/* Blocks 4 & 5: Payment Breakdown & CTA */}
        <aside className="lg:col-span-5 bg-white rounded-[22px] border border-[#E0D0F2] p-5 space-y-4 lg:sticky lg:top-24 shadow-[0_8px_24px_rgba(91,58,140,0.06)]">
          <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42] border-b border-[#F4EFF9] pb-3">
            4. ملخص الدفع
          </h2>

          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">الإجمالي</span>
              <span className="font-extrabold text-[#2B1D42] tabular-nums">
                {formatPrice(depositPreview.totalAmount || cartTotal)}
              </span>
            </div>

            {depositPreview.depositRequired > 0 && (
              <>
                <div className="flex justify-between text-[#5B3A8C] font-extrabold">
                  <span>العربون المطلوب</span>
                  <span className="text-lg tabular-nums">
                    {formatPrice(depositPreview.depositRequired)}
                  </span>
                </div>
                <div className="flex justify-between text-xs text-[#6E6282]">
                  <span>المتبقي بعد العربون</span>
                  <span className="font-bold text-[#2B1D42] tabular-nums">
                    {formatPrice(depositPreview.remainingAmount)}
                  </span>
                </div>
              </>
            )}
          </div>

          {depositPreview.configError && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 flex items-start gap-2 text-xs text-amber-900">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{depositPreview.configError}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={
              submitting ||
              !user ||
              cart.length === 0 ||
              cartHasUnavailable ||
              Boolean(depositPreview.configError)
            }
            className="w-full py-3.5 px-6 rounded-xl bg-[#6D4C9E] text-white font-extrabold text-sm sm:text-base hover:bg-[#5B3A8C] disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
          >
            {submitting ? 'جارٍ التأكيد...' : 'تأكيد الطلب'}
          </button>

          <p className="text-[11px] text-[#6E6282] text-center leading-relaxed">
            يخضع الطلب لمراجعة الإدارة وتأكيد الدفع يدوياً.
          </p>
        </aside>
      </form>
    </div>
  );
};

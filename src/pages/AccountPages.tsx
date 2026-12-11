import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  Calendar,
  CheckCircle2,
  LogOut,
  MessageCircle,
  Phone,
  User as UserIcon,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  buildWhatsappLink,
  cancelBookingByCustomer,
  fetchBookingById,
  fetchMyPackageOrders,
  fetchUserBookings,
  formatPrice,
  formatTimestamp,
  markNotificationRead,
  updateCustomerProfile,
} from '../lib/storeApi';
import {
  BOOKING_STATUS_LABELS,
  CITY_LABELS,
  DEPOSIT_STATUS_LABELS,
  ORDER_PAYMENT_STATUS_LABELS,
  PACKAGE_ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  type Booking,
  type CityCode,
  type PackageOrderRecord,
} from '../types/ertah';

export const AccountPage: React.FC = () => {
  const {
    user,
    profile,
    isAdmin,
    notifications,
    settings,
    logout,
    refreshProfile,
    showToast,
  } = useApp();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [phone, setPhone] = useState(profile?.phone || '');
  const [city, setCity] = useState<CityCode | ''>(profile?.city || '');
  const [saving, setSaving] = useState(false);

  // Phone verification code confirmation step
  const [verifyCodeSent, setVerifyCodeSent] = useState<string | null>(null);
  const [enteredCode, setEnteredCode] = useState('');

  useEffect(() => {
    if (profile) {
      setFullName(profile.fullName || '');
      setPhone(profile.phone || '');
      setCity(profile.city || '');
    }
  }, [profile]);

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-[#1E162B]">يرجى تسجيل الدخول</h1>
        <Link
          to="/login"
          className="inline-block px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
        >
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const phoneChanged = phone.trim() !== (profile?.phone || '');
      await updateCustomerProfile(user.uid, {
        fullName: fullName.trim(),
        phone: phone.trim(),
        city,
        ...(phoneChanged ? { phoneVerified: false } : {}),
      });
      await refreshProfile();
      showToast('تم حفظ بيانات الملف الشخصي');
      if (phoneChanged && phone.trim().length >= 9) {
        const code = String(Math.floor(1000 + Math.random() * 9000));
        setVerifyCodeSent(code);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyPhone = async () => {
    if (!verifyCodeSent || enteredCode.trim() !== verifyCodeSent) {
      showToast('رمز التحقق غير مطابق');
      return;
    }
    await updateCustomerProfile(user.uid, { phoneVerified: true });
    await refreshProfile();
    setVerifyCodeSent(null);
    setEnteredCode('');
    showToast('تم توثيق رقم الجوال بنجاح');
  };

  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أنا ${profile?.fullName || user.email} أرغب بالتواصل مع إدارة ارتاح.`
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1E162B]">حساب العميل</h1>
          <p className="text-sm text-[#5A4E6E]">{user.email}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/account/bookings"
            className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
          >
            حجوزاتي وطلباتي
          </Link>
          {isAdmin && (
            <Link
              to="/admin"
              className="px-4 py-2.5 rounded-xl bg-[#1E162B] text-white text-sm font-semibold"
            >
              لوحة تحكم الإدارة
            </Link>
          )}
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2.5 rounded-xl border border-[#25D366] text-[#15803D] text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <MessageCircle className="w-4 h-4" />
            <span>واتساب الإدارة</span>
          </a>
          <button
            type="button"
            onClick={async () => {
              await logout();
              navigate('/');
            }}
            className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-[#5A4E6E] text-sm font-medium inline-flex items-center gap-1.5"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-5"
        >
          <h2 className="text-lg font-bold text-[#1E162B] flex items-center gap-2">
            <UserIcon className="w-5 h-5 text-[#6D4C9E]" />
            <span>البيانات الشخصية</span>
          </h2>

          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">الاسم الكامل</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-[#1E162B]">رقم الجوال</label>
              {profile?.phoneVerified ? (
                <span className="text-xs text-[#15803D] inline-flex items-center gap-1 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>موثق</span>
                </span>
              ) : (
                <span className="text-xs text-[#A67F31]">غير موثق</span>
              )}
            </div>
            <div className="relative">
              <Phone className="w-4 h-4 text-[#6E6282] absolute right-3.5 top-3" />
              <input
                type="tel"
                dir="ltr"
                placeholder="05XXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full pr-10 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
          </div>

          {verifyCodeSent && (
            <div className="rounded-xl bg-[#FAF6EC] border border-[#C49A45]/40 p-4 space-y-3">
              <p className="text-xs text-[#3A2E4D]">
                لتوثيق رقم الجوال الجديد، أدخلي رمز التحقق:{' '}
                <strong className="tabular-nums">{verifyCodeSent}</strong>
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  dir="ltr"
                  placeholder="أدخلي الرمز"
                  value={enteredCode}
                  onChange={(e) => setEnteredCode(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-center tabular-nums"
                />
                <button
                  type="button"
                  onClick={handleVerifyPhone}
                  className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold"
                >
                  تأكيد الرقم
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">المدينة المفضلة</label>
            <select
              value={city}
              onChange={(e) => setCity(e.target.value as CityCode | '')}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm bg-white"
            >
              <option value="">اختر المدينة</option>
              <option value="makkah">مكة المكرمة</option>
              <option value="jeddah">جدة</option>
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-6 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
          </button>
        </form>

        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
          <h2 className="text-lg font-bold text-[#1E162B] flex items-center gap-2">
            <Bell className="w-5 h-5 text-[#A67F31]" />
            <span>الإشعارات والتنبيهات</span>
          </h2>
          {notifications.length === 0 ? (
            <p className="text-sm text-[#6E6282]">لا توجد إشعارات جديدة حالياً.</p>
          ) : (
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {notifications.map((n) => (
                <div
                  key={n.id}
                  onClick={() => void markNotificationRead(n.id)}
                  className={`p-3.5 rounded-xl border cursor-pointer ${
                    n.isRead
                      ? 'bg-[#FCFBFD] border-[#F4EFF9]'
                      : 'bg-[#F4EFF9]/70 border-[#D4C2EB]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[#1E162B]">{n.title}</h3>
                    {!n.isRead && <span className="text-[10px] font-semibold text-[#6D4C9E]">جديد</span>}
                  </div>
                  <p className="text-xs text-[#5A4E6E] mt-1 leading-relaxed">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export const MyBookingsPage: React.FC = () => {
  const { user } = useApp();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [packageOrders, setPackageOrders] = useState<PackageOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('all');

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const [list, myOrders] = await Promise.all([
          fetchUserBookings(user.uid),
          fetchMyPackageOrders(),
        ]);
        list.sort((a, b) => formatTimestamp(b.createdAt) - formatTimestamp(a.createdAt));
        setBookings(list);
        setPackageOrders(myOrders);
      } finally {
        setLoading(false);
      }
    })();
  }, [user]);

  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-2xl font-bold text-[#1E162B]">يرجى تسجيل الدخول لعرض حجوزاتك</h1>
        <Link
          to="/login"
          className="inline-block px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
        >
          تسجيل الدخول
        </Link>
      </div>
    );
  }

  const filtered = bookings.filter((b) =>
    statusFilter === 'all' ? true : b.status === statusFilter
  );

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#1E162B]">حجوزاتي وطلباتي</h1>
          <p className="text-sm text-[#5A4E6E]">متابعة جميع الطلبات والحجوزات وحالات الدفع الخاصة بكِ.</p>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] bg-white text-sm"
        >
          <option value="all">جميع الحالات</option>
          {Object.entries(BOOKING_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {packageOrders.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-[#1E162B]">طلبات الباقات والخدمات المباشرة</h2>
          <div className="space-y-3">
            {packageOrders.map((ord) => (
              <div
                key={ord.id}
                className="bg-white rounded-2xl border border-[#E9DFF5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="text-xs text-[#6E6282] flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#6D4C9E] tabular-nums" dir="ltr">
                      {ord.orderNumber}
                    </span>
                    <span>·</span>
                    <span>{CITY_LABELS[ord.city]}</span>
                    {ord.eventDate && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">
                          {ord.eventDate}
                          {ord.eventTime ? ` (${ord.eventTime})` : ''}
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-[#1E162B]">
                    {ord.hallName ? `${ord.hallName} — ` : ''}
                    {ord.packageName || ord.servicesItems.map((s) => s.name).join('، ')}
                  </h3>
                  <div className="text-xs text-[#5A4E6E] flex flex-wrap gap-3">
                    <span>
                      الحالة: <strong>{PACKAGE_ORDER_STATUS_LABELS[ord.status]}</strong>
                    </span>
                    <span>
                      الدفع: <strong>{ORDER_PAYMENT_STATUS_LABELS[ord.paymentStatus]}</strong>
                    </span>
                    {ord.depositRequired > 0 && (
                      <span className="text-[#5B3A8C] font-semibold">
                        العربون: {formatPrice(ord.depositRequired)} ({DEPOSIT_STATUS_LABELS[ord.depositStatus]})
                      </span>
                    )}
                    <span>طريقة الدفع: {PAYMENT_METHOD_LABELS[ord.paymentMethod]}</span>
                  </div>
                </div>

                <div className="text-left shrink-0 space-y-0.5">
                  <span className="text-base font-bold text-[#1E162B] tabular-nums block">
                    {ord.totalAmount !== null && ord.totalAmount > 0
                      ? formatPrice(ord.totalAmount)
                      : 'يُحدَّد من الإدارة'}
                  </span>
                  {ord.depositRequired > 0 && ord.totalAmount !== null && ord.totalAmount > 0 && (
                    <span className="text-[11px] text-[#6E6282] tabular-nums block">
                      المدفوع: {formatPrice(ord.paidAmount)} · المتبقي: {formatPrice(ord.remainingAmount)}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-10 text-center text-sm text-[#5A4E6E]">
          جارٍ تحميل الحجوزات...
        </div>
      ) : filtered.length === 0 && packageOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-12 text-center space-y-4">
          <Calendar className="w-10 h-10 text-[#6D4C9E] mx-auto" />
          <h2 className="text-lg font-bold text-[#1E162B]">لا توجد حجوزات مطابقة</h2>
          <Link
            to="/order"
            className="inline-block px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
          >
            تقديم طلب باقة أو خدمة
          </Link>
        </div>
      ) : filtered.length > 0 ? (
        <section className="space-y-3">
          <h2 className="text-lg font-bold text-[#1E162B]">الحجوزات الإلكترونية</h2>
          <div className="space-y-4">
            {filtered.map((b) => (
              <div
                key={b.id}
                className="bg-white rounded-2xl border border-[#E9DFF5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="text-xs text-[#6E6282] flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#6D4C9E] tabular-nums">{b.referenceNumber}</span>
                    <span>·</span>
                    <span>{CITY_LABELS[b.city]}</span>
                    {b.eventDate && (
                      <>
                        <span>·</span>
                        <span className="tabular-nums">
                          {b.eventDate}
                          {b.startTime ? ` (${b.startTime})` : ''}
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-[#1E162B]">
                    {b.hallName || b.itemsSummary.map((i) => i.name).join('، ')}
                  </h3>
                  <div className="text-xs text-[#5A4E6E] flex flex-wrap gap-3">
                    <span>الحالة: <strong>{BOOKING_STATUS_LABELS[b.status]}</strong></span>
                    <span>الدفع: <strong>{PAYMENT_STATUS_LABELS[b.paymentStatus]}</strong></span>
                    {b.depositRequired > 0 && (
                      <span className="text-[#5B3A8C] font-semibold">
                        العربون: {formatPrice(b.depositRequired)} ({DEPOSIT_STATUS_LABELS[b.depositStatus]})
                      </span>
                    )}
                    <span>الطريقة: {PAYMENT_METHOD_LABELS[b.paymentMethod]}</span>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-left">
                    <span className="text-base font-bold text-[#1E162B] tabular-nums block">
                      {formatPrice(b.totalAmount)}
                    </span>
                    {b.depositRequired > 0 && (
                      <span className="text-[11px] text-[#6E6282] tabular-nums block">
                        المتبقي: {formatPrice(b.remainingAmount)}
                      </span>
                    )}
                  </div>
                  <Link
                    to={`/account/bookings/${b.id}`}
                    className="px-4 py-2 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold hover:bg-[#E9DFF5] whitespace-nowrap"
                  >
                    تفاصيل الحجز
                  </Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
};

export const BookingDetailsPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { user, settings, showToast } = useApp();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!id || !user) {
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const data = await fetchBookingById(id);
        if (data && data.userId === user.uid) {
          setBooking(data);
        }
      } finally {
        setLoading(false);
      }
    })();
  }, [id, user]);

  if (loading) {
    return <div className="max-w-3xl mx-auto px-4 py-16 text-center text-sm">جارٍ التحميل...</div>;
  }

  if (!booking) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 text-center space-y-4">
        <h1 className="text-xl font-bold">الحجز غير موجود أو لا تملكين صلاحية عرضه</h1>
        <Link to="/account/bookings" className="text-sm font-semibold text-[#6D4C9E]">
          العودة إلى حجوزاتي
        </Link>
      </div>
    );
  }

  const canCancel = ['new', 'pending_review', 'pending_confirmation'].includes(booking.status);
  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، أستفسر عن الحجز رقم ${booking.referenceNumber}`
  );

  const handleCancel = async () => {
    if (!user) return;
    setCancelling(true);
    try {
      await cancelBookingByCustomer(booking, user.uid);
      setBooking({ ...booking, status: 'cancelled' });
      setConfirmCancel(false);
      showToast('تم إلغاء الحجز وتحديث التوفر');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <Link
        to="/account/bookings"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6D4C9E] hover:underline"
      >
        <ArrowRight className="w-4 h-4" />
        <span>العودة إلى حجوزاتي</span>
      </Link>

      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#F4EFF9] pb-5">
          <div>
            <p className="text-xs font-semibold text-[#6D4C9E] tabular-nums">
              {booking.referenceNumber}
            </p>
            <h1 className="text-2xl font-bold text-[#1E162B] mt-1">
              {booking.hallName || booking.itemsSummary.map((i) => i.name).join('، ')}
            </h1>
            <p className="text-xs text-[#5A4E6E] mt-1">
              {CITY_LABELS[booking.city]}
              {booking.hallAddress ? ` · ${booking.hallAddress}` : ''}
            </p>
          </div>
          <div className="text-right sm:text-left space-y-1 text-sm">
            <p>
              حالة الحجز: <strong className="text-[#6D4C9E]">{BOOKING_STATUS_LABELS[booking.status]}</strong>
            </p>
            <p>
              حالة الدفع: <strong>{PAYMENT_STATUS_LABELS[booking.paymentStatus]}</strong>
            </p>
            {booking.depositRequired > 0 && (
              <p>
                حالة العربون: <strong>{DEPOSIT_STATUS_LABELS[booking.depositStatus]}</strong>
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          {booking.eventDate && (
            <div className="space-y-1">
              <span className="text-xs text-[#6E6282]">التاريخ والوقت</span>
              <p className="font-semibold tabular-nums">
                {booking.eventDate}
                {booking.startTime ? ` · ${booking.startTime}` : ''}
                {booking.endTime ? ` - ${booking.endTime}` : ''}
              </p>
            </div>
          )}
          {(booking.eventType || booking.guestCount) && (
            <div className="space-y-1">
              <span className="text-xs text-[#6E6282]">المناسبة والحضور</span>
              <p className="font-semibold">
                {booking.eventType || 'مناسبة'}
                {booking.guestCount ? ` · ${booking.guestCount} ضيف` : ''}
              </p>
            </div>
          )}
          <div className="space-y-1">
            <span className="text-xs text-[#6E6282]">بيانات التواصل</span>
            <p className="font-semibold">
              {booking.customerName} · <span dir="ltr">{booking.customerPhone}</span>
            </p>
          </div>
          <div className="space-y-1">
            <span className="text-xs text-[#6E6282]">طريقة الدفع</span>
            <p className="font-semibold">{PAYMENT_METHOD_LABELS[booking.paymentMethod]}</p>
          </div>
        </div>

        <div className="border-t border-[#F4EFF9] pt-4 space-y-2">
          <h2 className="text-sm font-bold text-[#1E162B]">تفاصيل الخدمات المطلوبة</h2>
          <ul className="divide-y divide-[#F4EFF9] text-sm">
            {booking.itemsSummary.map((item, idx) => (
              <li key={idx} className="py-2 flex justify-between">
                <span>
                  {item.name} × {item.quantity}
                </span>
                <span className="font-bold tabular-nums">{formatPrice(item.lineTotal)}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between pt-3 border-t border-[#E9DFF5] text-base font-bold">
            <span>الإجمالي</span>
            <span className="text-[#6D4C9E] tabular-nums">{formatPrice(booking.totalAmount)}</span>
          </div>
          {booking.depositRequired > 0 && (
            <div className="space-y-1 pt-2 text-xs sm:text-sm text-[#5A4E6E]">
              <div className="flex justify-between">
                <span>العربون المطلوب</span>
                <span className="font-bold text-[#5B3A8C] tabular-nums">
                  {formatPrice(booking.depositRequired)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>المبلغ المدفوع المؤكد</span>
                <span className="font-bold text-[#15803D] tabular-nums">
                  {formatPrice(booking.paidAmount)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>المتبقي</span>
                <span className="font-bold text-[#1E162B] tabular-nums">
                  {formatPrice(booking.remainingAmount)}
                </span>
              </div>
            </div>
          )}
        </div>

        {booking.adminNotes && (
          <div className="rounded-xl bg-[#F4EFF9] p-4 text-xs text-[#3A2E4D]">
            <strong>ملاحظة الإدارة:</strong> {booking.adminNotes}
          </div>
        )}

        <div className="flex flex-wrap gap-3 pt-2">
          {booking.paymentMethod === 'bank_transfer' &&
            (booking.paymentStatus === 'unpaid' ||
              booking.paymentStatus === 'awaiting_deposit' ||
              booking.paymentStatus === 'rejected') &&
            booking.status !== 'cancelled' && (
              <Link
                to={`/checkout/transfer/${booking.id}`}
                className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
              >
                {booking.depositStatus === 'rejected'
                  ? 'إعادة رفع إيصال التحويل البنكي'
                  : 'رفع إيصال التحويل البنكي'}
              </Link>
            )}

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="px-5 py-2.5 rounded-xl border border-[#25D366] text-[#15803D] text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <MessageCircle className="w-4 h-4" />
            <span>التواصل عبر واتساب</span>
          </a>

          {canCancel && !confirmCancel && (
            <button
              type="button"
              onClick={() => setConfirmCancel(true)}
              className="px-5 py-2.5 rounded-xl border border-red-200 text-red-700 text-sm font-semibold hover:bg-red-50"
            >
              إلغاء الحجز
            </button>
          )}
        </div>

        {confirmCancel && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-red-900 font-medium">
              هل أنت متأكدة من رغبتك في إلغاء هذا الحجز وفق سياسة الإلغاء؟
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={cancelling}
                onClick={handleCancel}
                className="px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold"
              >
                {cancelling ? 'جارٍ الإلغاء...' : 'تأكيد الإلغاء'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(false)}
                className="px-4 py-2 rounded-lg bg-white border border-gray-200 text-xs font-semibold"
              >
                تراجع
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

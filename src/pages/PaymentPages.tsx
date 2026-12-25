import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Banknote,
  Building2,
  CheckCircle2,
  Upload,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  buildWhatsappLink,
  compressImageToDataUrl,
  fetchBookingById,
  fetchPaymentForBooking,
  formatPrice,
  submitBankTransferReceipt,
} from '../lib/storeApi';
import { initSupabaseClient } from '../lib/supabase';
import {
  BOOKING_STATUS_LABELS,
  CITY_LABELS,
  DEPOSIT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  type Booking,
  type StoreBankDetails,
} from '../types/ertah';

export const PaymentSelectPage: React.FC = () => {
  const { settings } = useApp();
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 space-y-6">
      <h1 className="text-3xl font-bold text-[#1E162B]">طرق الدفع المعتمدة في ارتاح</h1>
      <p className="text-sm text-[#5A4E6E]">
        حرصاً على وضوح التعاملات، نعتمد في متجر ارتاح طريقتين فقط للدفع، ويمكن اختيار الطريقة المناسبة أثناء إتمام الحجز:
      </p>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-3">
          <div className="w-11 h-11 rounded-xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center">
            <Banknote className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-bold text-[#1E162B]">1. الدفع النقدي (كاش)</h2>
          <p className="text-sm text-[#5A4E6E] leading-relaxed">
            يتم سداد المبلغ نقداً عند تقديم الخدمة أو وفق الاتفاق المباشر مع الإدارة، ويسجل المدير حالة الدفع كـ «مدفوع» فور استلام المبلغ.
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-3">
          <div className="w-11 h-11 rounded-xl bg-[#FAF6EC] text-[#A67F31] flex items-center justify-center">
            <Building2 className="w-5 h-5" />
          </div>
          <h2 className="text-lg font-bold text-[#1E162B]">2. التحويل البنكي</h2>
          <p className="text-sm text-[#5A4E6E] leading-relaxed">
            يُحوَّل المبلغ إلى حساب المتجر الرسمي ثم تُرفع صورة إيصال التحويل من صفحة الطلب للمراجعة والاعتماد الإداري.
          </p>
          <div className="pt-2 border-t border-[#F4EFF9] text-xs space-y-1 text-[#3A2E4D]">
            {settings.bankName ? (
              <>
                <p>البنك: {settings.bankName}</p>
                {settings.bankAccountName && <p>صاحب الحساب: {settings.bankAccountName}</p>}
                {settings.bankAccountNumber && (
                  <p>
                    رقم الحساب: <span dir="ltr">{settings.bankAccountNumber}</span>
                  </p>
                )}
                {settings.bankIban && (
                  <p>
                    الآيبان: <span dir="ltr">{settings.bankIban}</span>
                  </p>
                )}
              </>
            ) : (
              <p className="text-[#5A4E6E] leading-relaxed">
                تُعرض بيانات الحساب البنكي والآيبان للعميل مباشرة فور تأكيد إرسال الطلب أو الحجز بطريقة التحويل البنكي.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex gap-3">
        <Link
          to="/order"
          className="px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
        >
          الانتقال لإتمام الحجز
        </Link>
        <Link
          to="/account/bookings"
          className="px-6 py-3 rounded-xl border border-[#D4C2EB] text-[#1E162B] text-sm font-semibold"
        >
          متابعة حجوزاتي
        </Link>
      </div>
    </div>
  );
};

export const TransferUploadPage: React.FC = () => {
  const { bookingId } = useParams<{ bookingId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { user, settings, showToast } = useApp();

  const state = (location.state || {}) as {
    paymentId?: string;
    referenceNumber?: string;
    totalAmount?: number;
    depositRequired?: number;
  };

  const [booking, setBooking] = useState<Booking | null>(null);
  const [bankName, setBankName] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [paymentId, setPaymentId] = useState(state.paymentId || '');
  const [storeBank, setStoreBank] = useState<StoreBankDetails | null>(null);

  useEffect(() => {
    if (!bookingId || !user) {
      setLoading(false);
      return;
    }
    void (async () => {
      try {
        const supabase = await initSupabaseClient();
        const [foundBooking, foundPayment, bankRpc] = await Promise.all([
          fetchBookingById(bookingId),
          state.paymentId ? Promise.resolve(null) : fetchPaymentForBooking(bookingId),
          supabase
            ? supabase.rpc('get_bank_transfer_details', { p_booking_id: bookingId })
            : Promise.resolve({ data: null }),
        ]);
        if (foundBooking) setBooking(foundBooking);
        if (foundPayment?.id) setPaymentId(foundPayment.id);
        if (bankRpc?.data && typeof bankRpc.data === 'object') {
          const b = bankRpc.data as Record<string, string>;
          setStoreBank({
            bankName: b.bank_name || '',
            bankAccountName: b.bank_account_name || '',
            bankAccountNumber: b.bank_account_number || '',
            bankIban: b.bank_iban || '',
          });
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    })();
  }, [bookingId, user, state.paymentId]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      setReceiptDataUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل صورة الإيصال');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !bookingId) return;
    if (!receiptDataUrl) {
      setErrorMsg('يرجى إرفاق صورة إيصال التحويل البنكي أولاً.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await submitBankTransferReceipt({
        bookingId,
        paymentId: paymentId || state.paymentId || bookingId,
        userId: user.uid,
        referenceNumber: booking?.referenceNumber || state.referenceNumber || bookingId,
        bankName: bankName || settings.bankName || '',
        accountHolder,
        transferRef,
        receiptDataUrl,
      });
      showToast('تم استلام إيصال التحويل بنجاح وبانتظار مراجعة الإدارة');
      navigate(`/checkout/success/${bookingId}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء رفع الإيصال');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center text-sm text-[#5A4E6E]">
        جارٍ تحميل بيانات الطلب...
      </div>
    );
  }

  const effectiveTotal = booking?.totalAmount ?? state.totalAmount ?? 0;
  const effectiveDeposit = booking?.depositRequired ?? state.depositRequired ?? 0;
  const hasDeposit = effectiveDeposit > 0;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold text-[#1E162B]">
          {hasDeposit ? 'رفع إيصال تحويل العربون' : 'رفع إيصال التحويل البنكي'}
        </h1>
        <p className="text-sm text-[#5A4E6E]">
          رقم الطلب المرجعي:{' '}
          <span className="font-bold text-[#1E162B] tabular-nums">
            {booking?.referenceNumber || state.referenceNumber || bookingId}
          </span>
        </p>
        {effectiveTotal > 0 && (
          <div className="rounded-xl bg-[#FAF7FE] border border-[#E6D9F5] p-3.5 text-xs sm:text-sm space-y-1">
            {hasDeposit ? (
              <>
                <div className="flex justify-between">
                  <span className="text-[#5A4E6E]">العربون المطلوب للتحويل:</span>
                  <span className="font-extrabold text-[#5B3A8C] tabular-nums">
                    {formatPrice(effectiveDeposit)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5A4E6E]">إجمالي الطلب:</span>
                  <span className="font-bold text-[#2B1D42] tabular-nums">
                    {formatPrice(effectiveTotal)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5A4E6E]">المتبقي بعد العربون:</span>
                  <span className="font-bold text-[#2B1D42] tabular-nums">
                    {formatPrice(booking?.remainingAmount ?? Math.max(0, effectiveTotal - effectiveDeposit))}
                  </span>
                </div>
              </>
            ) : (
              <div className="flex justify-between">
                <span className="text-[#5A4E6E]">المبلغ المستحق:</span>
                <span className="font-extrabold text-[#6D4C9E] tabular-nums">
                  {formatPrice(effectiveTotal)}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {booking?.depositStatus === 'rejected' && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs sm:text-sm text-red-800 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>تم رفض الإيصال السابق من الإدارة — يمكنك إرفاق إيصال تحويل جديد الآن للمراجعة.</span>
        </div>
      )}

      <div className="rounded-2xl bg-[#FAF6EC] border border-[#C49A45]/40 p-5 space-y-2 text-sm text-[#3A2E4D]">
        <h2 className="font-bold text-[#1E162B]">بيانات التحويل المعتمدة</h2>
        {storeBank?.bankName || settings.bankName ? (
          <>
            <p>اسم البنك: {storeBank?.bankName || settings.bankName}</p>
            {(storeBank?.bankAccountName || settings.bankAccountName) && (
              <p>اسم صاحب الحساب: {storeBank?.bankAccountName || settings.bankAccountName}</p>
            )}
            {(storeBank?.bankAccountNumber || settings.bankAccountNumber) && (
              <p>
                رقم الحساب:{' '}
                <span dir="ltr" className="font-semibold tabular-nums">
                  {storeBank?.bankAccountNumber || settings.bankAccountNumber}
                </span>
              </p>
            )}
            {(storeBank?.bankIban || settings.bankIban) && (
              <p>
                رقم الآيبان (IBAN):{' '}
                <span dir="ltr" className="font-semibold tabular-nums">
                  {storeBank?.bankIban || settings.bankIban}
                </span>
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-[#5A4E6E]">
            لا تتوفر بيانات بنكية معروضة لهذا الحجز حالياً، يرجى التواصل مع الإدارة عبر واتساب للتأكيد.
          </p>
        )}
      </div>

      <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              اسم البنك المحوَّل منه
            </label>
            <input
              type="text"
              required
              placeholder="مثال: مصرف الراجحي / البنك الأهلي"
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
              اسم المحوِّل
            </label>
            <input
              type="text"
              required
              placeholder="الاسم الظاهر في الحوالة"
              value={accountHolder}
              onChange={(e) => setAccountHolder(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E162B] mb-1.5">
            رقم العملية / المرجع البنكي (اختياري)
          </label>
          <input
            type="text"
            dir="ltr"
            value={transferRef}
            onChange={(e) => setTransferRef(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#1E162B] mb-2">
            صورة إيصال التحويل البنكي *
          </label>
          <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#D4C2EB] rounded-2xl p-6 cursor-pointer hover:bg-[#FCFBFD]">
            <Upload className="w-7 h-7 text-[#6D4C9E] mb-2" />
            <span className="text-sm font-medium text-[#1E162B]">اضغطي لاختيار صورة الإيصال</span>
            <span className="text-xs text-[#6E6282] mt-1">PNG, JPG أو WebP</span>
            <input type="file" accept="image/*" onChange={handleFileChange} className="hidden" />
          </label>

          {receiptDataUrl && (
            <div className="mt-4 space-y-2">
              <p className="text-xs font-semibold text-[#15803D]">معاينة الإيصال المرفق:</p>
              <img loading="lazy" decoding="async"
                src={receiptDataUrl}
                alt="معاينة إيصال التحويل"
                className="max-h-64 rounded-xl border border-[#E9DFF5]"
              />
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-red-50 border border-red-200 p-3 flex items-start gap-2 text-xs text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 py-3 px-5 rounded-xl bg-[#6D4C9E] text-white font-semibold text-sm hover:bg-[#5B3A8C] disabled:opacity-50"
          >
            {submitting ? 'جارٍ الإرسال الآمن...' : 'إرسال الإيصال للمراجعة'}
          </button>
          <Link
            to={`/checkout/success/${bookingId}`}
            className="py-3 px-5 rounded-xl border border-[#D4C2EB] text-sm font-medium text-[#5A4E6E]"
          >
            الرفع لاحقاً
          </Link>
        </div>
        <p className="text-xs text-[#6E6282]">
          ملاحظة: لا يُعتمد التحويل تلقائياً بمجرد رفع الصورة، بل ينتقل إلى حالة «بانتظار التحقق» حتى مراجعته من الإدارة.
        </p>
      </form>
    </div>
  );
};

export const BookingSuccessPage: React.FC = () => {
  const { bookingId } = useParams<{ bookingId: string }>();
  const { user, settings } = useApp();
  const [booking, setBooking] = useState<Booking | null>(null);

  useEffect(() => {
    if (!bookingId || !user) return;
    void (async () => {
      try {
        const found = await fetchBookingById(bookingId);
        if (found) setBooking(found);
      } catch (err) {
        console.error(err);
      }
    })();
  }, [bookingId, user]);

  const whatsappHref = buildWhatsappLink(
    settings.whatsapp || '0569035974',
    `السلام عليكم، قمت بإرسال طلب حجز في ارتاح برقم مرجعي: ${booking?.referenceNumber || bookingId}`
  );

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
      <div className="bg-white rounded-3xl border border-[#E9DFF5] p-8 sm:p-10 text-center space-y-6">
        <div className="w-16 h-16 rounded-2xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-9 h-9" />
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold text-[#1E162B]">
            تم استلام طلب حجزك بنجاح
          </h1>
          <p className="text-sm text-[#5A4E6E]">
            طلبك الآن بانتظار مراجعة وموافقة الإدارة. يمكنك متابعة حالته في أي وقت من صفحة حجوزاتي.
          </p>
        </div>

        {booking && (
          <div className="bg-[#FCFBFD] rounded-2xl border border-[#E9DFF5] p-6 text-right space-y-3 text-sm">
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">الرقم المرجعي للحجز</span>
              <span className="font-bold text-[#6D4C9E] tabular-nums">{booking.referenceNumber}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">المدينة</span>
              <span className="font-semibold">{CITY_LABELS[booking.city]}</span>
            </div>
            {booking.eventDate && (
              <div className="flex justify-between">
                <span className="text-[#5A4E6E]">تاريخ ووقت المناسبة</span>
                <span className="font-semibold tabular-nums">
                  {booking.eventDate}
                  {booking.startTime ? ` · ${booking.startTime}` : ''}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">حالة الحجز</span>
              <span className="font-semibold">{BOOKING_STATUS_LABELS[booking.status]}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">طريقة الدفع</span>
              <span className="font-semibold">{PAYMENT_METHOD_LABELS[booking.paymentMethod]}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#5A4E6E]">حالة الدفع</span>
              <span className="font-semibold">{PAYMENT_STATUS_LABELS[booking.paymentStatus]}</span>
            </div>
            {booking.depositRequired > 0 && (
              <div className="flex justify-between">
                <span className="text-[#5A4E6E]">حالة العربون</span>
                <span className="font-semibold">{DEPOSIT_STATUS_LABELS[booking.depositStatus]}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-[#E9DFF5]">
              <span className="font-bold text-[#1E162B]">الإجمالي</span>
              <span className="font-bold text-[#1E162B] tabular-nums">
                {formatPrice(booking.totalAmount)}
              </span>
            </div>
            {booking.depositRequired > 0 && (
              <>
                <div className="flex justify-between text-[#5B3A8C] font-bold">
                  <span>العربون المطلوب</span>
                  <span className="tabular-nums">{formatPrice(booking.depositRequired)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5A4E6E]">المدفوع المؤكد</span>
                  <span className="font-semibold text-[#15803D] tabular-nums">
                    {formatPrice(booking.paidAmount)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#5A4E6E]">المتبقي</span>
                  <span className="font-bold tabular-nums">{formatPrice(booking.remainingAmount)}</span>
                </div>
              </>
            )}
          </div>
        )}

        <div className="flex flex-wrap justify-center gap-3 pt-2">
          <Link
            to="/account/bookings"
            className="px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C] whitespace-nowrap"
          >
            متابعة حجوزاتي
          </Link>
          {booking?.paymentMethod === 'bank_transfer' &&
            (booking.paymentStatus === 'unpaid' ||
              booking.paymentStatus === 'awaiting_deposit' ||
              booking.paymentStatus === 'rejected') && (
              <Link
                to={`/checkout/transfer/${booking.id}`}
                className="px-6 py-3 rounded-xl bg-[#FAF6EC] border border-[#C49A45] text-[#1E162B] text-sm font-semibold whitespace-nowrap"
              >
                {booking.depositStatus === 'rejected'
                  ? 'إعادة رفع إيصال التحويل'
                  : 'رفع إيصال التحويل الآن'}
              </Link>
            )}
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="px-6 py-3 rounded-xl border border-[#25D366] text-[#15803D] text-sm font-semibold"
          >
            تواصل مع الإدارة عبر واتساب
          </a>
        </div>
      </div>
    </div>
  );
};

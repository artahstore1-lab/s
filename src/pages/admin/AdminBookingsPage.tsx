import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Printer, Search, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminProcessOrderPayment,
  adminUpdateBooking,
  fetchAllBookings,
  fetchAllStaff,
  fetchOrderPaymentsLedger,
  formatPrice,
} from '../../lib/storeApi';
import {
  BOOKING_STATUS_LABELS,
  CITY_LABELS,
  DEPOSIT_STATUS_LABELS,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  TIME_SLOTS,
  type Booking,
  type BookingStatus,
  type PaymentMethod,
  type PaymentRecord,
  type StaffMember,
} from '../../types/ertah';

export const AdminBookingsPage: React.FC = () => {
  const { user, showToast } = useApp();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');

  const [selected, setSelected] = useState<Booking | null>(null);
  const [editStatus, setEditStatus] = useState<BookingStatus>('new');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editStaffIds, setEditStaffIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [ledgerPayments, setLedgerPayments] = useState<PaymentRecord[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [payActionMethod, setPayActionMethod] = useState<PaymentMethod>('cash');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payActionNote, setPayActionNote] = useState('');
  const [processingPayAction, setProcessingPayAction] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [b, s] = await Promise.all([fetchAllBookings(), fetchAllStaff()]);
      setBookings(b);
      setStaff(s);
    } catch (err) {
      console.error('Admin bookings load error:', err);
    }
  }, []);

  useEffect(() => {
    void loadData();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-bookings-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'staff' }, () => {
          void loadData();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadData]);

  const filtered = useMemo(() => {
    return bookings.filter((b) => {
      if (cityFilter !== 'all' && b.city !== cityFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (dateFilter && b.eventDate !== dateFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const match =
          b.referenceNumber.toLowerCase().includes(q) ||
          b.customerName.toLowerCase().includes(q) ||
          b.customerPhone.includes(q) ||
          b.hallName.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [bookings, cityFilter, statusFilter, dateFilter, searchTerm]);

  const openModal = (b: Booking) => {
    setSelected(b);
    setEditStatus(b.status);
    setEditDate(b.eventDate);
    setEditTime(b.startTime);
    setEditNotes(b.adminNotes || '');
    setEditStaffIds(b.assignedStaffIds || []);
    setPayActionMethod(b.paymentMethod);
    setPayAmountInput(b.remainingAmount > 0 ? String(b.remainingAmount) : '');
    setPayActionNote('');
    setLoadingLedger(true);
    void fetchOrderPaymentsLedger('booking', b.id)
      .then(setLedgerPayments)
      .finally(() => setLoadingLedger(false));
  };

  const handleDepositOrLedgerAction = async (
    action: 'confirm_deposit' | 'reject_receipt' | 'record_payment' | 'refund_deposit'
  ) => {
    if (!selected) return;
    setProcessingPayAction(true);
    try {
      let amountNum: number | undefined;
      if (action === 'record_payment') {
        const parsed = Number(payAmountInput);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          showToast('يرجى إدخال مبلغ دفعة صالح أكبر من صفر.');
          setProcessingPayAction(false);
          return;
        }
        amountNum = parsed;
      }

      const res = await adminProcessOrderPayment({
        targetType: 'booking',
        targetId: selected.id,
        action,
        method: payActionMethod,
        amount: amountNum,
        notes: payActionNote.trim(),
      });

      if (res.booking) {
        setBookings((prev) => prev.map((b) => (b.id === res.booking!.id ? res.booking! : b)));
        setSelected(res.booking);
        setPayAmountInput(res.booking.remainingAmount > 0 ? String(res.booking.remainingAmount) : '');
      }
      setLedgerPayments(res.payments);
      setPayActionNote('');

      const msgMap = {
        confirm_deposit: 'تم تأكيد استلام العربون وتحديث المتبقي',
        reject_receipt: 'تم رفض إيصال التحويل ويمكن للعميل إعادة الرفع',
        record_payment: 'تم تسجيل الدفعة المالية وتحديث الرصيد المتبقي',
        refund_deposit: 'تم تسجيل استرداد العربون في سجل الدفعات',
      };
      showToast(msgMap[action]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنفيذ العملية المالية');
    } finally {
      setProcessingPayAction(false);
    }
  };

  const handleSave = async (overrideStatus?: BookingStatus) => {
    if (!selected || !user) return;
    setSaving(true);
    try {
      const finalStatus = overrideStatus || editStatus;
      await adminUpdateBooking(
        selected,
        {
          status: finalStatus,
          eventDate: editDate,
          startTime: editTime,
          adminNotes: editNotes,
          assignedStaffIds: editStaffIds,
        },
        user.uid,
        user.email || 'admin'
      );
      await loadData();
      showToast('تم تحديث بيانات الحجز وإشعار العميل');
      setSelected(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحديث بيانات الحجز');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة الحجوزات</h1>
          <p className="text-sm text-[#5A4E6E]">
            مراجعة الطلبات، قبول أو رفض الحجز، تعديل المواعيد، وتعيين الموظفات.
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        <div className="relative">
          <Search className="w-4 h-4 text-[#6E6282] absolute right-3 top-3" />
          <input
            type="text"
            placeholder="بحث برقم الحجز، الاسم، أو الجوال..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
          />
        </div>
        <select
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
        >
          <option value="all">كل المدن (مكة وجدة)</option>
          <option value="makkah">مكة المكرمة</option>
          <option value="jeddah">جدة</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
        >
          <option value="all">جميع الحالات</option>
          {Object.entries(BOOKING_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
        />
      </div>

      {/* Bookings Table */}
      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-x-auto no-print">
        <table className="w-full text-right text-sm">
          <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
            <tr>
              <th className="py-3 px-4">رقم الحجز</th>
              <th className="py-3 px-4">العميل</th>
              <th className="py-3 px-4">المدينة</th>
              <th className="py-3 px-4">الموعد</th>
              <th className="py-3 px-4">الإجمالي</th>
              <th className="py-3 px-4">الدفع</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4">إجراء</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F4EFF9]">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-[#6E6282]">
                  لا توجد حجوزات مطابقة حالياً.
                </td>
              </tr>
            ) : (
              filtered.map((b) => (
                <tr key={b.id} className="hover:bg-[#FCFBFD]">
                  <td className="py-3 px-4 font-bold text-[#6D4C9E] tabular-nums">
                    {b.referenceNumber}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-[#1E162B]">{b.customerName}</div>
                    <div className="text-xs text-[#6E6282]" dir="ltr">
                      {b.customerPhone}
                    </div>
                  </td>
                  <td className="py-3 px-4">{CITY_LABELS[b.city]}</td>
                  <td className="py-3 px-4 tabular-nums">
                    <div>{b.eventDate}</div>
                    <div className="text-xs text-[#6E6282]">{b.startTime}</div>
                  </td>
                  <td className="py-3 px-4 font-bold tabular-nums">
                    <div>{formatPrice(b.totalAmount)}</div>
                    {b.depositRequired > 0 && (
                      <div className="text-[11px] font-medium text-[#5B3A8C]">
                        عربون: {formatPrice(b.depositRequired)} · متبقي: {formatPrice(b.remainingAmount)}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <div>{PAYMENT_METHOD_LABELS[b.paymentMethod]}</div>
                    <div className="font-semibold text-[#6D4C9E]">
                      {PAYMENT_STATUS_LABELS[b.paymentStatus]}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-semibold">{BOOKING_STATUS_LABELS[b.status]}</td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => openModal(b)}
                      className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold hover:bg-[#E9DFF5]"
                    >
                      إدارة الحجز
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Booking Details & Edit Modal / Print Sheet */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#E9DFF5] max-w-3xl w-full p-6 sm:p-8 space-y-6 my-8">
            <div className="flex items-center justify-between border-b border-[#F4EFF9] pb-4">
              <div>
                <p className="text-xs font-bold text-[#6D4C9E] tabular-nums">
                  {selected.referenceNumber}
                </p>
                <h2 className="text-xl font-bold text-[#1E162B]">
                  تفاصيل الحجز — {selected.customerName}
                </h2>
              </div>
              <div className="flex items-center gap-2 no-print">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Printer className="w-4 h-4" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="p-2 rounded-xl hover:bg-[#F4EFF9]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-xs text-[#6E6282]">المدينة والقاعة</span>
                <p className="font-semibold">
                  {CITY_LABELS[selected.city]} · {selected.hallName}
                </p>
                <p className="text-xs text-[#5A4E6E]">{selected.hallAddress}</p>
              </div>
              <div>
                <span className="text-xs text-[#6E6282]">بيانات التواصل والمناسبة</span>
                <p className="font-semibold">
                  <span dir="ltr">{selected.customerPhone}</span> · {selected.eventType} ({selected.guestCount} ضيف)
                </p>
                {selected.notes && (
                  <p className="text-xs text-[#5A4E6E]">ملاحظة العميل: {selected.notes}</p>
                )}
              </div>
            </div>

            <div className="bg-[#FCFBFD] rounded-2xl border border-[#E9DFF5] p-4 space-y-2 text-sm">
              <p className="text-xs font-bold text-[#1E162B]">العناصر المطلوبة</p>
              {selected.itemsSummary.map((item, idx) => (
                <div key={idx} className="flex justify-between">
                  <span>
                    {item.name} × {item.quantity}
                  </span>
                  <span className="font-bold tabular-nums">{formatPrice(item.lineTotal)}</span>
                </div>
              ))}
              <div className="flex justify-between pt-2 border-t border-[#E9DFF5] font-bold">
                <span>الإجمالي</span>
                <span className="text-[#6D4C9E] tabular-nums">{formatPrice(selected.totalAmount)}</span>
              </div>
            </div>

            {/* Deposit & Payments Ledger Controls */}
            <div className="rounded-2xl border border-[#D4C2EB] bg-[#FAF7FE] p-4 space-y-3 no-print">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-extrabold text-[#4C2C7A]">العربون وسجل الدفعات</p>
                <span className="text-xs font-bold text-[#5B3A8C]">
                  {DEPOSIT_STATUS_LABELS[selected.depositStatus]}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2">
                  <span className="text-[#6E6282]">الإجمالي:</span>{' '}
                  <strong className="tabular-nums">{formatPrice(selected.totalAmount)}</strong>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2">
                  <span className="text-[#6E6282]">العربون:</span>{' '}
                  <strong className="text-[#5B3A8C] tabular-nums">{formatPrice(selected.depositRequired)}</strong>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2">
                  <span className="text-[#6E6282]">المدفوع:</span>{' '}
                  <strong className="text-[#15803D] tabular-nums">{formatPrice(selected.paidAmount)}</strong>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2">
                  <span className="text-[#6E6282]">المتبقي:</span>{' '}
                  <strong className="text-[#946818] tabular-nums">{formatPrice(selected.remainingAmount)}</strong>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-[#E9DFF5] p-3 space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <select
                    value={payActionMethod}
                    onChange={(e) => setPayActionMethod(e.target.value as PaymentMethod)}
                    className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                  >
                    <option value="cash">كاش</option>
                    <option value="bank_transfer">تحويل بنكي</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, selected.remainingAmount)}
                    step="any"
                    placeholder="مبلغ الدفعة (ر.س)"
                    value={payAmountInput}
                    onChange={(e) => setPayAmountInput(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs tabular-nums"
                  />
                  <input
                    type="text"
                    placeholder="ملاحظة / سبب (اختياري)"
                    value={payActionNote}
                    onChange={(e) => setPayActionNote(e.target.value)}
                    className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.depositRequired > 0 &&
                    selected.depositStatus !== 'deposit_confirmed' &&
                    selected.depositStatus !== 'refunded' &&
                    selected.paidAmount < selected.depositRequired && (
                      <button
                        type="button"
                        disabled={processingPayAction}
                        onClick={() => void handleDepositOrLedgerAction('confirm_deposit')}
                        className="px-3.5 py-2 rounded-xl bg-[#15803D] text-white text-xs font-bold hover:brightness-95 disabled:opacity-50 whitespace-nowrap"
                      >
                        تأكيد العربون ({formatPrice(selected.depositRequired)})
                      </button>
                    )}
                  {selected.paymentMethod === 'bank_transfer' &&
                    selected.depositStatus !== 'deposit_confirmed' &&
                    selected.depositStatus !== 'rejected' && (
                      <button
                        type="button"
                        disabled={processingPayAction}
                        onClick={() => void handleDepositOrLedgerAction('reject_receipt')}
                        className="px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-bold hover:bg-red-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        رفض الإيصال
                      </button>
                    )}
                  {selected.remainingAmount > 0 && (
                    <button
                      type="button"
                      disabled={processingPayAction}
                      onClick={() => void handleDepositOrLedgerAction('record_payment')}
                      className="px-3.5 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold hover:bg-[#5B3A8C] disabled:opacity-50 whitespace-nowrap"
                    >
                      تسجيل الدفعة المتبقية / دفعة جديدة
                    </button>
                  )}
                  {selected.depositRequired > 0 &&
                    (selected.depositStatus === 'deposit_confirmed' || selected.paidAmount > 0) && (
                      <button
                        type="button"
                        disabled={processingPayAction}
                        onClick={() => void handleDepositOrLedgerAction('refund_deposit')}
                        className="px-3.5 py-2 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 text-xs font-bold hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                      >
                        استرداد العربون
                      </button>
                    )}
                </div>
              </div>

              {loadingLedger ? (
                <p className="text-xs text-[#6E6282]">جارٍ تحميل سجل الدفعات...</p>
              ) : ledgerPayments.length > 0 ? (
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {ledgerPayments.map((lp) => (
                    <div
                      key={lp.id}
                      className="bg-white rounded-xl border border-[#E9DFF5] px-3 py-1.5 text-xs flex justify-between gap-2"
                    >
                      <span>
                        <strong>{PAYMENT_KIND_LABELS[lp.paymentKind] || lp.paymentKind}</strong> ·{' '}
                        {PAYMENT_METHOD_LABELS[lp.method]} · {PAYMENT_STATUS_LABELS[lp.status] || lp.status}
                      </span>
                      <span className="font-bold tabular-nums">{formatPrice(lp.amount)}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 no-print">
              <div>
                <label className="block text-xs font-semibold mb-1">حالة الحجز</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as BookingStatus)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  {Object.entries(BOOKING_STATUS_LABELS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">تاريخ المناسبة</label>
                <input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">وقت البداية</label>
                <select
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  {TIME_SLOTS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {staff.length > 0 && (
              <div className="space-y-2 no-print">
                <label className="block text-xs font-semibold">تعيين الموظفات / المنسقات</label>
                <div className="flex flex-wrap gap-2">
                  {staff.map((m) => {
                    const checked = editStaffIds.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          setEditStaffIds((prev) =>
                            checked ? prev.filter((id) => id !== m.id) : [...prev, m.id]
                          )
                        }
                        className={`px-3 py-1.5 rounded-xl border text-xs font-medium ${
                          checked
                            ? 'bg-[#6D4C9E] border-[#6D4C9E] text-white'
                            : 'bg-white border-[#D4C2EB] text-[#1E162B]'
                        }`}
                      >
                        {m.name} ({m.role})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="no-print">
              <label className="block text-xs font-semibold mb-1">ملاحظات إدارية للعميل والفريق</label>
              <textarea
                rows={2}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-2 no-print">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('confirmed')}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                قبول وتأكيد الحجز
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold hover:bg-[#5B3A8C]"
              >
                حفظ التعديلات
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave('cancelled')}
                className="px-4 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                رفض / إلغاء الحجز
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

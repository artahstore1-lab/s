import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Eye, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminFetchPackageOrders,
  adminProcessOrderPayment,
  adminRecordCashPayment,
  adminReviewBankTransfer,
  fetchAllBankTransfers,
  fetchAllBookings,
  fetchAllPayments,
  formatPrice,
  getSignedReceiptUrl,
} from '../../lib/storeApi';
import {
  DEPOSIT_STATUS_LABELS,
  ORDER_PAYMENT_STATUS_LABELS,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  type BankTransferRecord,
  type Booking,
  type PackageOrderRecord,
  type PaymentRecord,
} from '../../types/ertah';

export const AdminPaymentsPage: React.FC = () => {
  const { user, showToast } = useApp();
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [transfers, setTransfers] = useState<BankTransferRecord[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [packageOrders, setPackageOrders] = useState<PackageOrderRecord[]>([]);
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedTransfer, setSelectedTransfer] = useState<BankTransferRecord | null>(null);
  const [selectedOrderReceipt, setSelectedOrderReceipt] = useState<PackageOrderRecord | null>(null);
  const [receiptSignedUrl, setReceiptSignedUrl] = useState('');
  const [orderReceiptUrl, setOrderReceiptUrl] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [orderReviewNotes, setOrderReviewNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    const [pRes, tRes, bRes, oRes] = await Promise.allSettled([
      fetchAllPayments(),
      fetchAllBankTransfers(),
      fetchAllBookings(),
      adminFetchPackageOrders(),
    ]);
    if (pRes.status === 'fulfilled') setPayments(pRes.value);
    if (tRes.status === 'fulfilled') setTransfers(tRes.value);
    if (bRes.status === 'fulfilled') setBookings(bRes.value);
    if (oRes.status === 'fulfilled') setPackageOrders(oRes.value);
  }, []);

  useEffect(() => {
    void loadData();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-payments-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bank_transfers' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'package_orders' }, () => {
          void loadData();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadData]);

  useEffect(() => {
    if (!selectedTransfer) {
      setReceiptSignedUrl('');
      return;
    }
    void getSignedReceiptUrl(selectedTransfer.receiptDataUrl).then(setReceiptSignedUrl);
  }, [selectedTransfer]);

  useEffect(() => {
    if (!selectedOrderReceipt?.receiptPath) {
      setOrderReceiptUrl('');
      return;
    }
    void getSignedReceiptUrl(selectedOrderReceipt.receiptPath).then(setOrderReceiptUrl);
  }, [selectedOrderReceipt]);

  const filteredPayments = useMemo(() => {
    return payments.filter((p) => {
      if (methodFilter !== 'all' && p.method !== methodFilter) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      return true;
    });
  }, [payments, methodFilter, statusFilter]);

  const filteredPackageOrders = useMemo(() => {
    return packageOrders.filter((o) => {
      if (methodFilter !== 'all' && o.paymentMethod !== methodFilter) return false;
      if (statusFilter !== 'all') {
        if (statusFilter === 'unpaid' && o.paymentStatus !== 'cash_on_agreement') return false;
        if (statusFilter !== 'unpaid' && o.paymentStatus !== statusFilter) return false;
      }
      return true;
    });
  }, [packageOrders, methodFilter, statusFilter]);

  const paidTotal =
    bookings
      .filter((b) => b.status !== 'cancelled')
      .reduce((s, b) => s + Number(b.paidAmount || 0), 0) +
    packageOrders
      .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
      .reduce((s, o) => s + Number(o.paidAmount || 0), 0);

  const pendingTotal =
    bookings
      .filter((b) => b.status !== 'cancelled')
      .reduce((s, b) => s + Number(b.remainingAmount ?? b.totalAmount ?? 0), 0) +
    packageOrders
      .filter((o) => o.status !== 'rejected' && o.status !== 'cancelled')
      .reduce((s, o) => s + Number(o.remainingAmount || 0), 0);

  const pendingTransfersCount =
    transfers.filter((t) => t.status === 'pending_verification').length +
    packageOrders.filter(
      (o) => o.paymentMethod === 'bank_transfer' && o.paymentStatus === 'pending_verification'
    ).length;

  const handleTransferDecision = async (decision: 'approved' | 'rejected') => {
    if (!selectedTransfer || !user) return;
    setBusy(true);
    try {
      const booking = bookings.find((b) => b.id === selectedTransfer.bookingId);
      await adminReviewBankTransfer(
        selectedTransfer,
        booking,
        decision,
        reviewNotes,
        user.uid,
        user.email || 'admin'
      );
      await loadData();
      showToast(decision === 'approved' ? 'تم اعتماد التحويل البنكي' : 'تم رفض إيصال التحويل');
      setSelectedTransfer(null);
      setReviewNotes('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر مراجعة التحويل البنكي');
    } finally {
      setBusy(false);
    }
  };

  const handleCashPaid = async (payment: PaymentRecord) => {
    if (!user) return;
    setBusy(true);
    try {
      const booking = payment.bookingId
        ? bookings.find((b) => b.id === payment.bookingId)
        : undefined;
      await adminRecordCashPayment(
        payment,
        booking,
        'تم استلام المبلغ نقداً',
        user.uid,
        user.email || 'admin'
      );
      await loadData();
      showToast('تم تسجيل استلام المبلغ النقدي');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تسجيل استلام المبلغ النقدي');
    } finally {
      setBusy(false);
    }
  };

  const handleOrderLedgerAction = async (
    order: PackageOrderRecord,
    action: 'confirm_deposit' | 'reject_receipt' | 'record_payment' | 'refund_deposit',
    notes?: string
  ) => {
    setBusy(true);
    try {
      const res = await adminProcessOrderPayment({
        targetType: 'package_order',
        targetId: order.id,
        action,
        method: order.paymentMethod,
        amount:
          action === 'record_payment'
            ? Math.max(0, order.remainingAmount || order.totalAmount || 0)
            : undefined,
        notes: notes !== undefined ? notes : order.adminNotes,
      });
      if (res.order) {
        setPackageOrders((prev) => prev.map((item) => (item.id === res.order!.id ? res.order! : item)));
      }
      await loadData();
      showToast(
        action === 'confirm_deposit'
          ? 'تم تأكيد العربون بنجاح'
          : action === 'reject_receipt'
            ? 'تم رفض إيصال الدفع للطلب'
            : action === 'refund_deposit'
              ? 'تم تسجيل استرداد العربون'
              : 'تم تسجيل الدفعة المالية بنجاح'
      );
      setSelectedOrderReceipt(null);
      setOrderReviewNotes('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنفيذ العملية المالية');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-[#1E162B]">إدارة المدفوعات والتحويلات البنكية</h1>
        <p className="text-sm text-[#5A4E6E]">
          مراجعة إيصالات التحويل البنكي للحجوزات وطلبات الباقات، اعتماد الدفع النقدي، ومتابعة التحصيل.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-5">
          <span className="text-xs text-[#6E6282]">الإيرادات المحصلة (مدفوع)</span>
          <p className="text-2xl font-bold text-emerald-700 tabular-nums mt-1">
            {formatPrice(paidTotal)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-5">
          <span className="text-xs text-[#6E6282]">المبالغ قيد التحصيل / التحقق</span>
          <p className="text-2xl font-bold text-[#A67F31] tabular-nums mt-1">
            {formatPrice(pendingTotal)}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-5">
          <span className="text-xs text-[#6E6282]">إيصالات التحويل المعلقة</span>
          <p className="text-2xl font-bold text-[#6D4C9E] tabular-nums mt-1">
            {pendingTransfersCount}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] bg-white text-sm"
        >
          <option value="all">كل طرق الدفع</option>
          <option value="cash">الدفع النقدي (كاش)</option>
          <option value="bank_transfer">التحويل البنكي</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] bg-white text-sm"
        >
          <option value="all">جميع حالات الدفع</option>
          {Object.entries(PAYMENT_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Package Orders Payments Table */}
      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E9DFF5] bg-[#FCFBFD] flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#1E162B]">
            مدفوعات طلبات الباقات والخدمات المباشرة
          </h2>
          <span className="text-xs text-[#6E6282]">({filteredPackageOrders.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
              <tr>
                <th className="py-3 px-4">رقم الطلب</th>
                <th className="py-3 px-4">العميل</th>
                <th className="py-3 px-4">طريقة الدفع</th>
                <th className="py-3 px-4">الإجمالي</th>
                <th className="py-3 px-4">حالة الدفع</th>
                <th className="py-3 px-4">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4EFF9]">
              {filteredPackageOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#6E6282]">
                    لا توجد مدفوعات لطلبات الباقات مطابقة للتصفية الحالية.
                  </td>
                </tr>
              ) : (
                filteredPackageOrders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-3 px-4 font-bold text-[#6D4C9E] tabular-nums">
                      {o.orderNumber}
                    </td>
                    <td className="py-3 px-4">
                      <p className="font-semibold text-[#1E162B]">{o.customerName}</p>
                      <p className="text-[11px] text-[#6E6282]" dir="ltr">
                        {o.customerPhone}
                      </p>
                    </td>
                    <td className="py-3 px-4">{PAYMENT_METHOD_LABELS[o.paymentMethod]}</td>
                    <td className="py-3 px-4 font-bold tabular-nums">
                      <div>
                        {o.totalAmount !== null ? formatPrice(o.totalAmount) : 'تسعير'}
                      </div>
                      {o.depositRequired > 0 && (
                        <div className="text-[11px] font-medium text-[#5B3A8C]">
                          عربون: {formatPrice(o.depositRequired)} · مدفوع: {formatPrice(o.paidAmount)} · متبقي: {formatPrice(o.remainingAmount)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 font-semibold text-xs">
                      <div>{ORDER_PAYMENT_STATUS_LABELS[o.paymentStatus]}</div>
                      {o.depositRequired > 0 && (
                        <div className="text-[11px] text-[#6E6282]">
                          {DEPOSIT_STATUS_LABELS[o.depositStatus]}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4 flex flex-wrap gap-2">
                      {o.depositRequired > 0 &&
                        o.depositStatus !== 'deposit_confirmed' &&
                        o.depositStatus !== 'refunded' &&
                        o.paidAmount < o.depositRequired && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleOrderLedgerAction(o, 'confirm_deposit')}
                            className="px-3 py-1.5 rounded-lg bg-[#15803D] text-white text-xs font-semibold whitespace-nowrap"
                          >
                            تأكيد العربون
                          </button>
                        )}
                      {o.remainingAmount > 0 && o.totalAmount !== null && o.totalAmount > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleOrderLedgerAction(o, 'record_payment')}
                          className="px-3 py-1.5 rounded-lg bg-[#6D4C9E] text-white text-xs font-semibold whitespace-nowrap"
                        >
                          تحصيل المتبقي
                        </button>
                      )}
                      {o.paymentMethod === 'bank_transfer' && o.receiptPath && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOrderReceipt(o);
                            setOrderReviewNotes(o.adminNotes || '');
                          }}
                          className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>مراجعة الإيصال</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payments Ledger Table */}
      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E9DFF5] bg-[#FCFBFD] flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#1E162B]">سجل الدفعات المالية (الحجوزات والطلبات)</h2>
          <span className="text-xs text-[#6E6282]">({filteredPayments.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
              <tr>
                <th className="py-3 px-4">المرجع</th>
                <th className="py-3 px-4">العميل</th>
                <th className="py-3 px-4">النوع والطريقة</th>
                <th className="py-3 px-4">المبلغ</th>
                <th className="py-3 px-4">الحالة</th>
                <th className="py-3 px-4">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F4EFF9]">
              {filteredPayments.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#6E6282]">
                    لا توجد دفعات مسجلة في السجل حالياً.
                  </td>
                </tr>
              ) : (
                filteredPayments.map((p) => {
                  const booking = p.bookingId ? bookings.find((b) => b.id === p.bookingId) : undefined;
                  const ord = p.packageOrderId
                    ? packageOrders.find((o) => o.id === p.packageOrderId)
                    : undefined;
                  const transfer = p.bookingId
                    ? transfers.find((t) => t.paymentId === p.id) ||
                      (p.method === 'bank_transfer'
                        ? transfers.find((t) => t.bookingId === p.bookingId)
                        : undefined)
                    : undefined;
                  const orderReceiptTarget =
                    ord && p.method === 'bank_transfer' && (p.receiptPath || ord.receiptPath)
                      ? ord
                      : undefined;
                  return (
                    <tr key={p.id}>
                      <td className="py-3 px-4 font-bold text-[#6D4C9E] tabular-nums">
                        {booking?.referenceNumber || ord?.orderNumber || p.bookingId || p.packageOrderId || '—'}
                      </td>
                      <td className="py-3 px-4">{booking?.customerName || ord?.customerName || '—'}</td>
                      <td className="py-3 px-4 text-xs">
                        <div className="font-bold text-[#1E162B]">
                          {PAYMENT_KIND_LABELS[p.paymentKind] || p.paymentKind}
                        </div>
                        <div className="text-[#6E6282]">{PAYMENT_METHOD_LABELS[p.method]}</div>
                      </td>
                      <td className="py-3 px-4 font-bold tabular-nums">{formatPrice(p.amount)}</td>
                      <td className="py-3 px-4 font-semibold text-xs">
                        {PAYMENT_STATUS_LABELS[p.status] || p.status}
                      </td>
                      <td className="py-3 px-4 flex flex-wrap gap-2">
                        {p.method === 'cash' &&
                          p.status !== 'paid' &&
                          p.status !== 'deposit_confirmed' &&
                          p.status !== 'refunded' && (
                            <button
                              type="button"
                              onClick={() => void handleCashPaid(p)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold whitespace-nowrap"
                            >
                              تسجيل استلام الكاش
                            </button>
                          )}
                        {transfer && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTransfer(transfer);
                              setReviewNotes(transfer.reviewNotes || '');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>مراجعة الإيصال</span>
                          </button>
                        )}
                        {!transfer && orderReceiptTarget && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedOrderReceipt({
                                ...orderReceiptTarget,
                                receiptPath: p.receiptPath || orderReceiptTarget.receiptPath,
                              });
                              setOrderReviewNotes(orderReceiptTarget.adminNotes || '');
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>مراجعة الإيصال</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Booking Receipt Review Modal */}
      {selectedTransfer && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#E9DFF5] max-w-lg w-full p-6 space-y-4 my-8">
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold text-[#1E162B]">مراجعة إيصال التحويل البنكي</h2>
              <button type="button" onClick={() => setSelectedTransfer(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs space-y-1 text-[#5A4E6E]">
              <p>البنك: {selectedTransfer.bankName || '—'}</p>
              <p>اسم المحوِّل: {selectedTransfer.accountHolder || '—'}</p>
              <p>مرجع العملية: {selectedTransfer.transferRef || '—'}</p>
            </div>

            {receiptSignedUrl ? (
              <img loading="lazy" decoding="async"
                src={receiptSignedUrl}
                alt="إيصال التحويل"
                className="w-full max-h-80 object-contain rounded-xl border border-[#E9DFF5] bg-[#FCFBFD]"
              />
            ) : (
              <div className="w-full h-40 rounded-xl border border-[#E9DFF5] bg-[#FCFBFD] flex items-center justify-center text-xs text-[#6E6282]">
                جارٍ تحميل صورة الإيصال الآمنة...
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">ملاحظات المراجعة المالية</label>
              <textarea
                rows={2}
                value={reviewNotes}
                onChange={(e) => setReviewNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTransferDecision('approved')}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                اعتماد التحويل (مدفوع)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleTransferDecision('rejected')}
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                رفض التحويل
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Package Order Receipt Review Modal */}
      {selectedOrderReceipt && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl border border-[#E9DFF5] max-w-lg w-full p-6 space-y-4 my-8">
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold text-[#1E162B]">
                مراجعة إيصال الطلب ({selectedOrderReceipt.orderNumber})
              </h2>
              <button type="button" onClick={() => setSelectedOrderReceipt(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="text-xs space-y-1 text-[#5A4E6E]">
              <p>العميل: {selectedOrderReceipt.customerName}</p>
              <p>البنك المحوَّل منه: {selectedOrderReceipt.bankName || '—'}</p>
              <p>اسم صاحب الحساب: {selectedOrderReceipt.accountHolder || '—'}</p>
              <p>رقم المرجع: {selectedOrderReceipt.transferRef || '—'}</p>
            </div>

            {orderReceiptUrl ? (
              <img loading="lazy" decoding="async"
                src={orderReceiptUrl}
                alt="إيصال التحويل للطلب"
                className="w-full max-h-80 object-contain rounded-xl border border-[#E9DFF5] bg-[#FCFBFD]"
              />
            ) : (
              <div className="w-full h-40 rounded-xl border border-[#E9DFF5] bg-[#FCFBFD] flex items-center justify-center text-xs text-[#6E6282]">
                جارٍ تحميل صورة الإيصال الآمنة...
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">ملاحظات الإدارة المالية</label>
              <textarea
                rows={2}
                value={orderReviewNotes}
                onChange={(e) => setOrderReviewNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleOrderLedgerAction(
                    selectedOrderReceipt,
                    selectedOrderReceipt.depositRequired > 0 &&
                      selectedOrderReceipt.depositStatus !== 'deposit_confirmed'
                      ? 'confirm_deposit'
                      : 'record_payment',
                    orderReviewNotes
                  )
                }
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
              >
                {selectedOrderReceipt.depositRequired > 0 &&
                selectedOrderReceipt.depositStatus !== 'deposit_confirmed'
                  ? `تأكيد العربون (${formatPrice(selectedOrderReceipt.depositRequired)})`
                  : 'اعتماد التحويل (مدفوع)'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void handleOrderLedgerAction(
                    selectedOrderReceipt,
                    'reject_receipt',
                    orderReviewNotes
                  )
                }
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-xs font-semibold"
              >
                رفض الإيصال
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};


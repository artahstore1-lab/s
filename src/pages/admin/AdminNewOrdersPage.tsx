import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  FileImage,
  Mail,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminFetchPackageOrders,
  adminProcessOrderPayment,
  adminResendOrderEmail,
  adminUpdatePackageOrder,
  buildWhatsappLink,
  fetchOrderPaymentsLedger,
  formatPrice,
  getSignedReceiptUrl,
} from '../../lib/storeApi';
import {
  CITY_LABELS,
  DEPOSIT_STATUS_LABELS,
  ORDER_PAYMENT_STATUS_LABELS,
  PACKAGE_ORDER_STATUS_LABELS,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  type PackageOrderRecord,
  type PackageOrderStatus,
  type PaymentMethod,
  type PaymentRecord,
} from '../../types/ertah';

const STATUS_BADGE_CLASSES: Record<PackageOrderStatus, string> = {
  new_pending_review: 'bg-[#FAF6EC] text-[#946818] border-[#E3C884]',
  approved: 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
  in_progress: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]',
  completed: 'bg-[#F5EEFD] text-[#5B3A8C] border-[#D4C2EB]',
  rejected: 'bg-red-50 text-red-700 border-red-200',
  cancelled: 'bg-gray-100 text-gray-600 border-gray-200',
};

function formatDateTimeAr(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ar-SA', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminNewOrdersPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useApp();

  const [orders, setOrders] = useState<PackageOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PackageOrderStatus>('all');
  const [cityFilter, setCityFilter] = useState<'all' | 'makkah' | 'jeddah'>('all');

  const [selected, setSelected] = useState<PackageOrderRecord | null>(null);
  const [editStatus, setEditStatus] = useState<PackageOrderStatus>('new_pending_review');
  const [editNotes, setEditNotes] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const [ledgerPayments, setLedgerPayments] = useState<PaymentRecord[]>([]);
  const [loadingLedger, setLoadingLedger] = useState(false);
  const [payActionMethod, setPayActionMethod] = useState<PaymentMethod>('cash');
  const [payAmountInput, setPayAmountInput] = useState('');
  const [payActionNote, setPayActionNote] = useState('');
  const [processingPayAction, setProcessingPayAction] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await adminFetchPackageOrders();
      setOrders(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تحميل الطلبات.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-package-orders-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'package_orders' }, () => {
          void loadOrders();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadOrders]);

  useEffect(() => {
    const targetOrderNum = searchParams.get('order');
    if (!targetOrderNum || orders.length === 0) return;
    const match = orders.find((o) => o.orderNumber === targetOrderNum || o.id === targetOrderNum);
    if (match) {
      setSelected(match);
      setEditStatus(match.status);
      setEditNotes(match.adminNotes || '');
    }
  }, [searchParams, orders]);

  useEffect(() => {
    let active = true;
    setReceiptUrl('');
    if (selected?.receiptPath) {
      void getSignedReceiptUrl(selected.receiptPath).then((url) => {
        if (active && url) setReceiptUrl(url);
      });
    }
    if (selected?.id) {
      setLoadingLedger(true);
      void fetchOrderPaymentsLedger('package_order', selected.id)
        .then((rows) => {
          if (active) setLedgerPayments(rows);
        })
        .finally(() => {
          if (active) setLoadingLedger(false);
        });
    } else {
      setLedgerPayments([]);
    }
    return () => {
      active = false;
    };
  }, [selected?.id, selected?.receiptPath]);

  const openModal = (order: PackageOrderRecord) => {
    setSelected(order);
    setEditStatus(order.status);
    setEditNotes(order.adminNotes || '');
    setPayActionMethod(order.paymentMethod);
    setPayAmountInput(order.remainingAmount > 0 ? String(order.remainingAmount) : '');
    setPayActionNote('');
  };

  const closeModal = () => {
    setSelected(null);
    if (searchParams.get('order')) {
      searchParams.delete('order');
      setSearchParams(searchParams, { replace: true });
    }
  };

  const handleQuickDecision = async (order: PackageOrderRecord, nextStatus: PackageOrderStatus) => {
    setSaving(true);
    try {
      const updated = await adminUpdatePackageOrder(order.id, { status: nextStatus });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      if (selected?.id === updated.id) {
        setSelected(updated);
        setEditStatus(updated.status);
      }
      showToast(`تم تحديث الطلب إلى: ${PACKAGE_ORDER_STATUS_LABELS[nextStatus]}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحديث الطلب');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveModal = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const updated = await adminUpdatePackageOrder(selected.id, {
        status: editStatus,
        adminNotes: editNotes,
      });
      setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
      setSelected(updated);
      showToast('تم حفظ حالة الطلب وملاحظات الإدارة');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ التغييرات');
    } finally {
      setSaving(false);
    }
  };

  const handleResendEmail = async (order: PackageOrderRecord) => {
    setResendingId(order.id);
    try {
      const res = await adminResendOrderEmail(order.id);
      setOrders((prev) =>
        prev.map((o) =>
          o.id === order.id
            ? { ...o, emailStatus: res.emailStatus, emailError: res.emailError }
            : o
        )
      );
      if (selected?.id === order.id) {
        setSelected((prev) =>
          prev ? { ...prev, emailStatus: res.emailStatus, emailError: res.emailError } : null
        );
      }
      if (res.ok) {
        showToast('تم إرسال إشعار البريد بنجاح');
      } else {
        showToast(res.emailError || 'تعذر إرسال البريد، تحققي من إعدادات البريد');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إعادة إرسال البريد');
    } finally {
      setResendingId(null);
    }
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
        targetType: 'package_order',
        targetId: selected.id,
        action,
        method: payActionMethod,
        amount: amountNum,
        notes: payActionNote.trim(),
      });

      if (res.order) {
        setOrders((prev) => prev.map((o) => (o.id === res.order!.id ? res.order! : o)));
        setSelected(res.order);
        setPayAmountInput(res.order.remainingAmount > 0 ? String(res.order.remainingAmount) : '');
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

  const stats = useMemo(() => {
    return {
      newCount: orders.filter((o) => o.status === 'new_pending_review').length,
      approvedCount: orders.filter((o) => o.status === 'approved').length,
      rejectedCount: orders.filter((o) => o.status === 'rejected').length,
      pendingTransfersCount: orders.filter(
        (o) => o.paymentMethod === 'bank_transfer' && o.paymentStatus === 'pending_verification'
      ).length,
    };
  }, [orders]);

  const filtered = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (cityFilter !== 'all' && o.city !== cityFilter) return false;
      if (!q) return true;
      return (
        o.orderNumber.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerPhone.includes(q) ||
        o.hallName.toLowerCase().includes(q) ||
        (o.packageName || '').toLowerCase().includes(q)
      );
    });
  }, [orders, searchTerm, statusFilter, cityFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B] flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-[#6D4C9E]" />
            <span>الطلبات الجديدة والمقبولة والمرفوضة</span>
          </h1>
          <p className="text-sm text-[#5A4E6E]">
            مراجعة طلبات الباقات والخدمات، التحقق من إيصالات التحويل البنكي، وقبول أو رفض الطلبات.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadOrders()}
          disabled={loading}
          className="px-4 py-2 rounded-xl border border-[#D4C2EB] bg-white text-sm font-semibold text-[#4C2C7A] hover:bg-[#F4EFF9] inline-flex items-center gap-2 self-start"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>تحديث القائمة</span>
        </button>
      </div>

      {/* Quick Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'all', label: `كل الطلبات (${orders.length})` },
          { key: 'new_pending_review', label: `الطلبات الجديدة (${stats.newCount})` },
          { key: 'approved', label: `الطلبات المقبولة (${stats.approvedCount})` },
          { key: 'rejected', label: `الطلبات المرفوضة (${stats.rejectedCount})` },
        ].map((tabItem) => (
          <button
            key={tabItem.key}
            type="button"
            onClick={() => setStatusFilter(tabItem.key as 'all' | PackageOrderStatus)}
            className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border transition-colors ${
              statusFilter === tabItem.key
                ? 'bg-[#6D4C9E] border-[#6D4C9E] text-white'
                : 'bg-white border-[#E9DFF5] text-[#4A3E5C] hover:bg-[#F4EFF9]'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4">
          <p className="text-xs text-[#6E6282]">الطلبات الجديدة</p>
          <p className="text-2xl font-extrabold text-[#946818] mt-1 tabular-nums">{stats.newCount}</p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4">
          <p className="text-xs text-[#6E6282]">الطلبات المقبولة</p>
          <p className="text-2xl font-extrabold text-[#15803D] mt-1 tabular-nums">
            {stats.approvedCount}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4">
          <p className="text-xs text-[#6E6282]">الطلبات المرفوضة</p>
          <p className="text-2xl font-extrabold text-red-600 mt-1 tabular-nums">
            {stats.rejectedCount}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4">
          <p className="text-xs text-[#6E6282]">تحويلات بانتظار التحقق</p>
          <p className="text-2xl font-extrabold text-[#5B3A8C] mt-1 tabular-nums">
            {stats.pendingTransfersCount}
          </p>
        </div>
      </div>

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-[#E9DFF5] p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="relative sm:col-span-2">
          <Search className="w-4 h-4 text-[#6E6282] absolute right-3.5 top-3" />
          <input
            type="text"
            placeholder="بحث برقم الطلب، الاسم، الجوال، أو القاعة..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pr-10 pl-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | PackageOrderStatus)}
          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
        >
          <option value="all">جميع الحالات</option>
          {Object.entries(PACKAGE_ORDER_STATUS_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>

        <select
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value as 'all' | 'makkah' | 'jeddah')}
          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
        >
          <option value="all">كل المدن (مكة وجدة)</option>
          <option value="makkah">مكة المكرمة</option>
          <option value="jeddah">جدة</option>
        </select>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-red-50 border border-red-200 p-4 text-sm text-red-700">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-12 text-center text-sm text-[#5A4E6E]">
          جارٍ تحميل الطلبات...
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E9DFF5] p-12 text-center text-sm text-[#5A4E6E]">
          لا توجد طلبات مطابقة للتصفية الحالية.
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((order) => {
            const whatsappHref = buildWhatsappLink(
              order.customerPhone,
              `السلام عليكم ${order.customerName}، نتواصل معكم من إدارة متجر ارتاح بخصوص طلبكم رقم ${order.orderNumber}.`
            );
            return (
              <div
                key={order.id}
                className="bg-white rounded-2xl border border-[#E9DFF5] p-4 sm:p-5 space-y-3 hover:border-[#C9B3E8] transition-colors"
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-extrabold text-[#5B3A8C] tabular-nums" dir="ltr">
                        {order.orderNumber}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                          STATUS_BADGE_CLASSES[order.status]
                        }`}
                      >
                        {PACKAGE_ORDER_STATUS_LABELS[order.status]}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full bg-[#F4EFF9] text-[#4C2C7A] text-[11px] font-semibold">
                        {ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus]}
                      </span>
                      {(order.orderKind === 'pricing_request' ||
                        (order.hasUnpricedItems && (!order.totalAmount || order.totalAmount <= 0))) && (
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FAF6EC] border border-[#D4AF63]/60 text-[#8A641D] text-[11px] font-bold">
                          طلب تسعير
                        </span>
                      )}
                      {order.receiptPath && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#F0FDF4] text-[#15803D] text-[11px] font-semibold">
                          <FileImage className="w-3 h-3" />
                          <span>مرفق إيصال</span>
                        </span>
                      )}
                      <span className="text-[#6E6282]">· {CITY_LABELS[order.city]}</span>
                      {order.eventDate && (
                        <span className="text-[#6E6282] tabular-nums">
                          · {order.eventDate} {order.eventTime ? `(${order.eventTime})` : ''}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <h2 className="text-base font-bold text-[#1E162B]">{order.customerName}</h2>
                      <span className="text-xs text-[#5A4E6E] tabular-nums" dir="ltr">
                        {order.customerPhone}
                      </span>
                      {(order.hallName || order.eventType || order.guestCount) && (
                        <span className="text-xs text-[#5A4E6E]">
                          {[order.hallName, order.eventType].filter(Boolean).join(' · ')}
                          {order.guestCount ? ` (${order.guestCount} ضيف)` : ''}
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-[#4A3E5C] flex flex-wrap gap-x-3 gap-y-1">
                      {order.packageName && (
                        <span>
                          الباقة: <strong>{order.packageName}</strong>
                        </span>
                      )}
                      {order.servicesItems.length > 0 && (
                        <span>
                          الخدمات:{' '}
                          <strong>
                            {order.servicesItems
                              .map((s) => `${s.name}${s.quantity > 1 ? ` (×${s.quantity})` : ''}`)
                              .join('، ')}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
                    <div className="flex items-center gap-3">
                      <span className="text-base font-extrabold text-[#1E162B] tabular-nums">
                        {order.totalAmount !== null && order.totalAmount > 0
                          ? formatPrice(order.totalAmount)
                          : 'يُحدَّد السعر'}
                      </span>
                      <span className="text-xs px-2.5 py-0.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] font-medium">
                        {PAYMENT_METHOD_LABELS[order.paymentMethod]}
                      </span>
                    </div>
                    {order.depositRequired > 0 && (
                      <div className="text-[11px] text-[#5B3A8C] font-semibold tabular-nums">
                        العربون: {formatPrice(order.depositRequired)} · المدفوع: {formatPrice(order.paidAmount)} · المتبقي: {formatPrice(order.remainingAmount)}
                      </div>
                    )}

                    <div className="text-[11px] text-[#6E6282] flex items-center gap-2">
                      <Clock className="w-3 h-3" />
                      <span>وصل: {formatDateTimeAr(order.createdAt)}</span>
                      <span>·</span>
                      <span
                        className={
                          order.emailStatus === 'sent'
                            ? 'text-[#15803D]'
                            : order.emailStatus === 'failed'
                              ? 'text-red-600 font-semibold'
                              : 'text-[#6E6282]'
                        }
                      >
                        البريد:{' '}
                        {order.emailStatus === 'sent'
                          ? 'مُرسل'
                          : order.emailStatus === 'failed'
                            ? 'تعذر الإرسال'
                            : order.emailStatus === 'disabled'
                              ? 'معطّل'
                              : 'قيد المعالجة'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Bar */}
                <div className="pt-3 border-t border-[#F4EFF9] flex flex-wrap items-center gap-2">
                  <a
                    href={`tel:${order.customerPhone}`}
                    className="px-3 py-1.5 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-bold hover:bg-[#E9DFF5] inline-flex items-center gap-1.5"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>اتصال</span>
                  </a>

                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] text-xs font-bold hover:bg-[#DCFCE7] inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>واتساب</span>
                  </a>

                  {order.status === 'new_pending_review' && (
                    <>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleQuickDecision(order, 'approved')}
                        className="px-3 py-1.5 rounded-xl bg-[#15803D] text-white text-xs font-bold hover:brightness-95 inline-flex items-center gap-1"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>قبول الطلب</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleQuickDecision(order, 'rejected')}
                        className="px-3 py-1.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold hover:bg-red-100 inline-flex items-center gap-1"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>رفض الطلب</span>
                      </button>
                    </>
                  )}

                  {order.emailStatus !== 'sent' && (
                    <button
                      type="button"
                      disabled={resendingId === order.id}
                      onClick={() => void handleResendEmail(order)}
                      className="px-3 py-1.5 rounded-xl bg-[#FAF6EC] border border-[#E3C884] text-[#8A641D] text-xs font-bold hover:brightness-95 inline-flex items-center gap-1"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {resendingId === order.id ? 'جارٍ الإرسال...' : 'إعادة إرسال البريد'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => openModal(order)}
                    className="mr-auto px-4 py-1.5 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold hover:bg-[#5B3A8C]"
                  >
                    عرض التفاصيل وإدارة الحالة والدفع
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Order Details & Management Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-[#E9DFF5] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#F4EFF9] pb-4">
              <div>
                <p className="text-xs font-bold text-[#6D4C9E] tabular-nums" dir="ltr">
                  {selected.orderNumber}
                </p>
                <h2 className="text-xl font-extrabold text-[#1E162B] mt-0.5">
                  {selected.customerName}
                </h2>
                <p className="text-xs text-[#6E6282] mt-1">
                  تاريخ الطلب: {formatDateTimeAr(selected.createdAt)} · آخر تحديث:{' '}
                  {formatDateTimeAr(selected.updatedAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeModal}
                className="p-2 rounded-xl hover:bg-[#F4EFF9] text-[#5A4E6E]"
                aria-label="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs sm:text-sm bg-[#FCFBFD] border border-[#E9DFF5] rounded-2xl p-4">
              <div>
                <span className="text-[#6E6282]">رقم الجوال:</span>{' '}
                <strong dir="ltr">{selected.customerPhone}</strong>
              </div>
              <div>
                <span className="text-[#6E6282]">البريد:</span>{' '}
                <strong dir="ltr">{selected.customerEmail || '—'}</strong>
              </div>
              <div>
                <span className="text-[#6E6282]">المدينة:</span>{' '}
                <strong>{CITY_LABELS[selected.city]}</strong>
              </div>
              {selected.eventType && (
                <div>
                  <span className="text-[#6E6282]">نوع المناسبة:</span>{' '}
                  <strong>{selected.eventType}</strong>
                </div>
              )}
              {selected.eventDate && (
                <div>
                  <span className="text-[#6E6282]">التاريخ والوقت:</span>{' '}
                  <strong className="tabular-nums">
                    {selected.eventDate} {selected.eventTime ? `· ${selected.eventTime}` : ''}
                  </strong>
                </div>
              )}
              {(selected.hallName || selected.guestCount) && (
                <div>
                  <span className="text-[#6E6282]">القاعة والحضور:</span>{' '}
                  <strong>
                    {selected.hallName || '—'}
                    {selected.guestCount ? ` (${selected.guestCount} ضيف)` : ''}
                  </strong>
                </div>
              )}
              <div>
                <span className="text-[#6E6282]">طريقة الدفع:</span>{' '}
                <strong>{PAYMENT_METHOD_LABELS[selected.paymentMethod]}</strong>
              </div>
              <div>
                <span className="text-[#6E6282]">إشعار البريد:</span>{' '}
                <strong>
                  {selected.emailStatus === 'sent'
                    ? `تم الإرسال (${formatDateTimeAr(selected.emailSentAt)})`
                    : selected.emailStatus === 'failed'
                      ? `فشل: ${selected.emailError || 'خطأ غير محدد'}`
                      : selected.emailStatus}
                </strong>
              </div>
            </div>

            <div className="bg-[#FAF7FE] border border-[#E6D9F5] rounded-2xl p-4 space-y-2 text-xs sm:text-sm">
              <p className="font-bold text-[#2B1D42]">تفاصيل البنود والأسعار</p>
              {selected.packageName && (
                <div className="space-y-1">
                  <div className="flex justify-between">
                    <span>
                      الباقة: <strong>{selected.packageName}</strong>
                      {selected.packageQuantity > 1 ? ` × ${selected.packageQuantity}` : ''}
                    </span>
                    <strong className="tabular-nums">
                      {selected.packagePrice !== null &&
                      selected.packagePrice !== undefined &&
                      selected.packagePrice > 0
                        ? formatPrice(selected.packagePrice * selected.packageQuantity)
                        : 'يُحدَّد من الإدارة'}
                    </strong>
                  </div>
                  {selected.packageItems && selected.packageItems.length > 0 ? (
                    <ul className="pr-4 list-disc text-xs text-[#5A4875] space-y-0.5">
                      {selected.packageItems.map((line) => (
                        <li key={line.serviceId}>
                          {line.name} × {line.quantity}: منفردة{' '}
                          {formatPrice(line.standaloneUnitPrice)} ← داخل الباقة{' '}
                          {formatPrice(line.bundleUnitPrice)}
                        </li>
                      ))}
                    </ul>
                  ) : selected.packageFeatures && selected.packageFeatures.length > 0 ? (
                    <ul className="pr-4 list-disc text-xs text-[#5A4875] space-y-0.5">
                      {selected.packageFeatures.map((feat, i) => (
                        <li key={i}>{feat}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              )}
              {selected.servicesItems.map((line) => (
                <div key={line.id} className="flex justify-between">
                  <span>
                    {line.name} {line.quantity > 1 ? `× ${line.quantity}` : ''}
                  </span>
                  <strong className="tabular-nums">
                    {line.lineTotal !== null ? formatPrice(line.lineTotal) : 'يُحدَّد من الإدارة'}
                  </strong>
                </div>
              ))}
              <div className="pt-2 border-t border-[#E6D9F5] flex justify-between text-base font-extrabold text-[#4C2C7A]">
                <span>الإجمالي</span>
                <span className="tabular-nums">
                  {selected.totalAmount !== null && selected.totalAmount > 0
                    ? formatPrice(selected.totalAmount)
                    : 'يُحدَّد من الإدارة'}
                </span>
              </div>
            </div>

            {/* Bank transfer details & receipt preview */}
            {selected.paymentMethod === 'bank_transfer' && (
              <div className="rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] p-4 space-y-3 text-xs">
                <p className="font-bold text-[#4C2C7A] text-sm">بيانات التحويل البنكي والإيصال</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[#3A2E4D]">
                  <div>البنك: {selected.bankName || '—'}</div>
                  <div>اسم المحوِّل: {selected.accountHolder || '—'}</div>
                  <div dir="ltr" className="text-right">
                    المرجع: {selected.transferRef || '—'}
                  </div>
                </div>
                {selected.receiptPath ? (
                  receiptUrl ? (
                    <img loading="lazy" decoding="async"
                      src={receiptUrl}
                      alt="إيصال التحويل البنكي"
                      className="w-full max-h-72 object-contain rounded-xl border border-[#D4C2EB] bg-white"
                    />
                  ) : (
                    <p className="text-[#6E6282]">جارٍ تحميل معاينة الإيصال الآمنة...</p>
                  )
                ) : (
                  <p className="text-[#6E6282]">لم يرفق العميل صورة إيصال تحويل مع الطلب.</p>
                )}
              </div>
            )}

            {selected.notes && (
              <div className="rounded-2xl bg-[#FFFDF7] border border-[#E3C884] p-3.5 text-xs sm:text-sm">
                <p className="font-bold text-[#8A641D] mb-1">ملاحظات العميل:</p>
                <p className="text-[#3A2E4D]">{selected.notes}</p>
              </div>
            )}

            {/* Deposit & Payments Ledger Management */}
            <div className="rounded-2xl border border-[#D4C2EB] bg-[#FAF7FE] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-extrabold text-[#4C2C7A]">
                  إدارة العربون وسجل الدفعات المالية
                </p>
                <span className="text-xs font-bold text-[#5B3A8C]">
                  حالة العربون: {DEPOSIT_STATUS_LABELS[selected.depositStatus]}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2.5">
                  <p className="text-[#6E6282]">الإجمالي</p>
                  <p className="font-extrabold text-[#1E162B] tabular-nums mt-0.5">
                    {selected.totalAmount !== null ? formatPrice(selected.totalAmount) : 'تسعير'}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2.5">
                  <p className="text-[#6E6282]">العربون المطلوب</p>
                  <p className="font-extrabold text-[#5B3A8C] tabular-nums mt-0.5">
                    {formatPrice(selected.depositRequired)}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2.5">
                  <p className="text-[#6E6282]">المدفوع المؤكد</p>
                  <p className="font-extrabold text-[#15803D] tabular-nums mt-0.5">
                    {formatPrice(selected.paidAmount)}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-2.5">
                  <p className="text-[#6E6282]">المتبقي</p>
                  <p className="font-extrabold text-[#946818] tabular-nums mt-0.5">
                    {formatPrice(selected.remainingAmount)}
                  </p>
                </div>
              </div>

              {selected.totalAmount !== null && selected.totalAmount > 0 && (
                <div className="bg-white rounded-xl border border-[#E9DFF5] p-3.5 space-y-3">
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
                      placeholder="ملاحظة مالية / سبب (اختياري)"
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
                      (selected.depositStatus === 'pending_verification' ||
                        selected.paymentStatus === 'pending_verification' ||
                        Boolean(selected.receiptPath)) &&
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
              )}

              <div className="space-y-1.5">
                <p className="text-xs font-bold text-[#3B2660]">سجل الدفعات المرتبطة بالطلب:</p>
                {loadingLedger ? (
                  <p className="text-xs text-[#6E6282]">جارٍ تحميل سجل الدفعات...</p>
                ) : ledgerPayments.length === 0 ? (
                  <p className="text-xs text-[#6E6282]">لا توجد دفعات مسجلة في السجل بعد.</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {ledgerPayments.map((lp) => (
                      <div
                        key={lp.id}
                        className="bg-white rounded-xl border border-[#E9DFF5] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-[#2B1D42]">
                            {PAYMENT_KIND_LABELS[lp.paymentKind] || lp.paymentKind}
                          </span>
                          {' · '}
                          <span className="text-[#5A4E6E]">{PAYMENT_METHOD_LABELS[lp.method]}</span>
                          {' · '}
                          <span className="font-semibold text-[#5B3A8C]">
                            {PAYMENT_STATUS_LABELS[lp.status] || lp.status}
                          </span>
                          {lp.reviewNotes && (
                            <span className="text-[#6E6282]"> ({lp.reviewNotes})</span>
                          )}
                        </div>
                        <span className="font-extrabold tabular-nums text-[#2B1D42]">
                          {formatPrice(lp.amount)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-[#F4EFF9]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-[#1E162B] mb-1.5">
                    تغيير حالة الطلب
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as PackageOrderStatus)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                  >
                    {Object.entries(PACKAGE_ORDER_STATUS_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#1E162B] mb-1.5">
                    حالة الدفع (تُحدَّث من سجل الدفعات أعلاه)
                  </label>
                  <div className="w-full px-3.5 py-2.5 rounded-xl border border-[#E9DFF5] bg-[#FAF7FE] text-sm font-bold text-[#4C2C7A]">
                    {ORDER_PAYMENT_STATUS_LABELS[selected.paymentStatus]}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#1E162B] mb-1.5">
                  ملاحظات الإدارة (داخلية / متابعة)
                </label>
                <textarea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="أضيفي ملاحظات التنسيق أو سبب الرفض أو تفاصيل التحقق من الدفع..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveModal()}
                  className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-bold hover:bg-[#5B3A8C]"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}
                </button>

                <button
                  type="button"
                  disabled={resendingId === selected.id}
                  onClick={() => void handleResendEmail(selected)}
                  className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-xs font-bold text-[#5B3A8C] hover:bg-[#F4EFF9] inline-flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {resendingId === selected.id ? 'جارٍ الإرسال...' : 'إعادة إرسال إشعار البريد'}
                  </span>
                </button>

                <a
                  href={`tel:${selected.customerPhone}`}
                  className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-xs font-bold text-[#1E162B] inline-flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>اتصال بالعميل</span>
                </a>

                <a
                  href={buildWhatsappLink(
                    selected.customerPhone,
                    `السلام عليكم ${selected.customerName}، نتواصل معكم من إدارة ارتاح بخصوص الطلب ${selected.orderNumber}.`
                  )}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 rounded-xl bg-[#25D366] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

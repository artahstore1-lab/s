import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Banknote,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  MapPin,
  MessageCircle,
  Minus,
  Package,
  Phone,
  Plus,
  Upload,
  User as UserIcon,
  Users,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  buildWhatsappLink,
  compressImageToDataUrl,
  formatPrice,
  getPackageBundlePricing,
  getTodayIsoDate,
  previewCheckoutDeposit,
  submitPackageOrder,
  uploadPackageOrderReceipt,
} from '../lib/storeApi';
import { trackConversion } from '../lib/conversion';
import {
  CITY_LABELS,
  DEPOSIT_STATUS_LABELS,
  ORDER_PAYMENT_STATUS_LABELS,
  PACKAGE_ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  TIME_SLOTS,
  type CityCode,
  type PackageOrderRecord,
  type PaymentMethod,
  type StoreBankDetails,
} from '../types/ertah';

const EVENT_TYPE_PRESETS = [
  'حفل زفاف',
  'حفل ملكة / خطوبة',
  'حفل تخرج / نجاح',
  'مناسبة نسائية خاصة',
  'استقبال ومولود',
];

export const OrderPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const { packages, packageServices, services, settings, selectedCity, user, profile, showToast, cart, clearCart } =
    useApp();

  const initialPkgParam = searchParams.get('package') || '';
  const initialSvcParam = searchParams.get('service') || '';
  const initialQtyParam = Math.max(1, Number(searchParams.get('qty') || 1) || 1);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [city, setCity] = useState<CityCode>(selectedCity === 'jeddah' ? 'jeddah' : 'makkah');
  const profileCityAppliedRef = useRef(false);
  const [eventType, setEventType] = useState('حفل زفاف');
  const [eventDate, setEventDate] = useState('');
  const [eventTime, setEventTime] = useState('20:00');
  const [hallName, setHallName] = useState('');
  const [guestCount, setGuestCount] = useState<string>('150');
  const [durationHours, setDurationHours] = useState<string>('6');
  const [draftRestored, setDraftRestored] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState<string>(initialPkgParam);
  const [packageQuantity, setPackageQuantity] = useState<number>(1);
  const [selectedServices, setSelectedServices] = useState<Record<string, number>>(() =>
    initialSvcParam ? { [initialSvcParam]: initialQtyParam } : {}
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [bankName, setBankName] = useState('');
  const [accountHolder, setAccountHolder] = useState('');
  const [transferRef, setTransferRef] = useState('');
  const [receiptDataUrl, setReceiptDataUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [companyWebsite, setCompanyWebsite] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [uploadingPostReceipt, setUploadingPostReceipt] = useState(false);
  const [postReceiptError, setPostReceiptError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submittedResult, setSubmittedResult] = useState<{
    order: PackageOrderRecord;
    bankDetails?: StoreBankDetails | null;
    receiptUploadToken?: string | null;
    emailStatus: 'sent' | 'failed' | 'disabled' | 'pending';
    emailError?: string;
  } | null>(null);

  useEffect(() => { trackConversion('order_start', '/order'); }, []);

  useEffect(() => {
    if (!profile) return;
    if (profile.fullName && profile.fullName !== 'عميل ارتاح') {
      setCustomerName((prev) => prev || profile.fullName);
    }
    if (profile.phone) {
      setCustomerPhone((prev) => prev || profile.phone);
    }
    if (
      !profileCityAppliedRef.current &&
      (profile.city === 'makkah' || profile.city === 'jeddah')
    ) {
      profileCityAppliedRef.current = true;
      setCity(profile.city);
    }
  }, [profile]);

  useEffect(() => {
    if (!initialPkgParam && !initialSvcParam && cart.length > 0) {
      const pkgItem = cart.find((i) => i.itemType === 'package');
      if (pkgItem) setSelectedPackageId(pkgItem.refId);
      const svc: Record<string, number> = {};
      cart.filter((i) => i.itemType === 'service').forEach((i) => { svc[i.refId] = i.quantity; });
      if (Object.keys(svc).length) setSelectedServices(svc);
    }
    try {
      const raw = localStorage.getItem('ertah-order-draft-v1');
      if (raw) {
        const d = JSON.parse(raw) as Record<string, unknown>;
        if (Date.now() - Number(d.savedAt || 0) < 7 * 86400000) {
          if (typeof d.customerName === 'string') setCustomerName((v) => v || d.customerName as string);
          if (typeof d.customerPhone === 'string') setCustomerPhone((v) => v || d.customerPhone as string);
          if (d.city === 'makkah' || d.city === 'jeddah') setCity(d.city);
          if (typeof d.eventDate === 'string') setEventDate(d.eventDate);
          if (typeof d.eventTime === 'string') setEventTime(d.eventTime);
          if (typeof d.hallName === 'string') setHallName(d.hallName);
          if (typeof d.guestCount === 'string') setGuestCount(d.guestCount);
          if (typeof d.durationHours === 'string') setDurationHours(d.durationHours);
          if (!initialPkgParam && typeof d.selectedPackageId === 'string') setSelectedPackageId(d.selectedPackageId);
          if (!initialSvcParam && d.selectedServices && typeof d.selectedServices === 'object') setSelectedServices(d.selectedServices as Record<string, number>);
          if (typeof d.notes === 'string') setNotes(d.notes);
          setDraftRestored(true);
        }
      }
    } catch { /* draft is best-effort */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (submittedResult) return;
    const t = setTimeout(() => {
      try {
        localStorage.setItem('ertah-order-draft-v1', JSON.stringify({
          savedAt: Date.now(), customerName, customerPhone, city, eventDate, eventTime,
          hallName, guestCount, durationHours, selectedPackageId, selectedServices, notes,
        }));
      } catch { /* ignore quota/private mode */ }
    }, 600);
    return () => clearTimeout(t);
  }, [customerName, customerPhone, city, eventDate, eventTime, hallName, guestCount, durationHours, selectedPackageId, selectedServices, notes, submittedResult]);

  useEffect(() => {
    if (initialPkgParam) {
      setSelectedPackageId(initialPkgParam);
    }
    if (initialSvcParam) {
      setSelectedServices((prev) => ({
        ...prev,
        [initialSvcParam]: prev[initialSvcParam] || initialQtyParam,
      }));
    }
  }, [initialPkgParam, initialSvcParam, initialQtyParam]);

  const orderedPackages = useMemo(
    () =>
      packages
        .filter((p) => p.isVisible !== false || p.id === selectedPackageId)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [packages, selectedPackageId]
  );

  const orderedServices = useMemo(
    () => [...services].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)),
    [services]
  );

  const chosenPackage = useMemo(
    () => orderedPackages.find((p) => p.id === selectedPackageId) || null,
    [orderedPackages, selectedPackageId]
  );

  const chosenPackageIncluded = useMemo(() => {
    if (!chosenPackage) return [];
    const linked = packageServices
      .filter((ps) => ps.packageId === chosenPackage.id)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
      .map((ps) => {
        const svc = services.find((s) => s.id === ps.serviceId);
        if (!svc) return '';
        const qtyStr = ps.quantity > 1 ? ` × ${ps.quantity}` : '';
        return `${svc.name}${qtyStr}`;
      })
      .filter(Boolean);
    return Array.from(new Set([...linked, ...(chosenPackage.features || []).filter(Boolean)]));
  }, [chosenPackage, packageServices, services]);

  const chosenServiceLines = useMemo(() => {
    return orderedServices
      .filter((svc) => Number(selectedServices[svc.id] || 0) > 0)
      .map((svc) => {
        const qty = selectedServices[svc.id] || 1;
        const unitPrice = svc.price !== null && svc.price > 0 ? svc.price : null;
        return {
          svc,
          qty,
          unitPrice,
          lineTotal: unitPrice !== null ? unitPrice * qty : null,
        };
      });
  }, [orderedServices, selectedServices]);

  const hasSelection = Boolean(chosenPackage || chosenServiceLines.length > 0);

  // Conditional checkout flags derived from selected items
  const requiresSchedule = useMemo(() => {
    if (!hasSelection) return false;
    return Boolean(
      (chosenPackage && chosenPackage.requiresSchedule !== false) ||
        chosenServiceLines.some((l) => l.svc.requiresSchedule !== false)
    );
  }, [hasSelection, chosenPackage, chosenServiceLines]);

  const requiresHall = useMemo(() => {
    if (!hasSelection) return false;
    return Boolean(
      (chosenPackage && chosenPackage.requiresHall !== false) ||
        chosenServiceLines.some((l) => l.svc.requiresHall !== false)
    );
  }, [hasSelection, chosenPackage, chosenServiceLines]);

  const requiresGuestInfo = useMemo(() => {
    if (!hasSelection) return false;
    return Boolean(
      (chosenPackage && chosenPackage.requiresGuestInfo === true) ||
        chosenServiceLines.some((l) => l.svc.requiresGuestInfo === true)
    );
  }, [hasSelection, chosenPackage, chosenServiceLines]);

  const chosenPackagePricing = useMemo(
    () =>
      chosenPackage
        ? getPackageBundlePricing(chosenPackage, packageServices, services)
        : null,
    [chosenPackage, packageServices, services]
  );
  const chosenPackagePrice = chosenPackagePricing?.bundleTotal ?? null;

  const depositPreview = useMemo(
    () =>
      previewCheckoutDeposit({
        selectedPkg: chosenPackage
          ? { ...chosenPackage, price: chosenPackagePrice }
          : null,
        packageQuantity,
        selectedServices: chosenServiceLines.map((l) => ({ service: l.svc, quantity: l.qty })),
        settings,
      }),
    [chosenPackage, chosenPackagePrice, packageQuantity, chosenServiceLines, settings]
  );

  const quote = useMemo(() => {
    const adj = (settings.pricingAdjustments || {}) as Record<string, unknown>;
    const num = (v: unknown) => Math.max(0, Number(v || 0) || 0);
    const servicesSubtotal = chosenServiceLines.reduce((sum, l) => sum + (l.lineTotal || 0), 0);
    const customDiscount = !chosenPackage && chosenServiceLines.length > 1
      ? servicesSubtotal * Math.min(90, num(settings.customBundleDiscountPercent)) / 100 : 0;
    const subtotal = depositPreview.totalAmount;
    const guests = Math.max(0, Number(guestCount) || 0);
    const guestExtra = Math.max(0, guests - num(adj.guestThreshold));
    const guestAdjustment = subtotal * num(adj.guestPercentPer100) / 100 * (guestExtra / 100);
    const durationExtra = Math.max(0, (Number(durationHours) || 0) - num(adj.baseDurationHours));
    const durationAdjustment = subtotal * num(adj.durationPercentPerHour) / 100 * durationExtra;
    const cityAdjustment = subtotal * num(city === 'makkah' ? adj.cityPercentMakkah : adj.cityPercentJeddah) / 100;
    const adjustments = guestAdjustment + durationAdjustment + cityAdjustment;
    const transport = num(city === 'makkah' ? settings.transportFeeMakkah : settings.transportFeeJeddah);
    const offer = settings.seasonalOffer;
    const offerActive = Boolean(offer?.enabled && (!offer.startsAt || new Date(offer.startsAt).getTime() <= Date.now()) && (!offer.endsAt || new Date(offer.endsAt).getTime() >= Date.now()));
    const seasonalDiscount = offerActive ? subtotal * Math.min(90, num(offer?.discountPercent)) / 100 : 0;
    const taxable = Math.max(0, subtotal - customDiscount - seasonalDiscount + adjustments + transport);
    const tax = taxable * Math.min(100, num(settings.taxPercent)) / 100;
    const total = taxable + tax;
    const depositRatio = depositPreview.totalAmount > 0 ? depositPreview.depositRequired / depositPreview.totalAmount : 0;
    const deposit = Math.min(total, depositPreview.depositRequired > 0 && settings.depositType === 'fixed'
      ? depositPreview.depositRequired : total * depositRatio);
    return { servicesSubtotal, customDiscount, seasonalDiscount, guestAdjustment, durationAdjustment, cityAdjustment, transport, tax, total, deposit, remaining: Math.max(0, total - deposit) };
  }, [settings, chosenPackage, chosenServiceLines, depositPreview, guestCount, durationHours, city]);

  const toggleService = (svcId: string) => {
    setSelectedServices((prev) => {
      const next = { ...prev };
      if (next[svcId]) {
        delete next[svcId];
      } else {
        next[svcId] = 1;
      }
      return next;
    });
  };

  const updateServiceQty = (svcId: string, delta: number, maxQty = 100) => {
    setSelectedServices((prev) => {
      const current = prev[svcId] || 1;
      const nextVal = Math.max(1, Math.min(maxQty, current + delta));
      return { ...prev, [svcId]: nextVal };
    });
  };

  const handleReceiptFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 1200, 0.82);
      setReceiptDataUrl(compressed);
      showToast('تم إرفاق صورة إيصال التحويل');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر قراءة صورة الإيصال');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!hasSelection) {
      setErrorMsg('يرجى اختيار باقة أو خدمة واحدة على الأقل لإتمام الطلب.');
      return;
    }
    if (depositPreview.configError) {
      setErrorMsg(depositPreview.configError);
      return;
    }
    if (!customerName.trim() || customerName.trim().length < 2) {
      setErrorMsg('يرجى إدخال الاسم الكامل.');
      return;
    }
    if (customerPhone.replace(/\D/g, '').length < 8) {
      setErrorMsg('يرجى إدخال رقم جوال صحيح.');
      return;
    }
    if (requiresSchedule && (!eventDate || eventDate < getTodayIsoDate())) {
      setErrorMsg('يرجى اختيار تاريخ مناسبة صالح (من اليوم فصاعداً).');
      return;
    }
    if (requiresHall && !hallName.trim()) {
      setErrorMsg('يرجى إدخال اسم القاعة أو الموقع.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPackageOrder({
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: user?.email || '',
        city,
        eventType: requiresGuestInfo ? eventType.trim() : '',
        eventDate: requiresSchedule ? eventDate : '',
        eventTime: requiresSchedule ? eventTime : '',
        hallName: requiresHall ? hallName.trim() : '',
        guestCount: Math.max(1, Number(guestCount) || 100),
        durationHours: Math.max(1, Math.min(24, Number(durationHours) || 6)),
        packageId: chosenPackage?.id || '',
        packageQuantity: chosenPackage ? packageQuantity : 1,
        services: chosenServiceLines.map((l) => ({ id: l.svc.id, quantity: l.qty })),
        paymentMethod,
        ...(paymentMethod === 'bank_transfer'
          ? {
              bankName: bankName.trim(),
              accountHolder: accountHolder.trim(),
              transferRef: transferRef.trim(),
              receiptDataUrl: receiptDataUrl || undefined,
            }
          : {}),
        notes: notes.trim(),
        companyWebsite,
      });
      setSubmittedResult(res);
      trackConversion('order_complete', '/order');
      try { localStorage.removeItem('ertah-order-draft-v1'); } catch { /* ignore */ }
      clearCart();
      setPostReceiptError(null);
      showToast('تم إرسال طلبك بنجاح');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر إرسال الطلب، يرجى المحاولة مرة أخرى.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyOrderNumber = async (num: string) => {
    try {
      await navigator.clipboard.writeText(num);
      showToast('تم نسخ رقم الطلب');
    } catch {
      showToast(`رقم الطلب: ${num}`);
    }
  };

  const handlePostOrderReceiptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submittedResult) return;
    setPostReceiptError(null);

    if (!bankName.trim() || !accountHolder.trim() || !receiptDataUrl) {
      setPostReceiptError('يرجى إدخال اسم البنك واسم صاحب الحساب وإرفاق صورة الإيصال.');
      return;
    }

    setUploadingPostReceipt(true);
    try {
      const updated = await uploadPackageOrderReceipt({
        orderId: submittedResult.order.id,
        receiptUploadToken: submittedResult.receiptUploadToken,
        bankName: bankName.trim(),
        accountHolder: accountHolder.trim(),
        transferRef: transferRef.trim(),
        receiptDataUrl,
      });
      setSubmittedResult((prev) =>
        prev
          ? {
              ...prev,
              order: updated.order,
            }
          : prev
      );
      showToast('تم رفع الإيصال بنجاح وهو بانتظار مراجعة الإدارة');
    } catch (err) {
      setPostReceiptError(
        err instanceof Error ? err.message : 'تعذر رفع الإيصال، يرجى المحاولة مرة أخرى.'
      );
    } finally {
      setUploadingPostReceipt(false);
    }
  };

  if (submittedResult) {
    const { order, bankDetails, receiptUploadToken } = submittedResult;
    const activeBank =
      bankDetails && bankDetails.bankName
        ? bankDetails
        : settings.bankName
          ? {
              bankName: settings.bankName,
              bankAccountName: settings.bankAccountName || '',
              bankAccountNumber: settings.bankAccountNumber || '',
              bankIban: settings.bankIban || '',
            }
          : null;

    const canUploadOrRetryReceipt =
      order.paymentMethod === 'bank_transfer' &&
      (receiptUploadToken || user) &&
      (!order.receiptPath ||
        order.depositStatus === 'rejected' ||
        order.paymentStatus === 'rejected' ||
        order.paymentStatus === 'awaiting_deposit');

    const whatsappHref = buildWhatsappLink(
      settings.whatsapp || '0569035974',
      `السلام عليكم، قمت بإرسال طلب جديد عبر متجر ارتاح برقم (${order.orderNumber}) في ${CITY_LABELS[order.city]}.`
    );

    return (
      <div className="max-w-2xl mx-auto px-4 py-8 sm:py-12 pb-28 lg:pb-14">
        <div className="bg-white rounded-[24px] border border-[#E5D7F4] shadow-[0_10px_30px_rgba(91,58,140,0.08)] p-5 sm:p-8 space-y-5">
          <div className="text-center space-y-2.5">
            <div className="w-14 h-14 rounded-2xl bg-[#F4EFF9] text-[#5B3A8C] flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#2B1D42]">
              تم استلام طلبك بنجاح
            </h1>
            <p className="text-xs sm:text-sm text-[#5A4E6E]">
              {PACKAGE_ORDER_STATUS_LABELS[order.status]} ·{' '}
              {order.depositRequired > 0
                ? DEPOSIT_STATUS_LABELS[order.depositStatus]
                : ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus]}
            </p>
          </div>

          {/* Reference Number */}
          <div className="rounded-2xl bg-[#FAF7FE] border border-[#E6D9F5] p-4 flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] text-[#6E6282]">رقم الطلب المرجعي</p>
              <p className="text-lg sm:text-xl font-extrabold text-[#4C2C7A] tabular-nums" dir="ltr">
                {order.orderNumber}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyOrderNumber(order.orderNumber)}
              className="px-3.5 py-2 rounded-xl bg-white border border-[#D4C2EB] text-xs font-bold text-[#4C2C7A] hover:bg-[#F4EFF9] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>نسخ</span>
            </button>
          </div>

          {/* Financial Summary (Total / Deposit / Paid / Remaining) */}
          <div className="rounded-2xl bg-[#FCFBFD] border border-[#EAE0F6] p-4 space-y-2 text-xs sm:text-sm">
            <div className="flex justify-between">
              <span className="text-[#6E6282]">الإجمالي</span>
              <span className="font-bold text-[#2B1D42] tabular-nums">
                {order.totalAmount !== null && order.totalAmount > 0
                  ? formatPrice(order.totalAmount)
                  : 'يُحدَّد من الإدارة'}
              </span>
            </div>
            {order.depositRequired > 0 && (
              <div className="flex justify-between">
                <span className="text-[#6E6282]">العربون المطلوب</span>
                <span className="font-extrabold text-[#5B3A8C] tabular-nums">
                  {formatPrice(order.depositRequired)}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-[#6E6282]">المبلغ المدفوع المؤكد</span>
              <span className="font-bold text-[#15803D] tabular-nums">
                {formatPrice(order.paidAmount)}
              </span>
            </div>
            {order.totalAmount !== null && order.totalAmount > 0 && (
              <div className="flex justify-between pt-2 border-t border-[#EFE7F9] font-extrabold text-[#2B1D42]">
                <span>المتبقي</span>
                <span className="tabular-nums">{formatPrice(order.remainingAmount)}</span>
              </div>
            )}
          </div>

          {/* Bank Transfer Details & Optional / Retry Receipt Upload */}
          {order.paymentMethod === 'bank_transfer' && (
            <div className="rounded-2xl bg-[#FAF6EC] border border-[#E3C884] p-4 space-y-3.5">
              <div className="text-xs sm:text-sm text-[#3B2660] space-y-1">
                <p className="font-extrabold text-[#4C2C7A]">
                  {order.depositRequired > 0
                    ? `بيانات التحويل البنكي للعربون (${formatPrice(order.depositRequired)})`
                    : 'بيانات الحساب البنكي للتحويل'}
                </p>
                {activeBank ? (
                  <>
                    <p>البنك: <strong>{activeBank.bankName}</strong></p>
                    {activeBank.bankAccountName && (
                      <p>المستفيد: <strong>{activeBank.bankAccountName}</strong></p>
                    )}
                    {activeBank.bankAccountNumber && (
                      <p dir="ltr" className="text-right tabular-nums">
                        رقم الحساب: <strong>{activeBank.bankAccountNumber}</strong>
                      </p>
                    )}
                    {activeBank.bankIban && (
                      <p dir="ltr" className="text-right tabular-nums">
                        IBAN: <strong>{activeBank.bankIban}</strong>
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs text-[#6B4D15]">
                    يتم تزويدكم ببيانات التحويل البنكي مباشرة عبر واتساب.
                  </p>
                )}
              </div>

              {order.depositStatus === 'rejected' && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>تم رفض الإيصال السابق — يمكنك إرفاق إيصال جديد للمراجعة الإدارية.</span>
                </div>
              )}

              {order.receiptPath && order.depositStatus !== 'rejected' ? (
                <div className="rounded-xl bg-white border border-[#BBF7D0] px-3.5 py-2.5 text-xs text-[#15803D] font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    تم استلام الإيصال وهو بانتظار المراجعة الإدارية (لا يُعتمد الدفع قبل تأكيد الإدارة).
                  </span>
                </div>
              ) : canUploadOrRetryReceipt ? (
                <form
                  onSubmit={(e) => void handlePostOrderReceiptSubmit(e)}
                  className="bg-white rounded-xl border border-[#E6D9F5] p-3.5 space-y-3"
                >
                  <p className="text-xs font-extrabold text-[#2B1D42]">
                    {order.depositRequired > 0
                      ? 'رفع إيصال تحويل العربون للمراجعة'
                      : 'رفع إيصال التحويل البنكي للمراجعة'}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="البنك المحوَّل منه *"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs"
                    />
                    <input
                      type="text"
                      required
                      placeholder="اسم المحوِّل *"
                      value={accountHolder}
                      onChange={(e) => setAccountHolder(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs"
                    />
                    <input
                      type="text"
                      dir="ltr"
                      placeholder="رقم المرجع (اختياري)"
                      value={transferRef}
                      onChange={(e) => setTransferRef(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="px-3.5 py-2 rounded-xl border border-[#6D4C9E] bg-[#FAF7FE] text-[#5B3A8C] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 hover:bg-[#F4EFF9]">
                      <Upload className="w-4 h-4" />
                      <span>{receiptDataUrl ? 'تغيير الصورة' : 'إرفاق الإيصال *'}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleReceiptFileChange(e)}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={uploadingPostReceipt || !receiptDataUrl}
                      className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold hover:bg-[#5B3A8C] disabled:opacity-50 whitespace-nowrap"
                    >
                      {uploadingPostReceipt ? 'جارٍ الرفع...' : 'إرسال الإيصال للمراجعة'}
                    </button>
                  </div>
                  {receiptDataUrl && (
                    <img loading="lazy" decoding="async"
                      src={receiptDataUrl}
                      alt="معاينة الإيصال"
                      className="max-h-36 rounded-xl border border-[#D4C2EB] p-1"
                    />
                  )}
                  {postReceiptError && (
                    <p className="text-xs text-red-700 font-semibold">{postReceiptError}</p>
                  )}
                </form>
              ) : null}
            </div>
          )}

          {/* Customer / Order Summary */}
          <div className="rounded-2xl bg-[#FCFBFD] border border-[#EEE5F8] p-4 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div>
              <span className="text-[#6E6282]">العميل:</span>{' '}
              <strong className="text-[#2B1D42]">{order.customerName}</strong>
            </div>
            <div>
              <span className="text-[#6E6282]">الجوال:</span>{' '}
              <strong className="text-[#2B1D42] tabular-nums" dir="ltr">
                {order.customerPhone}
              </strong>
            </div>
            <div>
              <span className="text-[#6E6282]">المدينة:</span>{' '}
              <strong className="text-[#2B1D42]">{CITY_LABELS[order.city]}</strong>
            </div>
            {order.hallName && (
              <div>
                <span className="text-[#6E6282]">القاعة / الموقع:</span>{' '}
                <strong className="text-[#2B1D42]">{order.hallName}</strong>
              </div>
            )}
            {order.eventDate && (
              <div>
                <span className="text-[#6E6282]">الموعد:</span>{' '}
                <strong className="text-[#2B1D42] tabular-nums">
                  {order.eventDate} {order.eventTime ? `· ${order.eventTime}` : ''}
                </strong>
              </div>
            )}
            <div>
              <span className="text-[#6E6282]">طريقة الدفع:</span>{' '}
              <strong className="text-[#2B1D42]">{PAYMENT_METHOD_LABELS[order.paymentMethod]}</strong>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[180px] py-3 px-4 rounded-xl bg-[#25D366] text-white text-sm font-bold text-center hover:brightness-95 inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <MessageCircle className="w-4 h-4" />
              <span>متابعة عبر واتساب</span>
            </a>
            {user && (
              <Link
                to="/account/bookings"
                className="py-3 px-4 rounded-xl bg-[#6D4C9E] text-white text-sm font-bold hover:bg-[#5B3A8C] whitespace-nowrap"
              >
                طلباتي
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setSubmittedResult(null);
                setNotes('');
                setReceiptDataUrl('');
              }}
              className="py-3 px-4 rounded-xl border border-[#D4C2EB] text-[#4C2C7A] text-sm font-semibold hover:bg-[#F4EFF9] whitespace-nowrap"
            >
              طلب آخر
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 sm:py-10 pb-28 lg:pb-14 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#2B1D42]">إتمام الطلب</h1>
        <p className="text-xs sm:text-sm text-[#5A4E6E]">
          اختاري الباقة أو الخدمات، أضيفي بياناتك، وأكّدي طلبك في خطوات سريعة.
        </p>
      </div>

      {draftRestored && (
        <div className="rounded-2xl bg-[#F6F0FD] border border-[#D4C2EB] px-4 py-3 text-sm text-[#4C2C7A] flex flex-wrap items-center justify-between gap-2">
          <span>استعدنا مسودة طلبك المحفوظة على هذا الجهاز.</span>
          <button type="button" className="font-bold underline" onClick={() => { try { localStorage.removeItem('ertah-order-draft-v1'); } catch { /* ignore */ } setDraftRestored(false); }}>حذف المسودة</button>
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[#4C2C7A]">
        <div className="rounded-xl bg-white border border-[#E6D9F5] p-3"><strong>خصوصية المناسبة</strong><br />خدمات منع تصوير وتنظيم بفريق نسائي في مكة وجدة.</div>
        <div className="rounded-xl bg-white border border-[#E6D9F5] p-3"><strong>سعر واضح قبل التأكيد</strong><br />تفصيل الخدمات والتوفير والعربون والمتبقي في الملخص.</div>
        <div className="rounded-xl bg-white border border-[#E6D9F5] p-3"><strong>مراجعة بشرية</strong><br />لا يُؤكد الدفع تلقائياً؛ تراجع الإدارة الطلب والإيصال.</div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="relative grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Anti-bot honeypot field */}
        <div
          aria-hidden="true"
          className="absolute -left-[9999px] h-0 w-0 overflow-hidden opacity-0 pointer-events-none"
        >
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={companyWebsite}
            onChange={(e) => setCompanyWebsite(e.target.value)}
          />
        </div>

        <div className="lg:col-span-7 space-y-5">
          {/* Block 1: Order Summary & Item Selection */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4 shadow-[0_4px_16px_rgba(91,58,140,0.04)]">
            <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42] flex items-center gap-2">
              <Package className="w-5 h-5 text-[#6D4C9E]" />
              <span>1. ملخص الطلب والاختيارات</span>
            </h2>

            {chosenPackage && (
              <div className="rounded-xl bg-[#FAF7FE] border border-[#D4C2EB] p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-[#2B1D42]">{chosenPackage.name}</span>
                  <span className="text-sm font-extrabold text-[#4C2C7A] tabular-nums">
                    {chosenPackagePrice !== null && chosenPackagePrice > 0
                      ? formatPrice(chosenPackagePrice * packageQuantity)
                      : 'يُحدَّد من الإدارة'}
                  </span>
                </div>
                {chosenPackageIncluded.length > 0 && (
                  <p className="text-xs text-[#5A4875] leading-relaxed">
                    تشمل: {chosenPackageIncluded.join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* Package Picker */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSelectedPackageId('')}
                className={`p-3 rounded-xl border text-right transition-all ${
                  !selectedPackageId
                    ? 'border-[#6D4C9E] bg-[#F6F0FD]'
                    : 'border-[#E6D9F5] hover:border-[#C9B3E8]'
                }`}
              >
                <p className="text-xs font-bold text-[#2B1D42]">بدون باقة (خدمات منفردة)</p>
              </button>
              {orderedPackages.map((pkg) => {
                const active = selectedPackageId === pkg.id;
                return (
                  <button
                    key={pkg.id}
                    type="button"
                    onClick={() => setSelectedPackageId(pkg.id)}
                    className={`p-3 rounded-xl border text-right transition-all ${
                      active
                        ? 'border-[#6D4C9E] bg-[#F6F0FD]'
                        : 'border-[#E6D9F5] hover:border-[#C9B3E8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-bold text-[#2B1D42]">{pkg.name}</span>
                      {active && <Check className="w-4 h-4 text-[#6D4C9E] shrink-0" />}
                    </div>
                    <p className="text-xs font-semibold text-[#5B3A8C] mt-0.5 tabular-nums">
                      {(() => {
                        const price = getPackageBundlePricing(pkg, packageServices, services)
                          .bundleTotal;
                        return price !== null && price > 0
                          ? formatPrice(price)
                          : 'تواصل معنا';
                      })()}
                    </p>
                  </button>
                );
              })}
            </div>

            {chosenPackage && (
              <div className="flex items-center justify-between bg-[#FAF7FE] border border-[#E6D9F5] rounded-xl px-3.5 py-2 text-xs">
                <span className="font-semibold text-[#3B2660]">كمية الباقة</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPackageQuantity((q) => Math.max(1, q - 1))}
                    className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] flex items-center justify-center"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-6 text-center font-bold tabular-nums">{packageQuantity}</span>
                  <button
                    type="button"
                    onClick={() => setPackageQuantity((q) => Math.min(20, q + 1))}
                    className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] flex items-center justify-center"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Services Picker */}
            <div className="space-y-2 pt-2 border-t border-[#F4EFF9]">
              <p className="text-xs font-bold text-[#3B2660]">الخدمات</p>
              {orderedServices.map((svc) => {
                const qty = selectedServices[svc.id] || 0;
                const checked = qty > 0;
                const hasPrice = svc.price !== null && svc.price > 0;
                const includedLine = chosenPackagePricing?.lines.find(
                  (line) => line.serviceId === svc.id
                );
                return (
                  <div
                    key={svc.id}
                    className={`rounded-xl border p-3 transition-all ${
                      checked
                        ? 'border-[#6D4C9E] bg-[#F8F3FE]'
                        : 'border-[#EAE0F6] bg-white hover:border-[#D4C2EB]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => toggleService(svc.id)}
                        className="flex items-center gap-2.5 text-right flex-1"
                      >
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[#6D4C9E] border-[#6D4C9E] text-white'
                              : 'border-[#CBB6E8] bg-white'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-[#2B1D42]">
                          {svc.name}
                          {includedLine && (
                            <span className="block text-[11px] font-semibold text-emerald-700">
                              مشمولة في الباقة × {includedLine.quantity} بسعر{' '}
                              {formatPrice(includedLine.bundleUnitPrice)}؛ الإضافة هنا كمية
                              إضافية بسعرها المنفرد
                            </span>
                          )}
                        </span>
                      </button>
                      <span className="text-xs sm:text-sm font-extrabold text-[#4C2C7A] tabular-nums shrink-0">
                        {hasPrice ? formatPrice(svc.price) : 'يُحدَّد من الإدارة'}
                      </span>
                    </div>

                    {checked && svc.allowQuantity && (
                      <div className="mt-2.5 pt-2 border-t border-[#E6D9F5] flex items-center justify-between text-xs">
                        <span className="text-[#4E3A6B]">
                          الكمية ({svc.unitLabel || 'وحدة'})
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => updateServiceQty(svc.id, -1, svc.maxQuantity || 100)}
                            className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] flex items-center justify-center"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center font-bold tabular-nums">{qty}</span>
                          <button
                            type="button"
                            onClick={() => updateServiceQty(svc.id, 1, svc.maxQuantity || 100)}
                            className="w-7 h-7 rounded-lg bg-white border border-[#D4C2EB] flex items-center justify-center"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Conditional Event Date & Time */}
            {requiresSchedule && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-[#F4EFF9]">
                <div>
                  <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                    تاريخ المناسبة *
                  </label>
                  <div className="relative">
                    <Calendar className="w-4 h-4 text-[#6E6282] absolute right-3 top-2.5 pointer-events-none" />
                    <input
                      type="date"
                      required
                      min={getTodayIsoDate()}
                      value={eventDate}
                      onChange={(e) => setEventDate(e.target.value)}
                      className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                    وقت المناسبة
                  </label>
                  <div className="relative">
                    <Clock className="w-4 h-4 text-[#6E6282] absolute right-3 top-2.5 pointer-events-none" />
                    <select
                      value={eventTime}
                      onChange={(e) => setEventTime(e.target.value)}
                      className="w-full pr-9 pl-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                    >
                      {TIME_SLOTS.map((slot) => (
                        <option key={slot} value={slot}>
                          {slot}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Block 2: Customer Information (Conditional Fields Only) */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4 shadow-[0_4px_16px_rgba(91,58,140,0.04)]">
            <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42] flex items-center gap-2">
              <UserIcon className="w-5 h-5 text-[#6D4C9E]" />
              <span>2. بيانات العميل</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  الاسم الكامل *
                </label>
                <input
                  type="text"
                  required
                  placeholder="الاسم الكامل"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm focus:border-[#6D4C9E] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  رقم الجوال *
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-[#6E6282] absolute right-3 top-3" />
                  <input
                    type="tel"
                    required
                    dir="ltr"
                    placeholder="05XXXXXXXX"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full pr-9 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm text-right focus:border-[#6D4C9E] focus:outline-none"
                  />
                </div>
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
                      onClick={() => setCity(c)}
                      className={`py-2.5 px-3 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 ${
                        city === c
                          ? 'bg-[#6D4C9E] border-[#6D4C9E] text-white'
                          : 'bg-white border-[#D4C2EB] text-[#2B1D42] hover:bg-[#FAF7FE]'
                      }`}
                    >
                      <MapPin className="w-3.5 h-3.5" />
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
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-[#6E6282] absolute right-3 top-3" />
                    <input
                      type="text"
                      required
                      placeholder="اسم القاعة أو الفندق"
                      value={hallName}
                      onChange={(e) => setHallName(e.target.value)}
                      className="w-full pr-9 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
                    />
                  </div>
                </div>
              )}

              {requiresGuestInfo && (
                <>
                  <div>
                    <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                      عدد الحضور التقريبي
                    </label>
                    <div className="relative">
                      <Users className="w-4 h-4 text-[#6E6282] absolute right-3 top-3" />
                      <input
                        type="number"
                        min={10}
                        max={5000}
                        value={guestCount}
                        onChange={(e) => setGuestCount(e.target.value)}
                        className="w-full pr-9 pl-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                      نوع المناسبة
                    </label>
                    <select
                      value={EVENT_TYPE_PRESETS.includes(eventType) ? eventType : 'other'}
                      onChange={(e) => {
                        if (e.target.value !== 'other') setEventType(e.target.value);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                    >
                      {EVENT_TYPE_PRESETS.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                      <option value="other">مناسبة أخرى</option>
                    </select>
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">مدة المناسبة (ساعات)</label>
                <input type="number" min={1} max={24} value={durationHours} onChange={(e) => setDurationHours(e.target.value)} className="w-full px-3.5 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums" />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">عدد الحضور التقريبي</label>
                <input type="number" min={1} max={10000} value={guestCount} onChange={(e) => setGuestCount(e.target.value)} className="w-full px-3.5 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[#2B1D42] mb-1">
                  ملاحظات (اختياري)
                </label>
                <textarea
                  rows={2}
                  placeholder="أي تفاصيل أو متطلبات إضافية..."
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>
          </section>

          {/* Block 3: Payment Method (Cash or Bank Transfer) */}
          <section className="bg-white rounded-[22px] border border-[#E6D9F5] p-4 sm:p-6 space-y-4 shadow-[0_4px_16px_rgba(91,58,140,0.04)]">
            <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42] flex items-center gap-2">
              <Banknote className="w-5 h-5 text-[#6D4C9E]" />
              <span>3. طريقة الدفع</span>
            </h2>

            <div className="grid grid-cols-2 gap-3">
              {(['cash', 'bank_transfer'] as PaymentMethod[]).map((method) => {
                const active = paymentMethod === method;
                return (
                  <button
                    key={method}
                    type="button"
                    onClick={() => setPaymentMethod(method)}
                    className={`p-3.5 rounded-xl border text-right transition-all ${
                      active
                        ? 'border-[#6D4C9E] bg-[#F6F0FD]'
                        : 'border-[#E6D9F5] hover:border-[#C9B3E8]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs sm:text-sm font-bold text-[#2B1D42]">
                        {method === 'cash' ? 'كاش' : 'تحويل بنكي'}
                      </span>
                      {active && <CheckCircle2 className="w-4 h-4 text-[#6D4C9E] shrink-0" />}
                    </div>
                  </button>
                );
              })}
              <button type="button" disabled title="يتطلب ربط مزود دفع فعلي"
                className="p-3.5 rounded-xl border border-dashed border-[#D4C2EB] text-right opacity-60 cursor-not-allowed">
                <span className="text-xs sm:text-sm font-bold text-[#2B1D42]">دفع إلكتروني</span>
                <span className="block text-[11px] text-[#6E6282] mt-1">{settings.onlinePaymentEnabled ? 'بانتظار إتمام ربط المزود' : 'غير مفعّل حالياً — مدى وApple Pay بعد ربط المزود'}</span>
              </button>
            </div>

            {paymentMethod === 'bank_transfer' && (
              <div className="space-y-3 rounded-xl bg-[#FAF7FE] border border-[#E6D9F5] p-4">
                <div className="text-xs space-y-1 text-[#3B2660]">
                  <p className="font-bold text-[#4C2C7A]">
                    {depositPreview.depositRequired > 0
                      ? `بيانات التحويل البنكي للعربون (${formatPrice(depositPreview.depositRequired)}):`
                      : 'بيانات الحساب البنكي لمتجر ارتاح:'}
                  </p>
                  {settings.bankName ? (
                    <>
                      <p>البنك: <strong>{settings.bankName}</strong></p>
                      {settings.bankAccountName && (
                        <p>المستفيد: <strong>{settings.bankAccountName}</strong></p>
                      )}
                      {settings.bankAccountNumber && (
                        <p dir="ltr" className="text-right tabular-nums">
                          رقم الحساب: <strong>{settings.bankAccountNumber}</strong>
                        </p>
                      )}
                      {settings.bankIban && (
                        <p dir="ltr" className="text-right tabular-nums">
                          IBAN: <strong>{settings.bankIban}</strong>
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-[#6E6282]">
                      تظهر تفاصيل التحويل المعتمدة في فاتورة الطلب بعد التأكيد، أو يمكنك رفع الإيصال هنا إن كان متوفراً.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[#E6D9F5]">
                  <input
                    type="text"
                    placeholder="البنك المحوَّل منه (اختياري)"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs"
                  />
                  <input
                    type="text"
                    placeholder="اسم المحوِّل (اختياري)"
                    value={accountHolder}
                    onChange={(e) => setAccountHolder(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs"
                  />
                  <input
                    type="text"
                    dir="ltr"
                    placeholder="رقم المرجع (اختياري)"
                    value={transferRef}
                    onChange={(e) => setTransferRef(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs text-right"
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="px-3.5 py-2 rounded-xl border border-[#6D4C9E] bg-white text-[#5B3A8C] text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 hover:bg-[#F4EFF9]">
                      <Upload className="w-4 h-4" />
                      <span>
                        {receiptDataUrl
                          ? 'تغيير صورة الإيصال'
                          : depositPreview.depositRequired > 0
                            ? 'إرفاق إيصال العربون (اختياري)'
                            : 'إرفاق صورة الإيصال (اختياري)'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleReceiptFileChange(e)}
                        className="hidden"
                      />
                    </label>
                    {receiptDataUrl && (
                      <button
                        type="button"
                        onClick={() => setReceiptDataUrl('')}
                        className="text-xs text-red-600 font-semibold hover:underline"
                      >
                        إزالة
                      </button>
                    )}
                  </div>
                  {receiptDataUrl && (
                    <img loading="lazy" decoding="async"
                      src={receiptDataUrl}
                      alt="معاينة الإيصال"
                      className="max-h-36 rounded-xl border border-[#D4C2EB] bg-white p-1"
                    />
                  )}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Blocks 4 & 5: Payment Summary & Submit CTA */}
        <aside className="lg:col-span-5 lg:sticky lg:top-24 bg-white rounded-[22px] border border-[#E0D0F2] shadow-[0_8px_26px_rgba(91,58,140,0.07)] p-5 space-y-4">
          <h2 className="text-base sm:text-lg font-extrabold text-[#2B1D42] border-b border-[#F4EFF9] pb-3">
            4. ملخص الدفع
          </h2>

          {!hasSelection ? (
            <p className="text-xs text-[#6E6282] bg-[#FAF7FE] rounded-xl p-3">
              اختاري باقة أو خدمة من القائمة لعرض الإجمالي وتفاصيل العربون.
            </p>
          ) : (
            <div className="space-y-2 text-xs sm:text-sm">
              {chosenPackage && (
                <div className="flex justify-between gap-2">
                  <span className="text-[#2B1D42] font-semibold">
                    {chosenPackage.name} {packageQuantity > 1 ? `× ${packageQuantity}` : ''}
                  </span>
                  <span className="font-bold text-[#4C2C7A] tabular-nums">
                    {chosenPackagePrice !== null && chosenPackagePrice > 0
                      ? formatPrice(chosenPackagePrice * packageQuantity)
                      : 'يُحدَّد من الإدارة'}
                  </span>
                </div>
              )}
              {chosenServiceLines.map((line) => (
                <div key={line.svc.id} className="flex justify-between gap-2">
                  <span className="text-[#2B1D42]">
                    {line.svc.name} × {line.qty}
                  </span>
                  <span className="font-bold text-[#4C2C7A] tabular-nums">
                    {line.lineTotal !== null ? formatPrice(line.lineTotal) : 'يُحدَّد من الإدارة'}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className="border-t border-[#E6D9F5] pt-3.5 space-y-2 text-sm">
            {[
              ['خصم الباقة المخصصة', -quote.customDiscount],
              ['خصم العرض الموسمي', -quote.seasonalDiscount],
              ['تعديل عدد الحضور', quote.guestAdjustment],
              ['تعديل المدة', quote.durationAdjustment],
              ['تعديل المدينة', quote.cityAdjustment],
              ['التنقل', quote.transport],
              ['الضريبة', quote.tax],
            ].filter(([, v]) => Number(v) !== 0).map(([label, v]) => (
              <div key={String(label)} className="flex justify-between text-xs">
                <span className="text-[#6E6282]">{label}</span>
                <span className="font-bold tabular-nums">{Number(v) < 0 ? '−' : ''}{formatPrice(Math.abs(Number(v)))}</span>
              </div>
            ))}
            <div className="flex items-baseline justify-between">
              <span className="font-bold text-[#2B1D42]">الإجمالي النهائي</span>
              <span className="text-lg font-extrabold text-[#2B1D42] tabular-nums">
                {quote.total > 0 ? formatPrice(quote.total) : hasSelection ? 'يُحدَّد من الإدارة' : '0 ر.س'}
              </span>
            </div>
            {quote.deposit > 0 && (
              <>
                <div className="flex items-baseline justify-between text-[#5B3A8C] font-extrabold">
                  <span>العربون المطلوب</span><span className="text-lg tabular-nums">{formatPrice(quote.deposit)}</span>
                </div>
                <div className="flex items-baseline justify-between text-xs text-[#6E6282]">
                  <span>المتبقي بعد العربون</span><span className="font-bold text-[#2B1D42] tabular-nums">{formatPrice(quote.remaining)}</span>
                </div>
              </>
            )}
            {Number(settings.quoteValidityDays || 0) > 0 && (
              <p className="text-[11px] text-[#6E6282]">عرض السعر صالح لمدة {settings.quoteValidityDays} يوماً من إصداره.</p>
            )}
            {settings.cancellationPolicy && (
              <details className="text-[11px] text-[#6E6282]"><summary className="cursor-pointer font-bold text-[#4C2C7A]">سياسة الإلغاء والاسترداد</summary><p className="mt-1 leading-relaxed">{settings.cancellationPolicy}</p></details>
            )}
          </div>

          {depositPreview.configError && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{depositPreview.configError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || Boolean(depositPreview.configError)}
            className="w-full py-3.5 px-6 rounded-xl bg-[#6D4C9E] text-white text-sm sm:text-base font-extrabold hover:bg-[#5B3A8C] disabled:opacity-50 whitespace-nowrap"
          >
            {submitting ? 'جارٍ تأكيد الطلب...' : 'تأكيد الطلب'}
          </button>

          <p className="text-[11px] text-[#6E6282] text-center leading-relaxed">
            يبقى الطلب والدفع بانتظار المراجعة والتأكيد من إدارة ارتاح.
          </p>
        </aside>
      </form>
    </div>
  );
};

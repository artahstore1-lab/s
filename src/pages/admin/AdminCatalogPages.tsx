import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Crown, Eye, EyeOff, Plus, Sparkles, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  adminDeletePackage,
  adminDeleteService,
  adminSavePackage,
  adminSavePackageServices,
  adminSaveService,
  formatPrice,
  generateId,
  getPackageBundlePricing,
  uploadCatalogMedia,
} from '../../lib/storeApi';
import {
  CITY_LABELS,
  PRICING_TYPE_LABELS,
  type CityCode,
  type DepositMode,
  type PackageItem,
  type PackageTier,
  type PricingType,
  type ServiceCategory,
  type ServiceItem,
} from '../../types/ertah';

interface DraftPackageService {
  id: string;
  serviceId: string;
  quantity: number;
  bundleUnitPrice: number | null;
  note: string;
}

export const AdminPackagesPage: React.FC = () => {
  const { packages, packageServices, services, user, refreshCatalog, showToast } = useApp();
  const [editing, setEditing] = useState<Omit<PackageItem, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [featuresText, setFeaturesText] = useState('');
  const [deliverablesText, setDeliverablesText] = useState('');
  const [linkedServices, setLinkedServices] = useState<DraftPackageService[]>([]);
  const [selectedServiceToAdd, setSelectedServiceToAdd] = useState('');
  const [saving, setSaving] = useState(false);

  const openEditor = (pkg?: PackageItem) => {
    const firstSvc = services[0]?.id || '';
    setSelectedServiceToAdd(firstSvc);

    if (pkg) {
      setIsNew(false);
      setEditing({
        ...pkg,
        isVisible: pkg.isVisible !== false,
        isMostPopular: Boolean(pkg.isMostPopular),
        duration: pkg.duration || '',
        cities: pkg.cities && pkg.cities.length > 0 ? pkg.cities : ['makkah', 'jeddah'],
        deliverables: pkg.deliverables || [],
        depositMode: pkg.depositMode || 'inherit',
        depositValue: pkg.depositValue ?? null,
        requiresSchedule: pkg.requiresSchedule !== false,
        requiresHall: pkg.requiresHall !== false,
        requiresGuestInfo: Boolean(pkg.requiresGuestInfo),
      });
      setFeaturesText((pkg.features || []).join('\n'));
      setDeliverablesText((pkg.deliverables || []).join('\n'));

      const existingLinks = packageServices
        .filter((ps) => ps.packageId === pkg.id)
        .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
        .map((ps) => ({
          id: ps.id,
          serviceId: ps.serviceId,
          quantity: ps.quantity || 1,
          bundleUnitPrice: ps.bundleUnitPrice ?? null,
          note: ps.note || '',
        }));
      setLinkedServices(existingLinks);
    } else {
      setIsNew(true);
      setEditing({
        id: generateId('pkg'),
        slug: `pkg-${Date.now()}`,
        name: '',
        subtitle: '',
        description: '',
        tier: 'custom',
        price: null,
        bundleDiscountPercent: 15,
        isActive: false,
        isVisible: true,
        isMostPopular: false,
        duration: '',
        cities: ['makkah', 'jeddah'],
        imageUrl: '',
        features: [],
        deliverables: [],
        serviceIds: [],
        depositMode: 'inherit',
        depositValue: null,
        requiresSchedule: true,
        requiresHall: true,
        requiresGuestInfo: false,
        sortOrder: packages.length + 1,
      });
      setFeaturesText('');
      setDeliverablesText('');
      setLinkedServices([]);
    }
  };

  const togglePkgCity = (c: CityCode) => {
    if (!editing) return;
    const current = editing.cities && editing.cities.length > 0 ? editing.cities : (['makkah', 'jeddah'] as CityCode[]);
    const exists = current.includes(c);
    const next = exists ? current.filter((x) => x !== c) : [...current, c];
    if (next.length === 0) return;
    setEditing({ ...editing, cities: next });
  };

  const handleAddServiceLink = () => {
    if (!selectedServiceToAdd) return;
    if (linkedServices.some((link) => link.serviceId === selectedServiceToAdd)) {
      showToast('هذه الخدمة موجودة في الباقة أصلاً؛ عدّلي كميتها بدل تكرارها.');
      return;
    }
    setLinkedServices((prev) => [
      ...prev,
      {
        id: generateId('ps'),
        serviceId: selectedServiceToAdd,
        quantity: 1,
        bundleUnitPrice: null,
        note: '',
      },
    ]);
  };

  const draftPricing = editing
    ? getPackageBundlePricing(
        editing,
        linkedServices.map((link, idx) => ({
          id: link.id,
          packageId: editing.id,
          serviceId: link.serviceId,
          quantity: link.quantity,
          bundleUnitPrice: link.bundleUnitPrice,
          note: link.note,
          sortOrder: idx + 1,
        })),
        services
      )
    : null;

  const moveServiceLink = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= linkedServices.length) return;
    const next = [...linkedServices];
    const tmp = next[idx];
    next[idx] = next[target];
    next[target] = tmp;
    setLinkedServices(next);
  };

  const removeServiceLink = (idx: number) => {
    setLinkedServices((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing) return;
    try {
      const url = await uploadCatalogMedia('packages', file);
      setEditing({ ...editing, imageUrl: url });
      showToast('تم رفع صورة الباقة بنجاح');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !user) return;
    if (editing.depositMode === 'percentage' || editing.depositMode === 'fixed') {
      const val = Number(editing.depositValue || 0);
      if (!Number.isFinite(val) || val <= 0) {
        showToast('يرجى إدخال قيمة العربون المخصصة للباقة.');
        return;
      }
      if (editing.depositMode === 'percentage' && val > 100) {
        showToast('نسبة العربون المخصصة يجب ألا تتجاوز ١٠٠٪.');
        return;
      }
    }
    if (editing.isActive) {
      if (linkedServices.length === 0) {
        showToast('لا يمكن تفعيل باقة بلا خدمات.');
        return;
      }
      if (!draftPricing?.isPriced) {
        showToast('كل خدمة في الباقة المفعلة يجب أن يكون لها سعر منفرد.');
        return;
      }
      if (!draftPricing.isDiscounted) {
        showToast('سعر كل خدمة داخل الباقة يجب أن يكون أرخص من سعرها منفردة.');
        return;
      }
    }
    setSaving(true);
    try {
      const features = featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const deliverables = deliverablesText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      await adminSavePackage(
        {
          ...editing,
          features,
          deliverables,
          serviceIds: linkedServices.map((l) => l.serviceId),
          price: draftPricing?.bundleTotal ?? null,
        },
        isNew,
        user.uid,
        user.email || 'admin'
      );

      await adminSavePackageServices(
        editing.id,
        linkedServices.map((l) => ({
          id: l.id,
          serviceId: l.serviceId,
          quantity: l.quantity,
          bundleUnitPrice: l.bundleUnitPrice,
          note: l.note,
        })),
        user.uid,
        user.email || 'admin'
      );

      await refreshCatalog();
      showToast('تم حفظ الباقة والأسعار والخدمات المشمولة بنجاح');
      setEditing(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ بيانات الباقة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة الباقات والأسعار</h1>
          <p className="text-sm text-[#5A4E6E]">
            إدخال أسعار الباقات، إضافة أو حذف وإعادة ترتيب الخدمات المشمولة، تمييز الأكثر طلباً، وإظهار أو إخفاء أي باقة.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor()}
          className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة باقة جديدة</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {packages.map((pkg) => {
          const pkgLinks = packageServices
            .filter((ps) => ps.packageId === pkg.id)
            .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0))
            .map((ps) => {
              const svc = services.find((s) => s.id === ps.serviceId);
              return svc ? `${svc.name}${ps.quantity > 1 ? ` × ${ps.quantity}` : ''}` : '';
            })
            .filter(Boolean);
          const allFeatures = Array.from(new Set([...pkgLinks, ...(pkg.features || [])]));
          const pricing = getPackageBundlePricing(pkg, packageServices, services);
          const hasPrice = pricing.isPriced;

          return (
            <div key={pkg.id} className="bg-white rounded-2xl border border-[#E9DFF5] p-5 space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pkg.tier === 'vip' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#4C2C7A] text-[#F7E8BE] text-[10px] font-bold">
                          <Crown className="w-3 h-3" />
                          <span>VIP</span>
                        </span>
                      )}
                      {pkg.isMostPopular && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#C49A45] text-white text-[10px] font-bold">
                          <Sparkles className="w-3 h-3" />
                          <span>الأكثر طلباً</span>
                        </span>
                      )}
                      {pkg.isVisible === false && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 text-[10px] font-bold">
                          <EyeOff className="w-3 h-3" />
                          <span>مخفية</span>
                        </span>
                      )}
                    </div>
                    <h2 className="font-bold text-base text-[#1E162B]">{pkg.name}</h2>
                    <p className="text-xs text-[#6E6282]">
                      الحالة:{' '}
                      <strong className={pkg.isActive ? 'text-emerald-700' : 'text-amber-700'}>
                        {pkg.isActive ? 'مفعلة' : 'موقوفة / بانتظار التسعير'}
                      </strong>
                    </p>
                  </div>
                  <span className="text-sm font-bold text-[#6D4C9E] tabular-nums shrink-0">
                    {hasPrice ? formatPrice(pricing.bundleTotal) : 'تواصل معنا'}
                  </span>
                </div>

                {allFeatures.length > 0 ? (
                  <ul className="text-xs text-[#5A4E6E] space-y-1">
                    {allFeatures.map((f, i) => (
                      <li key={i}>• {f}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-[#6E6282] bg-[#FAF7FE] rounded-xl p-2.5">
                    لم تُضف خدمات مشمولة بعد (تظهر في المتجر: تواصل معنا لمعرفة التفاصيل).
                  </p>
                )}
              </div>

              <div className="flex gap-2 pt-2 border-t border-[#F4EFF9]">
                <button
                  type="button"
                  onClick={() => openEditor(pkg)}
                  className="flex-1 py-2 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold hover:bg-[#E9DFF5]"
                >
                  تعديل السعر والخدمات
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (user) {
                      await adminDeletePackage(pkg.id, user.uid, user.email || 'admin');
                      await refreshCatalog();
                    }
                  }}
                  className="p-2 rounded-xl text-red-600 hover:bg-red-50"
                  aria-label={`حذف ${pkg.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-3xl border border-[#E9DFF5] max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 my-8"
          >
            <div className="flex justify-between items-center border-b border-[#F4EFF9] pb-3">
              <h2 className="text-lg font-bold text-[#1E162B]">
                {isNew ? 'إضافة باقة جديدة' : `تعديل الباقة: ${editing.name}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">اسم الباقة *</label>
                <input
                  type="text"
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">الفئة</label>
                <select
                  value={editing.tier}
                  onChange={(e) => setEditing({ ...editing, tier: e.target.value as PackageTier })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  <option value="basic">الأساسية</option>
                  <option value="gold">الذهبية</option>
                  <option value="vip">الملكية VIP</option>
                  <option value="custom">مخصصة</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  نسبة خصم الباقة الافتراضية ٪
                </label>
                <input
                  type="number"
                  min={0}
                  max={90}
                  step="any"
                  value={editing.bundleDiscountPercent ?? 0}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      bundleDiscountPercent: Math.min(
                        90,
                        Math.max(0, Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
                <p className="text-[11px] text-[#6E6282] mt-1">
                  سعر الباقة يُحسب تلقائياً من خدماتها.
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">مدة تقديم الخدمة (اختياري)</label>
                <input
                  type="text"
                  placeholder="مثال: 6 ساعات طوال الحفل"
                  value={editing.duration || ''}
                  onChange={(e) => setEditing({ ...editing, duration: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">الترتيب</label>
                <input
                  type="number"
                  min={1}
                  value={editing.sortOrder}
                  onChange={(e) => setEditing({ ...editing, sortOrder: Number(e.target.value) || 1 })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 p-3 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] text-xs font-bold">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                />
                <span>تفعيل الباقة للطلب المباشر</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editing.isVisible !== false}
                  onChange={(e) => setEditing({ ...editing, isVisible: e.target.checked })}
                />
                <span className="inline-flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5 text-[#6D4C9E]" />
                  إظهار الباقة في المتجر
                </span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editing.isMostPopular)}
                  onChange={(e) => setEditing({ ...editing, isMostPopular: e.target.checked })}
                />
                <span className="inline-flex items-center gap-1 text-[#A67F31]">
                  <Sparkles className="w-3.5 h-3.5" />
                  تمييز «الأكثر طلباً»
                </span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">المدن المتاحة</label>
              <div className="flex gap-4">
                {(['makkah', 'jeddah'] as CityCode[]).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={(editing.cities || ['makkah', 'jeddah']).includes(c)}
                      onChange={() => togglePkgCity(c)}
                    />
                    <span>{CITY_LABELS[c]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">العنوان الفرعي</label>
              <input
                type="text"
                value={editing.subtitle || ''}
                onChange={(e) => setEditing({ ...editing, subtitle: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">الوصف التعريفي</label>
              <textarea
                rows={2}
                required
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            {/* Interactive Included Services Builder (package_services) */}
            <div className="rounded-2xl border border-[#D4C2EB] bg-[#FAF7FE] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-[#4C2C7A]">
                  الخدمات المشمولة من كتالوج الخدمات (ترتيب وإضافة وحذف)
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <select
                  value={selectedServiceToAdd}
                  onChange={(e) => setSelectedServiceToAdd(e.target.value)}
                  className="flex-1 min-w-[180px] px-3 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs"
                >
                  {services.map((svc) => (
                    <option key={svc.id} value={svc.id}>
                      {svc.name}
                      {svc.price ? ` (${svc.price} ر.س)` : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddServiceLink}
                  className="px-3.5 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة للباقة</span>
                </button>
              </div>

              {linkedServices.length > 0 && (
                <div className="space-y-2">
                  {linkedServices.map((link, idx) => {
                    const svc = services.find((s) => s.id === link.serviceId);
                    return (
                      <div
                        key={link.id}
                        className="flex flex-wrap items-center gap-2 bg-white border border-[#E9DFF5] rounded-xl p-2.5 text-xs"
                      >
                        <span className="font-bold text-[#2B1D42] min-w-[140px]">
                          {svc?.name || link.serviceId}
                          <span className="block font-normal text-[#6E6282]">
                            منفردة: {svc?.price ? formatPrice(svc.price) : 'غير مسعرة'}
                            {' · '}داخل الباقة:{' '}
                            {draftPricing?.lines[idx]?.bundleUnitPrice !== null &&
                            draftPricing?.lines[idx]?.bundleUnitPrice !== undefined
                              ? formatPrice(draftPricing.lines[idx].bundleUnitPrice)
                              : '—'}
                          </span>
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={link.quantity}
                          onChange={(e) => {
                            const q = Math.max(1, Number(e.target.value) || 1);
                            setLinkedServices((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, quantity: q } : item))
                            );
                          }}
                          className="w-16 px-2 py-1 rounded-lg border border-[#D4C2EB] text-center tabular-nums"
                          title="الكمية"
                        />
                        <input
                          type="number"
                          min={0}
                          step="any"
                          placeholder="سعر يدوي (اختياري)"
                          value={link.bundleUnitPrice ?? ''}
                          onChange={(e) => {
                            const val =
                              e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0);
                            setLinkedServices((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, bundleUnitPrice: val } : item
                              )
                            );
                          }}
                          className="w-32 px-2 py-1 rounded-lg border border-[#D4C2EB] text-center tabular-nums"
                          title="اتركيه فارغاً لاستخدام نسبة خصم الباقة"
                        />
                        <input
                          type="text"
                          placeholder="ملاحظة (اختياري)"
                          value={link.note}
                          onChange={(e) => {
                            const val = e.target.value;
                            setLinkedServices((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, note: val } : item))
                            );
                          }}
                          className="flex-1 min-w-[120px] px-2.5 py-1 rounded-lg border border-[#D4C2EB]"
                        />
                        <button
                          type="button"
                          onClick={() => moveServiceLink(idx, -1)}
                          disabled={idx === 0}
                          className="p-1 rounded border border-[#D4C2EB] disabled:opacity-40"
                          title="تحريك لأعلى"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveServiceLink(idx, 1)}
                          disabled={idx === linkedServices.length - 1}
                          className="p-1 rounded border border-[#D4C2EB] disabled:opacity-40"
                          title="تحريك لأسفل"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeServiceLink(idx)}
                          className="p-1 rounded text-red-600 hover:bg-red-50"
                          title="حذف"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="rounded-xl bg-white border border-[#E9DFF5] p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span>مجموع الخدمات منفردة</span>
                  <strong className="tabular-nums">
                    {draftPricing?.standaloneTotal !== null &&
                    draftPricing?.standaloneTotal !== undefined
                      ? formatPrice(draftPricing.standaloneTotal)
                      : 'غير مكتمل التسعير'}
                  </strong>
                </div>
                <div className="flex justify-between text-[#5B3A8C]">
                  <span>سعر الباقة المحسوب</span>
                  <strong className="tabular-nums">
                    {draftPricing?.bundleTotal !== null &&
                    draftPricing?.bundleTotal !== undefined
                      ? formatPrice(draftPricing.bundleTotal)
                      : '—'}
                  </strong>
                </div>
                <div className="flex justify-between text-emerald-700">
                  <span>توفير العميل</span>
                  <strong className="tabular-nums">
                    {draftPricing?.savings !== null && draftPricing?.savings !== undefined
                      ? `${formatPrice(draftPricing.savings)} (${draftPricing.savingsPercent || 0}٪)`
                      : '—'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">
                  بنود إضافية مشمولة (كل بند في سطر)
                </label>
                <textarea
                  rows={3}
                  value={featuresText}
                  onChange={(e) => setFeaturesText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  تفاصيل ما يحصل عليه العميل (كل نقطة في سطر)
                </label>
                <textarea
                  rows={3}
                  value={deliverablesText}
                  onChange={(e) => setDeliverablesText(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold">صورة الباقة</label>
              <div className="flex items-center gap-3">
                <label className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 hover:bg-[#F4EFF9]">
                  <Upload className="w-4 h-4" />
                  <span>رفع صورة</span>
                  <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
                </label>
                <input
                  type="text"
                  dir="ltr"
                  placeholder="أو رابط صورة"
                  value={editing.imageUrl || ''}
                  onChange={(e) => setEditing({ ...editing, imageUrl: e.target.value })}
                  className="flex-1 px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
                />
              </div>
            </div>

            {/* Deposit & Conditional Checkout Settings */}
            <div className="rounded-2xl border border-[#E9DFF5] bg-[#FCFBFD] p-4 space-y-3">
              <p className="text-xs font-bold text-[#4C2C7A]">إعدادات العربون وحقول صفحة إتمام الطلب</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">عربون الباقة</label>
                  <select
                    value={editing.depositMode || 'inherit'}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        depositMode: e.target.value as DepositMode,
                        depositValue:
                          e.target.value === 'percentage' || e.target.value === 'fixed'
                            ? editing.depositValue ?? null
                            : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                  >
                    <option value="inherit">يتبع إعدادات المتجر العامة</option>
                    <option value="disabled">إيقاف العربون لهذه الباقة</option>
                    <option value="percentage">نسبة مئوية مخصصة (٪)</option>
                    <option value="fixed">مبلغ ثابت مخصص (ر.س)</option>
                  </select>
                </div>

                {(editing.depositMode === 'percentage' || editing.depositMode === 'fixed') && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {editing.depositMode === 'fixed' ? 'قيمة العربون (ر.س) *' : 'نسبة العربون (٪) *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={editing.depositMode === 'fixed' ? undefined : 100}
                      step="any"
                      required
                      placeholder="أدخلي القيمة..."
                      value={editing.depositValue ?? ''}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          depositValue: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresSchedule !== false}
                    onChange={(e) => setEditing({ ...editing, requiresSchedule: e.target.checked })}
                  />
                  <span>يتطلب تاريخ ووقت مناسبة</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresHall !== false}
                    onChange={(e) => setEditing({ ...editing, requiresHall: e.target.checked })}
                  />
                  <span>يتطلب اسم القاعة / الموقع</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.requiresGuestInfo)}
                    onChange={(e) => setEditing({ ...editing, requiresGuestInfo: e.target.checked })}
                  />
                  <span>يتطلب عدد الضيوف ونوع المناسبة</span>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الباقة والخدمات'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export const AdminServicesPage: React.FC = () => {
  const { services, user, refreshCatalog, showToast } = useApp();
  const [editing, setEditing] = useState<Omit<ServiceItem, 'createdAt' | 'updatedAt'> | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [detailsText, setDetailsText] = useState('');
  const [saving, setSaving] = useState(false);

  const openEditor = (svc?: ServiceItem) => {
    if (svc) {
      setIsNew(false);
      setEditing({
        ...svc,
        depositMode: svc.depositMode || 'inherit',
        depositValue: svc.depositValue ?? null,
        requiresSchedule: svc.requiresSchedule !== false,
        requiresHall: svc.requiresHall !== false,
        requiresGuestInfo: Boolean(svc.requiresGuestInfo),
      });
      setDetailsText((svc.details || []).join('\n'));
    } else {
      setIsNew(true);
      setEditing({
        id: generateId('svc'),
        slug: `svc-${Date.now()}`,
        name: '',
        category: 'privacy',
        description: '',
        details: [],
        pricingType: 'fixed',
        unitLabel: 'للمناسبة',
        price: null,
        allowQuantity: false,
        maxQuantity: 10,
        cities: ['makkah', 'jeddah'],
        isActive: false,
        imageUrl: '',
        depositMode: 'inherit',
        depositValue: null,
        requiresSchedule: true,
        requiresHall: true,
        requiresGuestInfo: false,
        sortOrder: services.length + 1,
      });
      setDetailsText('');
    }
  };

  const toggleCity = (c: CityCode) => {
    if (!editing) return;
    const exists = editing.cities.includes(c);
    const next = exists ? editing.cities.filter((x) => x !== c) : [...editing.cities, c];
    if (next.length === 0) return;
    setEditing({ ...editing, cities: next });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing) return;
    try {
      const url = await uploadCatalogMedia('services', file);
      setEditing({ ...editing, imageUrl: url });
      showToast('تم رفع صورة الخدمة بنجاح');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !user) return;
    if (editing.depositMode === 'percentage' || editing.depositMode === 'fixed') {
      const val = Number(editing.depositValue || 0);
      if (!Number.isFinite(val) || val <= 0) {
        showToast('يرجى إدخال قيمة العربون المخصصة للخدمة.');
        return;
      }
      if (editing.depositMode === 'percentage' && val > 100) {
        showToast('نسبة العربون المخصصة يجب ألا تتجاوز ١٠٠٪.');
        return;
      }
    }
    setSaving(true);
    try {
      const details = detailsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      await adminSaveService(
        {
          ...editing,
          details,
          price: editing.price === null || Number.isNaN(editing.price) ? null : Number(editing.price),
        },
        isNew,
        user.uid,
        user.email || 'admin'
      );
      await refreshCatalog();
      showToast('تم حفظ بيانات الخدمة بنجاح');
      setEditing(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ بيانات الخدمة');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة الخدمات المنفردة</h1>
          <p className="text-sm text-[#5A4E6E]">
            إضافة خدمات جديدة، تعديل الأسعار، تحديد المدن المتاحة (مكة/جدة)، والكميات.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor()}
          className="px-4 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center gap-2"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة خدمة جديدة</span>
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
            <tr>
              <th className="py-3 px-4">الخدمة</th>
              <th className="py-3 px-4">القسم</th>
              <th className="py-3 px-4">المدن</th>
              <th className="py-3 px-4">السعر</th>
              <th className="py-3 px-4">الحالة</th>
              <th className="py-3 px-4">إجراءات</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F4EFF9]">
            {services.map((svc) => (
              <tr key={svc.id}>
                <td className="py-3 px-4 font-semibold text-[#1E162B]">{svc.name}</td>
                <td className="py-3 px-4 text-xs">
                  {svc.category === 'privacy' ? 'الخصوصية' : 'تنظيم المناسبات والوصيفات'}
                </td>
                <td className="py-3 px-4 text-xs">
                  {svc.cities.map((c) => CITY_LABELS[c]).join(' و ')}
                </td>
                <td className="py-3 px-4 font-bold tabular-nums">{formatPrice(svc.price)}</td>
                <td className="py-3 px-4 text-xs">
                  <strong className={svc.isActive ? 'text-emerald-700' : 'text-amber-700'}>
                    {svc.isActive ? 'مفعلة' : 'موقوفة'}
                  </strong>
                </td>
                <td className="py-3 px-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditor(svc)}
                    className="px-3 py-1.5 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] text-xs font-semibold"
                  >
                    تعديل
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (user) {
                        await adminDeleteService(svc.id, user.uid, user.email || 'admin');
                        await refreshCatalog();
                      }
                    }}
                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                    aria-label={`حذف ${svc.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-3xl border border-[#E9DFF5] max-w-xl w-full p-6 space-y-4 my-8"
          >
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold text-[#1E162B]">
                {isNew ? 'إضافة خدمة جديدة' : `تعديل: ${editing.name}`}
              </h2>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">اسم الخدمة *</label>
                <input
                  type="text"
                  required
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">القسم</label>
                <select
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({ ...editing, category: e.target.value as ServiceCategory })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  <option value="privacy">خدمات الخصوصية</option>
                  <option value="hospitality">تنظيم المناسبات والوصيفات</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">السعر (ر.س)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={editing.price ?? ''}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      price: e.target.value === '' ? null : Number(e.target.value),
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">نوع التسعير</label>
                <select
                  value={editing.pricingType}
                  onChange={(e) =>
                    setEditing({ ...editing, pricingType: e.target.value as PricingType })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  {Object.entries(PRICING_TYPE_LABELS).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">وحدة القياس</label>
                <input
                  type="text"
                  value={editing.unitLabel || ''}
                  onChange={(e) => setEditing({ ...editing, unitLabel: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={editing.isActive}
                  onChange={(e) => setEditing({ ...editing, isActive: e.target.checked })}
                />
                <span>تفعيل الخدمة للحجز</span>
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={editing.allowQuantity}
                  onChange={(e) => setEditing({ ...editing, allowQuantity: e.target.checked })}
                />
                <span>السماح بتحديد الكمية</span>
              </label>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">المدن المتاحة</label>
              <div className="flex gap-3">
                {(['makkah', 'jeddah'] as CityCode[]).map((c) => (
                  <label key={c} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={editing.cities.includes(c)}
                      onChange={() => toggleCity(c)}
                    />
                    <span>{CITY_LABELS[c]}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">وصف الخدمة</label>
              <textarea
                rows={2}
                required
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">ما تتضمنه الخدمة (كل نقطة في سطر)</label>
              <textarea
                rows={3}
                value={detailsText}
                onChange={(e) => setDetailsText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>

            <div className="flex items-center gap-3">
              <label className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="w-4 h-4" />
                <span>رفع صورة</span>
                <input type="file" accept="image/*" onChange={handleImageUpload} className="hidden" />
              </label>
              <input
                type="text"
                dir="ltr"
                placeholder="أو رابط صورة"
                value={editing.imageUrl || ''}
                onChange={(e) => setEditing({ ...editing, imageUrl: e.target.value })}
                className="flex-1 px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right"
              />
            </div>

            {/* Service Deposit & Conditional Checkout Settings */}
            <div className="rounded-2xl border border-[#E9DFF5] bg-[#FCFBFD] p-4 space-y-3">
              <p className="text-xs font-bold text-[#4C2C7A]">إعدادات العربون وحقول صفحة الطلب</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">عربون الخدمة</label>
                  <select
                    value={editing.depositMode || 'inherit'}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        depositMode: e.target.value as DepositMode,
                        depositValue:
                          e.target.value === 'percentage' || e.target.value === 'fixed'
                            ? editing.depositValue ?? null
                            : null,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                  >
                    <option value="inherit">يتبع إعدادات المتجر العامة</option>
                    <option value="disabled">إيقاف العربون لهذه الخدمة</option>
                    <option value="percentage">نسبة مئوية مخصصة (٪)</option>
                    <option value="fixed">مبلغ ثابت مخصص (ر.س)</option>
                  </select>
                </div>

                {(editing.depositMode === 'percentage' || editing.depositMode === 'fixed') && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      {editing.depositMode === 'fixed' ? 'قيمة العربون (ر.س) *' : 'نسبة العربون (٪) *'}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={editing.depositMode === 'fixed' ? undefined : 100}
                      step="any"
                      required
                      placeholder="أدخلي القيمة..."
                      value={editing.depositValue ?? ''}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          depositValue: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs font-semibold">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresSchedule !== false}
                    onChange={(e) => setEditing({ ...editing, requiresSchedule: e.target.checked })}
                  />
                  <span>يتطلب تاريخ ووقت مناسبة</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.requiresHall !== false}
                    onChange={(e) => setEditing({ ...editing, requiresHall: e.target.checked })}
                  />
                  <span>يتطلب اسم القاعة / الموقع</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(editing.requiresGuestInfo)}
                    onChange={(e) => setEditing({ ...editing, requiresGuestInfo: e.target.checked })}
                  />
                  <span>يتطلب عدد الضيوف ونوع المناسبة</span>
                </label>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
              >
                {saving ? 'جارٍ الحفظ...' : 'حفظ الخدمة'}
              </button>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
              >
                إلغاء
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

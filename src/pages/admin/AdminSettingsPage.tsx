import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Check, Clock, Plus, Trash2, Upload, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { DEFAULT_HERO_BANNERS, DEFAULT_PROMO_BANNER } from '../../data/seedCatalog';
import { initSupabaseClient } from '../../lib/supabase';
import { safeImageUrl } from '../../lib/safeUrl';
import {
  adminAddRole,
  adminDeleteFaq,
  adminDeleteReview,
  adminSaveFaq,
  adminSaveReview,
  adminSaveStoreSettings,
  fetchAllAuditLogs,
  generateId,
  uploadCatalogMedia,
} from '../../lib/storeApi';
import {
  CITY_LABELS,
  type AuditLog,
  type CityCode,
  type DepositType,
  type HeroBannerItem,
  type PromoBannerConfig,
  type ReviewItem,
  type StoreSettings,
} from '../../types/ertah';

export const AdminSettingsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { settings, faqs, reviews, packages, services, user, isSuperAdmin, refreshCatalog, showToast } = useApp();
  const paramTab = searchParams.get('tab');
  const initialTab =
    paramTab === 'banners' || paramTab === 'content' || paramTab === 'audit' ? paramTab : 'store';
  const [tab, setTab] = useState<'store' | 'banners' | 'content' | 'audit'>(initialTab);
  const [form, setForm] = useState<StoreSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => {
    if (paramTab === 'store' || paramTab === 'banners' || paramTab === 'content' || paramTab === 'audit') {
      setTab(paramTab);
    } else if (!paramTab) {
      setTab('store');
    }
  }, [paramTab]);

  // New FAQ & Review
  const [faqQ, setFaqQ] = useState('');
  const [faqA, setFaqA] = useState('');
  const [revName, setRevName] = useState('');
  const [revCity, setRevCity] = useState<CityCode>('jeddah');
  const [revEvent, setRevEvent] = useState('حفل زفاف');
  const [revComment, setRevComment] = useState('');

  // Admin Role & Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [staffUid, setStaffUid] = useState('');
  const [staffEmail, setStaffEmail] = useState('');

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadAuditLogs = useCallback(async () => {
    try {
      const list = await fetchAllAuditLogs();
      setAuditLogs(list);
    } catch (err) {
      console.error('Audit logs load error:', err);
    }
  }, []);

  useEffect(() => {
    void loadAuditLogs();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-audit-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'audit_logs' }, () => {
          void loadAuditLogs();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadAuditLogs]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (form.depositEnabled) {
      const val = Number(form.depositValue || 0);
      if (!Number.isFinite(val) || val <= 0) {
        showToast('يرجى تحديد قيمة العربون (أكبر من صفر) عند تفعيل نظام العربون.');
        return;
      }
      if ((form.depositType || 'percentage') === 'percentage' && val > 100) {
        showToast('نسبة العربون يجب أن تكون بين ١٪ و ١٠٠٪.');
        return;
      }
    }
    setSaving(true);
    try {
      await adminSaveStoreSettings(form, user.uid, user.email || 'admin');
      await refreshCatalog();
      showToast('تم حفظ إعدادات المتجر والمحتوى بنجاح');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حفظ إعدادات المتجر');
    } finally {
      setSaving(false);
    }
  };

  const handleHeroUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadCatalogMedia('hero', file);
      setForm((prev) => ({ ...prev, heroImageUrl: url }));
      showToast('تم رفع الصورة الترحيبية إلى Supabase Storage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };


  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const url = await uploadCatalogMedia('logo', file);
      setForm((prev) => ({ ...prev, logoUrl: url }));
      showToast('تم رفع الشعار. اضغط «حفظ جميع الإعدادات» لتفعيله في المتجر.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الشعار');
    } finally {
      setUploadingLogo(false);
    }
  };

  const heroBannersList: HeroBannerItem[] =
    form.heroBanners && form.heroBanners.length > 0 ? form.heroBanners : DEFAULT_HERO_BANNERS;
  const promoBannerObj: PromoBannerConfig =
    form.promoBanner && form.promoBanner.title ? form.promoBanner : DEFAULT_PROMO_BANNER;

  const updateHeroBannerField = (
    idx: number,
    patch: Partial<HeroBannerItem>
  ) => {
    const next = [...heroBannersList];
    next[idx] = { ...next[idx], ...patch };
    setForm((prev) => ({ ...prev, heroBanners: next }));
  };

  const moveHeroBanner = (idx: number, dir: -1 | 1) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= heroBannersList.length) return;
    const next = [...heroBannersList];
    const tmp = next[idx];
    next[idx] = next[targetIdx];
    next[targetIdx] = tmp;
    const reindexed = next.map((b, i) => ({ ...b, sortOrder: i + 1 }));
    setForm((prev) => ({ ...prev, heroBanners: reindexed }));
  };

  const handleAddHeroBanner = () => {
    const newBanner: HeroBannerItem = {
      id: generateId('hero'),
      title: 'عنوان بنر جديد من ارتاح',
      subtitle: 'وصف تعريفي يوضح ميزة الخدمة أو الباقة',
      imageUrl: '/src/assets/images/hero_ertah_wedding_1796011897173.jpg',
      targetLink: '/services',
      primaryBtnLabel: 'استعرض خدماتنا',
      primaryBtnLink: '/services',
      secondaryBtnLabel: 'احجز مناسبتك',
      secondaryBtnLink: '/checkout',
      sortOrder: heroBannersList.length + 1,
      isActive: true,
    };
    setForm((prev) => ({ ...prev, heroBanners: [...heroBannersList, newBanner] }));
  };

  const handleDeleteHeroBanner = (idx: number) => {
    if (heroBannersList.length <= 1) {
      showToast('يجب الإبقاء على بنر رئيسي واحد على الأقل');
      return;
    }
    const next = heroBannersList
      .filter((_, i) => i !== idx)
      .map((b, i) => ({ ...b, sortOrder: i + 1 }));
    setForm((prev) => ({ ...prev, heroBanners: next }));
  };

  const handleUploadBannerImage = async (
    idx: number,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadCatalogMedia('banners', file);
      updateHeroBannerField(idx, { imageUrl: url });
      showToast('تم رفع صورة البنر إلى Supabase Storage');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع صورة البنر');
    }
  };

  const handleUploadPromoImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await uploadCatalogMedia('banners', file);
      setForm((prev) => ({
        ...prev,
        promoBanner: { ...promoBannerObj, imageUrl: url },
      }));
      showToast('تم رفع صورة البنر السفلي');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر رفع الصورة');
    }
  };

  const linkChoices = [
    { value: '/services', label: 'صفحة جميع الخدمات (/services)' },
    { value: '/packages', label: 'صفحة باقات ارتاح (/packages)' },
    { value: '/checkout', label: 'صفحة الحجز الإلكتروني (/checkout)' },
    { value: '/events-hospitality', label: 'تنظيم المناسبات والوصيفات (/events-hospitality)' },
    { value: '/contact', label: 'صفحة تواصل معنا (/contact)' },
    ...packages.map((p) => ({ value: `/packages/${p.id}`, label: `باقة: ${p.name}` })),
    ...services.map((s) => ({ value: `/services/${s.id}`, label: `خدمة: ${s.name}` })),
  ];

  const handleAddFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !faqQ.trim() || !faqA.trim()) return;
    await adminSaveFaq(
      {
        id: generateId('faq'),
        question: faqQ.trim(),
        answer: faqA.trim(),
        sortOrder: faqs.length + 1,
        isActive: true,
      },
      user.uid,
      user.email || 'admin'
    );
    await refreshCatalog();
    setFaqQ('');
    setFaqA('');
    showToast('تمت إضافة السؤال الشائع');
  };

  const handleAddReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !revName.trim() || !revComment.trim()) return;
    await adminSaveReview(
      {
        id: generateId('rev'),
        customerName: revName.trim(),
        city: revCity,
        eventType: revEvent.trim(),
        rating: 5,
        comment: revComment.trim(),
        isApproved: true,
      },
      true,
      user.uid,
      user.email || 'admin'
    );
    await refreshCatalog();
    setRevName('');
    setRevComment('');
    showToast('تمت إضافة رأي العميل');
  };

  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);
  const pendingReviews = reviews.filter((r) => !r.isApproved);
  const approvedReviews = reviews.filter((r) => r.isApproved);

  const handleApproveReview = async (review: ReviewItem) => {
    if (!user || reviewBusyId) return;
    setReviewBusyId(review.id);
    try {
      await adminSaveReview(
        {
          id: review.id,
          customerName: review.customerName,
          city: review.city,
          eventType: review.eventType,
          rating: review.rating,
          comment: review.comment,
          isApproved: true,
        },
        false,
        user.uid,
        user.email || 'admin'
      );
      await refreshCatalog();
      showToast('تم اعتماد التقييم ونشره في المتجر.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر اعتماد التقييم');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleRejectReview = async (review: ReviewItem) => {
    if (!user || reviewBusyId) return;
    if (!window.confirm(`رفض تقييم «${review.customerName}» وحذفه نهائياً؟`)) return;
    setReviewBusyId(review.id);
    try {
      await adminDeleteReview(review.id, user.uid, user.email || 'admin');
      await refreshCatalog();
      showToast('تم رفض التقييم وحذفه.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر حذف التقييم');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleAssignAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || (!staffUid.trim() && !staffEmail.trim())) return;
    try {
      await adminAddRole(
        {
          uid: staffUid.trim(),
          email: staffEmail.trim(),
          role: 'manager',
          active: true,
        },
        user.uid,
        user.email || 'admin'
      );
      await loadAuditLogs();
      setStaffUid('');
      setStaffEmail('');
      showToast('تم منح الصلاحية الإدارية');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر منح الصلاحية');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إعدادات المتجر وإدارة المحتوى</h1>
          <p className="text-sm text-[#5A4E6E]">
            تعديل بيانات الحساب البنكي، التواصل، النصوص التسويقية، السياسات، الأسئلة الشائعة، والآراء.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 p-1 bg-[#F4EFF9] rounded-xl">
          {[
            { id: 'store', label: 'إعدادات المتجر والدفع' },
            { id: 'banners', label: 'إدارة البنرات والواجهة' },
            {
              id: 'content',
              label:
                pendingReviews.length > 0
                  ? `إدارة المحتوى والآراء (${pendingReviews.length} بانتظار الاعتماد)`
                  : 'إدارة المحتوى والآراء',
            },
            { id: 'audit', label: 'الصلاحيات وسجل العمليات' },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                setSearchParams(t.id === 'store' ? {} : { tab: t.id }, { replace: true });
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold ${
                tab === t.id ? 'bg-white text-[#1E162B] shadow-sm' : 'text-[#5A4E6E]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'banners' && (
        <form onSubmit={handleSaveSettings} className="space-y-6">
          {/* Hero Carousel Banners */}
          <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#1E162B]">
                  بنرات الشرائح الرئيسية ({heroBannersList.length})
                </h2>
                <p className="text-xs text-[#5A4E6E]">
                  يمكنك تعديل الصور والعناوين وربط كل بنر بصفحة أو باقة أو خدمة محددة.
                </p>
              </div>
              <button
                type="button"
                onClick={handleAddHeroBanner}
                className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة بنر جديد</span>
              </button>
            </div>

            <div className="space-y-4">
              {heroBannersList.map((banner, idx) => (
                <div
                  key={banner.id}
                  className="rounded-2xl border border-[#E9DFF5] bg-[#FCFBFD] p-4 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#4C2C7A]">
                      البنر رقم {idx + 1}
                    </span>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E162B] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={banner.isActive !== false}
                          onChange={(e) =>
                            updateHeroBannerField(idx, { isActive: e.target.checked })
                          }
                        />
                        <span>مفعّل</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => moveHeroBanner(idx, -1)}
                        disabled={idx === 0}
                        aria-label="تحريك لأعلى"
                        className="p-1.5 rounded-lg border border-[#D4C2EB] bg-white disabled:opacity-40"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveHeroBanner(idx, 1)}
                        disabled={idx === heroBannersList.length - 1}
                        aria-label="تحريك لأسفل"
                        className="p-1.5 rounded-lg border border-[#D4C2EB] bg-white disabled:opacity-40"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteHeroBanner(idx)}
                        aria-label="حذف البنر"
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">العنوان الرئيسي</label>
                      <input
                        type="text"
                        value={banner.title}
                        onChange={(e) =>
                          updateHeroBannerField(idx, { title: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">الوجهة عند النقر على البنر</label>
                      <select
                        value={banner.targetLink}
                        onChange={(e) =>
                          updateHeroBannerField(idx, { targetLink: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                      >
                        {linkChoices.map((ch) => (
                          <option key={ch.value} value={ch.value}>
                            {ch.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold mb-1">النص التعريفي</label>
                      <input
                        type="text"
                        value={banner.subtitle}
                        onChange={(e) =>
                          updateHeroBannerField(idx, { subtitle: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">نص الزر الأول + الرابط</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={banner.primaryBtnLabel}
                          onChange={(e) =>
                            updateHeroBannerField(idx, { primaryBtnLabel: e.target.value })
                          }
                          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                        />
                        <select
                          value={banner.primaryBtnLink}
                          onChange={(e) =>
                            updateHeroBannerField(idx, { primaryBtnLink: e.target.value })
                          }
                          className="px-2 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                        >
                          {linkChoices.map((ch) => (
                            <option key={ch.value} value={ch.value}>
                              {ch.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">نص الزر الثاني + الرابط</label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={banner.secondaryBtnLabel}
                          onChange={(e) =>
                            updateHeroBannerField(idx, { secondaryBtnLabel: e.target.value })
                          }
                          className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                        />
                        <select
                          value={banner.secondaryBtnLink}
                          onChange={(e) =>
                            updateHeroBannerField(idx, { secondaryBtnLink: e.target.value })
                          }
                          className="px-2 py-2 rounded-xl border border-[#D4C2EB] text-xs bg-white"
                        >
                          {linkChoices.map((ch) => (
                            <option key={ch.value} value={ch.value}>
                              {ch.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                      <img loading="lazy" decoding="async"
                        src={banner.imageUrl}
                        alt={banner.title}
                        className="w-24 h-14 rounded-xl object-cover border border-[#E9DFF5]"
                      />
                      <label className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                        <Upload className="w-3.5 h-3.5" />
                        <span>رفع صورة للبنر</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handleUploadBannerImage(idx, e)}
                          className="hidden"
                        />
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        placeholder="أو رابط الصورة..."
                        value={banner.imageUrl}
                        onChange={(e) =>
                          updateHeroBannerField(idx, { imageUrl: e.target.value })
                        }
                        className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-[#D4C2EB] text-xs text-right bg-white"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Bottom Promo Banner */}
          <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-[#1E162B]">البنر الدعائي السفلي (احجز مناسبتك الآن)</h2>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={promoBannerObj.isActive !== false}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      promoBanner: { ...promoBannerObj, isActive: e.target.checked },
                    }))
                  }
                />
                <span>إظهار البنر</span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">العنوان</label>
                <input
                  type="text"
                  value={promoBannerObj.title}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      promoBanner: { ...promoBannerObj, title: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">النص الفرعي</label>
                <input
                  type="text"
                  value={promoBannerObj.subtitle}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      promoBanner: { ...promoBannerObj, subtitle: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">نص الزر</label>
                <input
                  type="text"
                  value={promoBannerObj.buttonLabel}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      promoBanner: { ...promoBannerObj, buttonLabel: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">رابط البنر عند النقر</label>
                <select
                  value={promoBannerObj.targetLink}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      promoBanner: { ...promoBannerObj, targetLink: e.target.value },
                    }))
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                >
                  {linkChoices.map((ch) => (
                    <option key={ch.value} value={ch.value}>
                      {ch.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
                <img loading="lazy" decoding="async"
                  src={promoBannerObj.imageUrl}
                  alt={promoBannerObj.title}
                  className="w-24 h-14 rounded-xl object-cover border border-[#E9DFF5]"
                />
                <label className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] bg-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  <span>رفع صورة البنر السفلي</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleUploadPromoImage(e)}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
          </section>

          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ البنرات وإعدادات الواجهة'}
          </button>
        </form>
      )}

      {tab === 'store' && (
        <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-6">
                    <div className="border border-[#E9DFF5] bg-[#FCFBFD] rounded-2xl p-4 space-y-3">
            <div>
              <h2 className="text-base font-bold text-[#1E162B]">شعار المتجر</h2>
              <p className="text-xs text-[#6E6282] mt-0.5">
                يظهر الشعار المرفوع في أعلى المتجر وأسفله بدل الشعار النصي. يُفضّل PNG أو WebP بخلفية شفافة، وبحد أقصى 5 ميغابايت.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4">
              <div className="w-36 h-20 rounded-xl border border-[#E9DFF5] bg-white flex items-center justify-center overflow-hidden">
                {safeImageUrl(form.logoUrl) ? (
                  <img src={safeImageUrl(form.logoUrl)} alt="معاينة شعار المتجر" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="text-center leading-none">
                    <span className="block text-xl font-extrabold text-[#4C2C7A]">ارتاح</span>
                    <span className="block text-[9px] font-semibold text-[#6D4C9E] tracking-[0.26em] mt-1">ERTAH</span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className={`px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold inline-flex items-center gap-1.5 ${uploadingLogo ? 'opacity-60 pointer-events-none' : 'cursor-pointer'}`}>
                  <Upload className="w-4 h-4" />
                  <span>{uploadingLogo ? 'جارٍ رفع الشعار...' : safeImageUrl(form.logoUrl) ? 'استبدال الشعار' : 'رفع الشعار'}</span>
                  <input type="file" accept="image/png,image/webp,image/jpeg" onChange={(e) => void handleLogoUpload(e)} className="hidden" disabled={uploadingLogo} />
                </label>
                {safeImageUrl(form.logoUrl) && (
                  <button type="button" onClick={() => setForm((prev) => ({ ...prev, logoUrl: '' }))}
                    className="px-4 py-2 rounded-xl border border-red-200 text-red-600 text-xs font-semibold inline-flex items-center gap-1.5">
                    <Trash2 className="w-4 h-4" />
                    <span>حذف الشعار</span>
                  </button>
                )}
              </div>
            </div>
            <p className="text-xs text-[#6E6282]">بعد الرفع أو الحذف اضغط «حفظ جميع الإعدادات» في أسفل الصفحة لتطبيق التغيير على المتجر.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1">اسم المتجر بالعربية</label>
              <input
                type="text"
                value={form.storeNameAr}
                onChange={(e) => setForm({ ...form, storeNameAr: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">اسم المتجر بالإنجليزية</label>
              <input
                type="text"
                dir="ltr"
                value={form.storeNameEn}
                onChange={(e) => setForm({ ...form, storeNameEn: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">رقم الواتساب</label>
              <input
                type="text"
                dir="ltr"
                value={form.whatsapp}
                onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">ساعات العمل</label>
              <input
                type="text"
                value={form.workingHours || ''}
                onChange={(e) => setForm({ ...form, workingHours: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حساب سناب شات</label>
              <input
                type="text"
                dir="ltr"
                value={form.snapchat}
                onChange={(e) => setForm({ ...form, snapchat: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حساب تيك توك</label>
              <input
                type="text"
                dir="ltr"
                value={form.tiktok}
                onChange={(e) => setForm({ ...form, tiktok: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">حساب إنستغرام</label>
              <input type="text" dir="ltr" value={form.instagram || ''}
                onChange={(e) => setForm({ ...form, instagram: e.target.value })}
                placeholder="username"
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right" />
            </div>
          </div>

          <div className="border-t border-[#F4EFF9] pt-5 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">بيانات التحويل البنكي</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1">اسم البنك</label>
                <input
                  type="text"
                  value={form.bankName || ''}
                  onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">اسم صاحب الحساب</label>
                <input
                  type="text"
                  value={form.bankAccountName || ''}
                  onChange={(e) => setForm({ ...form, bankAccountName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">رقم الحساب</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.bankAccountNumber || ''}
                  onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">رقم الآيبان (IBAN)</label>
                <input
                  type="text"
                  dir="ltr"
                  value={form.bankIban || ''}
                  onChange={(e) => setForm({ ...form, bankIban: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
                />
              </div>
            </div>
          </div>

          <div className="border-t border-[#F4EFF9] pt-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#1E162B]">إعدادات العربون العامة (الافتراضية للطلبات)</h2>
              <p className="text-xs text-[#6E6282] mt-0.5">
                يُحسب العربون والمتبقي على الخادم تلقائياً دون أي أرقام افتراضية. ويمكن تخصيص أو تعطيل العربون لكل باقة أو خدمة على حدة.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 text-sm font-bold text-[#2B1D42] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(form.depositEnabled)}
                onChange={(e) => setForm({ ...form, depositEnabled: e.target.checked })}
              />
              <span>تفعيل نظام العربون على مستوى المتجر</span>
            </label>

            {form.depositEnabled && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#FAF7FE] border border-[#E6D9F5] rounded-2xl p-4">
                <div>
                  <label className="block text-xs font-semibold mb-1">نوع العربون</label>
                  <select
                    value={form.depositType || 'percentage'}
                    onChange={(e) =>
                      setForm({ ...form, depositType: e.target.value as DepositType })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
                  >
                    <option value="percentage">نسبة مئوية (٪ من الإجمالي)</option>
                    <option value="fixed">مبلغ ثابت (ر.س)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    {(form.depositType || 'percentage') === 'fixed'
                      ? 'قيمة العربون الثابتة (ر.س) *'
                      : 'نسبة العربون المئوية (٪) *'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={(form.depositType || 'percentage') === 'fixed' ? undefined : 100}
                    step="any"
                    required
                    placeholder="أدخلي القيمة المطلوبة..."
                    value={form.depositValue ?? ''}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        depositValue: e.target.value === '' ? null : Number(e.target.value),
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white tabular-nums"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="border-t border-[#F4EFF9] pt-5 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">تذكير المبلغ المتبقي والعرض الموسمي</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">تذكير العميل بالمتبقي قبل المناسبة (أيام، 0 = تعطيل)</label>
              <input type="number" min={0} max={60} value={form.depositReminderDays ?? 3}
                onChange={(e) => setForm({ ...form, depositReminderDays: Number(e.target.value || 0) })}
                className="w-full sm:w-56 px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums" />
            </div>
            {(() => { const offer = form.seasonalOffer || { enabled: false, title: '', subtitle: '', discountPercent: 0, startsAt: '', endsAt: '', targetLink: '/packages' };
              const setOffer = (patch: Partial<typeof offer>) => setForm({ ...form, seasonalOffer: { ...offer, ...patch } });
              return (<div className="space-y-3 bg-[#FAF7FE] border border-[#E6D9F5] rounded-2xl p-4">
                <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer">
                  <input type="checkbox" checked={Boolean(offer.enabled)} onChange={(e) => setOffer({ enabled: e.target.checked })} />
                  <span>تفعيل بنر العرض الموسمي (يظهر فقط داخل فترته)</span>
                </label>
                {offer.enabled && (<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input value={offer.title} onChange={(e) => setOffer({ title: e.target.value })} placeholder="عنوان العرض *" className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white" />
                  <input value={offer.subtitle} onChange={(e) => setOffer({ subtitle: e.target.value })} placeholder="وصف قصير" className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white" />
                  <label className="text-xs font-semibold">خصم العرض ٪<input type="number" min={0} max={90} value={offer.discountPercent} onChange={(e) => setOffer({ discountPercent: Number(e.target.value || 0) })} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white tabular-nums" /></label>
                  <input value={offer.targetLink} onChange={(e) => setOffer({ targetLink: e.target.value })} placeholder="/packages" dir="ltr" className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white text-right" />
                  <label className="text-xs font-semibold">يبدأ<input type="datetime-local" value={offer.startsAt?.slice(0,16) || ''} onChange={(e) => setOffer({ startsAt: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white" /></label>
                  <label className="text-xs font-semibold">ينتهي<input type="datetime-local" value={offer.endsAt?.slice(0,16) || ''} onChange={(e) => setOffer({ endsAt: e.target.value })} className="mt-1 w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white" /></label>
                </div>)}
              </div>); })()}
          </div>

          <div className="border-t border-[#F4EFF9] pt-5 space-y-4">
            <div>
              <h2 className="text-base font-bold text-[#1E162B]">عرض السعر والباقة المخصصة</h2>
              <p className="text-xs text-[#6E6282] mt-0.5">كل القيم صفرية افتراضياً ولا تُفعّل إلا بقرار الإدارة.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {([
                ['taxPercent', 'الضريبة ٪', 100],
                ['transportFeeMakkah', 'تنقل مكة (ر.س)', undefined],
                ['transportFeeJeddah', 'تنقل جدة (ر.س)', undefined],
                ['quoteValidityDays', 'صلاحية عرض السعر (أيام)', 365],
                ['customBundleDiscountPercent', 'خصم الباقة المخصصة ٪', 90],
              ] as const).map(([key, label, max]) => (
                <div key={key}>
                  <label className="block text-xs font-semibold mb-1">{label}</label>
                  <input type="number" min={0} max={max} step="any" value={Number(form[key] || 0)}
                    onChange={(e) => setForm({ ...form, [key]: Number(e.target.value || 0) })}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums" />
                </div>
              ))}
              {([
                ['guestThreshold', 'عتبة عدد الحضور'],
                ['guestPercentPer100', 'زيادة الحضور ٪ لكل 100 فوق العتبة'],
                ['baseDurationHours', 'الساعات الأساسية'],
                ['durationPercentPerHour', 'زيادة المدة ٪ لكل ساعة إضافية'],
                ['cityPercentMakkah', 'تعديل مدينة مكة ٪'],
                ['cityPercentJeddah', 'تعديل مدينة جدة ٪'],
              ] as const).map(([key, label]) => (
                <div key={key}>
                  <label className="block text-xs font-semibold mb-1">{label}</label>
                  <input type="number" min={0} step="any"
                    value={Number((form.pricingAdjustments || {})[key] || 0)}
                    onChange={(e) => setForm({ ...form, pricingAdjustments: { ...(form.pricingAdjustments || {}), [key]: Number(e.target.value || 0) } })}
                    className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm tabular-nums" />
                </div>
              ))}
            </div>
            <label className="inline-flex items-center gap-2 text-sm font-bold cursor-pointer">
              <input type="checkbox" checked={Boolean(form.onlinePaymentEnabled)}
                onChange={(e) => setForm({ ...form, onlinePaymentEnabled: e.target.checked })} />
              <span>إظهار الدفع الإلكتروني عند ربط مزود دفع فعلي</span>
            </label>
          </div>

          <div className="border-t border-[#F4EFF9] pt-5 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">السياسات والشروط</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">سياسة الدفع النقدي (كاش)</label>
              <textarea
                rows={2}
                value={form.cashPaymentPolicy || ''}
                onChange={(e) => setForm({ ...form, cashPaymentPolicy: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">سياسة الحجز</label>
              <textarea
                rows={3}
                value={form.bookingPolicy || ''}
                onChange={(e) => setForm({ ...form, bookingPolicy: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">سياسة الإلغاء والاسترداد</label>
              <textarea
                rows={3}
                value={form.cancellationPolicy || ''}
                onChange={(e) => setForm({ ...form, cancellationPolicy: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">شروط الاستخدام</label>
              <textarea
                rows={3}
                value={form.termsOfUse || ''}
                onChange={(e) => setForm({ ...form, termsOfUse: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">سياسة الخصوصية</label>
              <textarea
                rows={3}
                value={form.privacyPolicy || ''}
                onChange={(e) => setForm({ ...form, privacyPolicy: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-6 py-3 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ جميع الإعدادات'}
          </button>
        </form>
      )}

      {tab === 'content' && (
        <div className="space-y-6">
          <form onSubmit={handleSaveSettings} className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">محتوى الصفحة الرئيسية ومن نحن</h2>
            <div>
              <label className="block text-xs font-semibold mb-1">العنوان الرئيسي (Hero)</label>
              <input
                type="text"
                value={form.heroTitle || ''}
                onChange={(e) => setForm({ ...form, heroTitle: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">الوصف الترحيبي</label>
              <textarea
                rows={2}
                value={form.heroSubtitle || ''}
                onChange={(e) => setForm({ ...form, heroSubtitle: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <div className="flex items-center gap-3">
              <label className="px-4 py-2 rounded-xl border border-[#D4C2EB] text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="w-4 h-4" />
                <span>تغيير الصورة الترحيبية</span>
                <input type="file" accept="image/*" onChange={handleHeroUpload} className="hidden" />
              </label>
              <span className="text-xs text-[#6E6282]">يمكنك أيضاً تعديل محتوى «من نحن» أدناه</span>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">محتوى صفحة من نحن</label>
              <textarea
                rows={4}
                value={form.aboutContent || ''}
                onChange={(e) => setForm({ ...form, aboutContent: e.target.value })}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
            >
              حفظ النصوص والصور
            </button>
          </form>

          {/* FAQs Management */}
          <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">إدارة الأسئلة الشائعة</h2>
            <form onSubmit={handleAddFaq} className="space-y-3">
              <input
                type="text"
                required
                placeholder="السؤال..."
                value={faqQ}
                onChange={(e) => setFaqQ(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
              <textarea
                rows={2}
                required
                placeholder="الإجابة..."
                value={faqA}
                onChange={(e) => setFaqA(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>إضافة سؤال</span>
              </button>
            </form>
            <div className="space-y-2 pt-2">
              {faqs.map((f) => (
                <div
                  key={f.id}
                  className="p-3 rounded-xl border border-[#E9DFF5] flex items-start justify-between gap-3 text-sm"
                >
                  <div>
                    <p className="font-bold text-[#1E162B]">{f.question}</p>
                    <p className="text-xs text-[#5A4E6E] mt-1">{f.answer}</p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      if (user) {
                        await adminDeleteFaq(f.id, user.uid, user.email || 'admin');
                        await refreshCatalog();
                      }
                    }}
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Reviews Management */}
          <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">إدارة آراء العملاء</h2>
            <form onSubmit={handleAddReview} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                required
                placeholder="اسم العميل"
                value={revName}
                onChange={(e) => setRevName(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
              <select
                value={revCity}
                onChange={(e) => setRevCity(e.target.value as CityCode)}
                className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
              >
                <option value="jeddah">جدة</option>
                <option value="makkah">مكة المكرمة</option>
              </select>
              <input
                type="text"
                required
                placeholder="نوع المناسبة"
                value={revEvent}
                onChange={(e) => setRevEvent(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
              <textarea
                rows={2}
                required
                placeholder="نص التقييم..."
                value={revComment}
                onChange={(e) => setRevComment(e.target.value)}
                className="sm:col-span-3 px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <Plus className="w-4 h-4" />
                <span>نشر التقييم</span>
              </button>
            </form>
            {pendingReviews.length > 0 && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 space-y-3">
                <h3 className="text-sm font-bold text-amber-800 inline-flex items-center gap-1.5">
                  <Clock className="w-4 h-4" />
                  <span>تقييمات بانتظار الاعتماد ({pendingReviews.length})</span>
                </h3>
                <p className="text-xs text-amber-700">
                  هذه التقييمات لا تظهر في المتجر حتى تعتمديها؛ الرفض يحذفها نهائياً.
                </p>
                <div className="space-y-2">
                  {pendingReviews.map((r) => (
                    <div
                      key={r.id}
                      className="p-3 rounded-xl border border-amber-200 bg-white flex flex-wrap items-start justify-between gap-3 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-[#1E162B] flex flex-wrap items-center gap-2">
                          <span>
                            {r.customerName} ({r.eventType} · {CITY_LABELS[r.city] ?? r.city})
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                            بانتظار الاعتماد
                          </span>
                          <span className="text-xs text-[#A67F31] tabular-nums">
                            {'★'.repeat(Math.max(0, Math.min(5, Math.round(r.rating || 0))))}
                          </span>
                        </p>
                        <p className="text-xs text-[#5A4E6E] mt-1">{r.comment}</p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleApproveReview(r)}
                          disabled={reviewBusyId !== null}
                          className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <Check className="w-4 h-4" />
                          <span>{reviewBusyId === r.id ? 'جارٍ الاعتماد...' : 'اعتماد ونشر'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRejectReview(r)}
                          disabled={reviewBusyId !== null}
                          className="px-3.5 py-2 rounded-xl bg-white border border-red-200 text-red-600 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <X className="w-4 h-4" />
                          <span>رفض (حذف)</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2 pt-2">
              <h3 className="text-sm font-bold text-[#1E162B]">
                التقييمات المعتمدة والمنشورة ({approvedReviews.length})
              </h3>
              {approvedReviews.length === 0 && (
                <p className="text-xs text-[#6E6282]">لا توجد تقييمات معتمدة بعد.</p>
              )}
              {approvedReviews.map((r) => (
                <div
                  key={r.id}
                  className="p-3 rounded-xl border border-[#E9DFF5] flex items-start justify-between gap-3 text-sm"
                >
                  <div>
                    <p className="font-bold text-[#1E162B] flex flex-wrap items-center gap-2">
                      <span>
                        {r.customerName} ({r.eventType} · {CITY_LABELS[r.city] ?? r.city})
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                        معتمدة
                      </span>
                      <span className="text-xs text-[#A67F31] tabular-nums">
                        {'★'.repeat(Math.max(0, Math.min(5, Math.round(r.rating || 0))))}
                      </span>
                    </p>
                    <p className="text-xs text-[#5A4E6E] mt-1">{r.comment}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRejectReview(r)}
                    disabled={reviewBusyId !== null}
                    className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg disabled:opacity-50"
                    aria-label={`حذف تقييم ${r.customerName}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-6">
          {isSuperAdmin ? (
          <form onSubmit={handleAssignAdmin} className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">منح صلاحية مدير / موظف</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                dir="ltr"
                placeholder="UID المستخدم (اختياري مع البريد)"
                value={staffUid}
                onChange={(e) => setStaffUid(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
              <input
                type="email"
                dir="ltr"
                placeholder="البريد الإلكتروني"
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm text-right"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold"
              >
                منح الصلاحية
              </button>
            </div>
          </form>
          ) : (
            <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6">
              <h2 className="text-base font-bold text-[#1E162B]">صلاحيات المشرفين</h2>
              <p className="text-sm text-[#5A4E6E] mt-2">منح صلاحيات الإدارة أو تعديلها متاح للمدير الأعلى فقط.</p>
            </section>
          )}

          <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
            <h2 className="text-base font-bold text-[#1E162B]">سجل العمليات الإدارية</h2>
            <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
              {auditLogs.length === 0 ? (
                <p className="text-[#6E6282]">لا توجد عمليات مسجلة بعد.</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="p-3 rounded-xl bg-[#FCFBFD] border border-[#F4EFF9]">
                    <div className="flex justify-between font-bold text-[#1E162B]">
                      <span>{log.action}</span>
                      <span dir="ltr">{log.actorEmail}</span>
                    </div>
                    <p className="text-[#5A4E6E] mt-1">
                      {log.entityType} · {log.entityId} {log.details ? `— ${log.details}` : ''}
                    </p>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
};

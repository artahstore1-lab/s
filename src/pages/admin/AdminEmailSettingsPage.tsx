import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCircle2,
  Copy,
  Globe,
  Info,
  Lock,
  Mail,
  Power,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Webhook,
  Wifi,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  adminFetchEmailLogs,
  adminFetchEmailSettings,
  adminRetryFailedEmails,
  adminRetrySingleEmailLog,
  adminSaveEmailSettings,
  adminSendTestEmail,
  adminTestEmailConnection,
  adminToggleEmailNotifications,
  adminVerifySendingDomain,
} from '../../lib/storeApi';
import type {
  EmailLogStatus,
  EmailNotificationLog,
  EmailNotificationPreferences,
  EmailSettingsView,
  ResendConnectionStatus,
  ResendDomainStatus,
} from '../../types/ertah';

const DEFAULT_PREFS: EmailNotificationPreferences = {
  newOrder: true,
  newBooking: true,
  newBankTransfer: true,
  bookingConfirmed: true,
  bookingCancelled: true,
  emailFailed: true,
};

function connectionBadge(status: ResendConnectionStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'connected':
      return { label: 'متصل', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'disconnected':
      return { label: 'غير متصل', classes: 'bg-gray-100 text-gray-700 border-gray-200' };
    case 'error':
      return { label: 'يوجد خطأ', classes: 'bg-red-50 text-red-700 border-red-200' };
    default:
      return { label: 'يحتاج إلى إعداد', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
  }
}

function domainBadge(status: ResendDomainStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'verified':
      return { label: 'تم التحقق (موثق)', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'pending':
      return { label: 'قيد التحقق (DNS)', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'test_mode':
      return {
        label: 'وضع الاختبار (onboarding@resend.dev)',
        classes: 'bg-[#FAF6EC] text-[#8A641D] border-[#D4AF63]/60',
      };
    case 'needs_setup':
      return { label: 'يحتاج إلى إعداد', classes: 'bg-amber-50 text-amber-800 border-amber-200' };
    default:
      return { label: 'النطاق غير موثق', classes: 'bg-red-50 text-red-700 border-red-200' };
  }
}

function dnsRecordStatusBadge(status: string): { label: string; classes: string } {
  const s = (status || '').toLowerCase();
  if (s === 'verified') {
    return { label: 'موثق', classes: 'bg-emerald-50 text-emerald-700' };
  }
  if (s === 'failed') {
    return { label: 'فشل', classes: 'bg-red-50 text-red-700' };
  }
  if (s === 'test_mode') {
    return { label: 'وضع الاختبار', classes: 'bg-[#FAF6EC] text-[#8A641D]' };
  }
  if (s === 'not_allowed') {
    return { label: 'نطاق غير مدعوم', classes: 'bg-red-50 text-red-700' };
  }
  if (s === 'not_found') {
    return { label: 'غير مضاف', classes: 'bg-amber-50 text-amber-800' };
  }
  return { label: 'بانتظار التحقق', classes: 'bg-amber-50 text-amber-800' };
}

function logStatusBadge(status: EmailLogStatus): { label: string; classes: string } {
  switch (status) {
    case 'sending':
      return { label: 'قيد الإرسال', classes: 'bg-[#F4EFF9] text-[#5B3A8C]' };
    case 'accepted':
    case 'sent':
      return { label: 'تم قبول الإرسال', classes: 'bg-blue-50 text-blue-700' };
    case 'delivered':
      return { label: 'تم التسليم', classes: 'bg-emerald-50 text-emerald-700' };
    case 'pending_retry':
      return { label: 'بانتظار إعادة المحاولة', classes: 'bg-amber-50 text-amber-800' };
    case 'failed':
      return { label: 'فشل الإرسال', classes: 'bg-red-50 text-red-700' };
    case 'disabled':
      return { label: 'معطّل', classes: 'bg-gray-100 text-gray-600' };
    default:
      return { label: status, classes: 'bg-gray-100 text-gray-600' };
  }
}

export const AdminEmailSettingsPage: React.FC = () => {
  const { showToast } = useApp();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  const [verifyingDomain, setVerifyingDomain] = useState(false);
  const [togglingNotif, setTogglingNotif] = useState(false);
  const [retryingAll, setRetryingAll] = useState(false);
  const [retryingRowId, setRetryingRowId] = useState<string | null>(null);

  const [meta, setMeta] = useState<EmailSettingsView | null>(null);
  const [logs, setLogs] = useState<EmailNotificationLog[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);

  // Non-secret public email configuration fields (secrets live strictly in Edge Function Secrets / server .env)
  const [senderEmail, setSenderEmail] = useState('');
  const [fromName, setFromName] = useState('متجر ارتاح ERTAH');
  const [recipientEmail, setRecipientEmail] = useState('artah.store1@gmail.com');
  const [replyTo, setReplyTo] = useState('');
  const [sendingDomain, setSendingDomain] = useState('');
  const [webhooksEnabled, setWebhooksEnabled] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [prefs, setPrefs] = useState<EmailNotificationPreferences>(DEFAULT_PREFS);

  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    messageId?: string;
    deliveryNote?: string;
  } | null>(null);

  const syncFormFromView = useCallback((s: EmailSettingsView) => {
    setMeta(s);
    setRecipientEmail(s.recipientEmail || 'artah.store1@gmail.com');
    setSenderEmail(s.senderEmail || '');
    setFromName(s.fromName || 'متجر ارتاح ERTAH');
    setReplyTo(s.replyTo || '');
    setSendingDomain(s.sendingDomain || '');
    setWebhooksEnabled(Boolean(s.webhooksEnabled));
    setNotificationsEnabled(Boolean(s.notificationsEnabled));
    setPrefs(s.notificationPreferences || DEFAULT_PREFS);
  }, []);

  const loadLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const list = await adminFetchEmailLogs();
      setLogs(list);
    } catch {
      // Non-blocking if migration pending
    } finally {
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const s = await adminFetchEmailSettings();
        syncFormFromView(s);
        await loadLogs();
      } catch (err) {
        setFeedback({
          ok: false,
          message: err instanceof Error ? err.message : 'تعذر تحميل إعدادات البريد.',
        });
      } finally {
        setLoading(false);
      }
    })();
  }, [loadLogs, syncFormFromView]);

  const senderIsConsumerMail = useMemo(() => {
    const clean = senderEmail.trim().toLowerCase();
    return /@(gmail|googlemail|yahoo|hotmail|outlook|live|icloud)\.com$/i.test(clean);
  }, [senderEmail]);

  const senderIsResendTest = useMemo(
    () => senderEmail.trim().toLowerCase() === 'onboarding@resend.dev',
    [senderEmail]
  );

  const webhookEndpointUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/api/webhooks/resend';
    return `${window.location.origin}/api/webhooks/resend`;
  }, []);

  const handleCopyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      showToast(`تم نسخ ${label}`);
    } catch {
      showToast('تعذر النسخ تلقائياً');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const saved = await adminSaveEmailSettings({
        provider: 'resend',
        recipientEmail: recipientEmail.trim(),
        senderEmail: senderEmail.trim(),
        fromName: fromName.trim() || 'متجر ارتاح ERTAH',
        replyTo: replyTo.trim(),
        sendingDomain: sendingDomain.trim().toLowerCase(),
        webhooksEnabled,
        notificationsEnabled,
        notificationPreferences: prefs,
      });
      syncFormFromView(saved);
      setFeedback({
        ok: true,
        message: 'تم حفظ إعدادات البريد في قاعدة البيانات (مع إبقاء المفاتيح السرية في أسرار الخادم فقط).',
      });
      showToast('تم حفظ إعدادات البريد بنجاح');
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر حفظ إعدادات البريد.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setFeedback(null);
    try {
      const res = await adminTestEmailConnection();
      if (res.settings) syncFormFromView(res.settings);
      setFeedback({ ok: res.ok, message: res.details });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'فشل اختبار الاتصال بـ Resend.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleVerifyDomain = async () => {
    setVerifyingDomain(true);
    setFeedback(null);
    try {
      const res = await adminVerifySendingDomain(sendingDomain.trim() || undefined);
      if (res.settings) syncFormFromView(res.settings);
      setFeedback({ ok: res.ok, message: res.details });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر التحقق من نطاق الإرسال.',
      });
    } finally {
      setVerifyingDomain(false);
    }
  };

  const handleSendTest = async () => {
    setSendingTest(true);
    setFeedback(null);
    try {
      const res = await adminSendTestEmail();
      if (res.settings) syncFormFromView(res.settings);
      if (res.ok) {
        setFeedback({
          ok: true,
          message: `تم قبول رسالة الاختبار للإرسال إلى ${res.recipientEmail || recipientEmail}.`,
          messageId: res.messageId,
          deliveryNote:
            res.deliveryNote ||
            'نجاح قبول الرسالة من Resend يعني إدراجها في طابور الإرسال؛ ويتأكد الوصول الفعلي لصندوق البريد عبر Webhooks أو فحص البريد الوارد.',
        });
      } else {
        setFeedback({
          ok: false,
          message: res.error || 'تعذر إرسال الرسالة التجريبية.',
        });
      }
      await loadLogs();
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر إرسال الرسالة التجريبية.',
      });
    } finally {
      setSendingTest(false);
    }
  };

  const handleSetNotificationsEnabled = async (nextVal: boolean) => {
    setTogglingNotif(true);
    setFeedback(null);
    try {
      const updated = await adminToggleEmailNotifications(nextVal);
      syncFormFromView(updated);
      setFeedback({
        ok: true,
        message: nextVal
          ? 'تم تفعيل إشعارات الطلبات التلقائية.'
          : 'تم إيقاف إشعارات الطلبات التلقائية.',
      });
      showToast(nextVal ? 'تم تفعيل الإشعارات' : 'تم إيقاف الإشعارات');
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر تحديث حالة الإشعارات.',
      });
    } finally {
      setTogglingNotif(false);
    }
  };

  const handleRetryFailedAll = async () => {
    setRetryingAll(true);
    setFeedback(null);
    try {
      const res = await adminRetryFailedEmails();
      await loadLogs();
      setFeedback({
        ok: res.failed === 0,
        message:
          res.total === 0
            ? 'لا توجد رسائل فاشلة أو معلقة لإعادة المحاولة حالياً.'
            : `تمت معالجة ${res.total} رسالة: نجح قبول ${res.succeeded}، فشل ${res.failed}، وتم تخطي ${res.skipped} لمنع التكرار.`,
      });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر إعادة محاولة الرسائل الفاشلة.',
      });
    } finally {
      setRetryingAll(false);
    }
  };

  const handleRetrySingle = async (logId: string) => {
    setRetryingRowId(logId);
    try {
      const res = await adminRetrySingleEmailLog(logId);
      await loadLogs();
      if (res.ok) {
        showToast('تم قبول إعادة الإرسال بنجاح');
      } else {
        showToast(res.emailError || 'فشلت إعادة الإرسال');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إعادة الإرسال');
    } finally {
      setRetryingRowId(null);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-[#E9DFF5] p-10 text-center text-sm text-[#5A4E6E]">
        جارٍ تحميل إعدادات البريد الإلكتروني – Resend...
      </div>
    );
  }

  const connStatus = connectionBadge(meta?.connectionStatus || 'needs_setup');
  const domStatus = domainBadge(meta?.domainStatus || 'needs_setup');
  const dkimBadge = dnsRecordStatusBadge(meta?.dkimStatus || 'unknown');
  const spfBadge = dnsRecordStatusBadge(meta?.spfStatus || 'unknown');
  const sendingStateBadge = !notificationsEnabled
    ? { label: 'غير متصل / متوقف', classes: 'bg-gray-100 text-gray-700 border-gray-200' }
    : meta?.lastError
      ? { label: 'يوجد خطأ', classes: 'bg-red-50 text-red-700 border-red-200' }
      : meta?.connectionStatus === 'connected'
        ? { label: 'مفعل وجاهز', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
        : { label: 'يحتاج إلى إعداد', classes: 'bg-amber-50 text-amber-800 border-amber-200' };

  const failedLogsCount = logs.filter(
    (l) => l.status === 'failed' || l.status === 'pending_retry'
  ).length;

  return (
    <div className="max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B] flex items-center gap-2.5">
            <Mail className="w-6 h-6 text-[#6D4C9E]" />
            <span>إعدادات البريد الإلكتروني – Resend</span>
          </h1>
          <p className="text-sm text-[#5A4E6E] mt-1">
            ربط فعلي لخدمة Resend عبر الخادم وSupabase لإشعارات الطلبات وتوثيق نطاق الإرسال وسجل التسليم.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={togglingNotif || notificationsEnabled}
            onClick={() => void handleSetNotificationsEnabled(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-45 inline-flex items-center gap-1.5"
          >
            <Power className="w-3.5 h-3.5" />
            <span>تفعيل إشعارات الطلبات</span>
          </button>
          <button
            type="button"
            disabled={togglingNotif || !notificationsEnabled}
            onClick={() => void handleSetNotificationsEnabled(false)}
            className="px-3.5 py-2 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs font-bold hover:bg-red-100 disabled:opacity-45 inline-flex items-center gap-1.5"
          >
            <PowerOff className="w-3.5 h-3.5" />
            <span>إيقاف إشعارات الطلبات</span>
          </button>
        </div>
      </div>

      {/* Main Overview Status Card */}
      <section className="bg-white rounded-3xl border border-[#E9DFF5] p-6 shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#F4EFF9]">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#F4EFF9] text-[#6D4C9E] flex items-center justify-center font-bold text-base">
              R
            </div>
            <div>
              <p className="text-xs text-[#6E6282]">اسم الخدمة</p>
              <h2 className="text-lg font-bold text-[#1E162B]">{meta?.serviceName || 'Resend'}</h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <span className={`px-3 py-1.5 rounded-full border ${connStatus.classes}`}>
              حالة الاتصال: {connStatus.label}
            </span>
            <span className={`px-3 py-1.5 rounded-full border ${domStatus.classes}`}>
              النطاق: {domStatus.label}
            </span>
            <span className={`px-3 py-1.5 rounded-full border ${sendingStateBadge.classes}`}>
              إرسال الرسائل: {sendingStateBadge.label}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] space-y-1.5">
            <p className="font-bold text-[#4C2C7A]">آخر رسالة تم إرسالها</p>
            {meta?.lastSentAt ? (
              <>
                <p className="text-[#1E162B] font-semibold">{meta.lastSentSubject || '—'}</p>
                <p className="text-[#5A4E6E]">
                  المستلم: <span dir="ltr">{meta.lastSentRecipient || '—'}</span>
                </p>
                <p className="text-[#5A4E6E]">
                  التوقيت: {new Date(meta.lastSentAt).toLocaleString('ar-SA')}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {meta.lastSentMessageId && (
                    <span className="px-2 py-0.5 rounded-md bg-[#F4EFF9] text-[#5B3A8C] font-mono" dir="ltr">
                      ID: {meta.lastSentMessageId}
                    </span>
                  )}
                  {meta.lastDeliveryStatus && (
                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-bold">
                      {meta.lastDeliveryStatus === 'delivered'
                        ? 'تم التسليم لصندوق البريد'
                        : meta.lastDeliveryStatus === 'accepted'
                          ? 'تم قبول الإرسال (بانتظار التسليم)'
                          : 'فشل الإرسال'}
                    </span>
                  )}
                </div>
              </>
            ) : (
              <p className="text-[#6E6282]">لم تُرسل أي رسالة ناجحة عبر Resend بعد.</p>
            )}
          </div>

          <div
            className={`p-4 rounded-2xl border space-y-1.5 ${
              meta?.lastError
                ? 'bg-red-50/70 border-red-200'
                : 'bg-[#FCFBFD] border-[#E9DFF5]'
            }`}
          >
            <p className="font-bold text-[#1E162B]">آخر خطأ مسجل</p>
            {meta?.lastError ? (
              <p className="text-red-700 leading-relaxed">{meta.lastError}</p>
            ) : (
              <p className="text-[#6E6282]">لا توجد أخطاء مسجلة حالياً.</p>
            )}
            {meta?.lastTestedAt && (
              <p className="text-[11px] text-[#6E6282] pt-1">
                آخر فحص اتصال: {new Date(meta.lastTestedAt).toLocaleString('ar-SA')}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-2xl border px-4 py-3.5 text-sm space-y-1.5 ${
            feedback.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.ok ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <p className="font-bold">{feedback.message}</p>
              {feedback.messageId && (
                <p className="text-xs font-mono" dir="ltr">
                  Resend Message ID: {feedback.messageId}
                </p>
              )}
              {feedback.deliveryNote && (
                <p className="text-xs opacity-90">{feedback.deliveryNote}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Security Notice */}
      <div className="rounded-2xl bg-[#FAF7FE] border border-[#E6D9F5] p-4 text-xs sm:text-sm text-[#3B2660] flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-[#6D4C9E] shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p className="font-bold">حماية المفاتيح السرية وصلاحية المدير</p>
          <p className="text-xs text-[#5A4E6E] leading-relaxed">
            مفاتيح <span dir="ltr">RESEND_API_KEY</span> و<span dir="ltr">RESEND_WEBHOOK_SECRET</span> لا تُخزن مطلقاً في جداول قاعدة البيانات ولا تُرسل من المتصفح، بل تُدار حصراً عبر <span dir="ltr">Supabase Edge Function Secrets</span> أو متغيرات بيئة الخادم.
          </p>
        </div>
      </div>

      {/* Resend Configuration Form */}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-3xl border border-[#E9DFF5] p-6 space-y-6"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#F4EFF9] pb-3">
          <h2 className="text-lg font-bold text-[#1E162B]">إعدادات ربط Resend</h2>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-[#FAF6EC] border border-[#D4AF63]/50 text-[#8A641D]">
            الخدمة: Resend + Supabase Edge Functions
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1. Resend API Key Secret Status (Read-Only) */}
          <div className="md:col-span-2 space-y-2 p-4 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1E162B] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#6D4C9E]" />
                <span>1. حالة مفتاح Resend API Key (أسرار الخادم فقط)</span>
              </span>
              {meta?.hasResendApiKey ? (
                <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-0.5 rounded-full">
                  مهيأ في أسرار الخادم / Edge Function Secrets
                </span>
              ) : (
                <span className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-0.5 rounded-full">
                  غير مضاف بعد — أضفه في Supabase Edge Function Secrets
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#5A4E6E] leading-relaxed">
              لإضافة المفتاح أو تدويره دون حفظه في قاعدة البيانات، نفِّذ في الطرفية:{' '}
              <code className="px-2 py-0.5 rounded bg-white border border-[#E9DFF5] font-mono text-[#4C2C7A]" dir="ltr">
                supabase secrets set RESEND_API_KEY=re_xxxxxxxx
              </code>
            </p>
          </div>

          {/* 2. From Email */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-xs font-bold text-[#1E162B]">
                2. عنوان البريد المرسل (From Email) *
              </label>
              <button
                type="button"
                onClick={() => {
                  setSenderEmail('onboarding@resend.dev');
                  setSendingDomain('');
                }}
                className="text-[11px] font-bold text-[#6D4C9E] hover:underline"
              >
                استخدام بريد اختبار Resend
              </button>
            </div>
            <input
              type="email"
              dir="ltr"
              placeholder="orders@ertah.sa"
              value={senderEmail}
              onChange={(e) => setSenderEmail(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
            {senderIsConsumerMail && (
              <p className="text-[11px] text-red-700 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  بريد Gmail/Yahoo ليس نطاق إرسال موثقاً في Resend؛ يلزم نطاق خاص أو onboarding@resend.dev للاختبار.
                </span>
              </p>
            )}
            {senderIsResendTest && (
              <p className="text-[11px] text-[#8A641D] font-semibold flex items-center gap-1">
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>
                  وضع الاختبار من Resend مقيد بالإرسال لصاحب الحساب حتى يتم توثيق نطاق المتجر الخاص.
                </span>
              </p>
            )}
          </div>

          {/* 3. From Name */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#1E162B]">
              3. اسم المرسل (From Name)
            </label>
            <input
              type="text"
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="متجر ارتاح ERTAH"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          {/* 4. To Email */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#1E162B]">
              4. البريد المستلم للطلبات (To Email) *
            </label>
            <input
              type="email"
              required
              dir="ltr"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="artah.store1@gmail.com"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          {/* 5. Reply-To */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#1E162B]">
              5. بريد الرد (Reply-To)
            </label>
            <input
              type="email"
              dir="ltr"
              value={replyTo}
              onChange={(e) => setReplyTo(e.target.value)}
              placeholder="artah.store1@gmail.com"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          {/* 6. Sending Domain */}
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-[#1E162B]">
              6. نطاق الإرسال (Domain)
            </label>
            <input
              type="text"
              dir="ltr"
              value={sendingDomain}
              onChange={(e) => setSendingDomain(e.target.value)}
              placeholder="ertah.sa"
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#D4C2EB] text-sm"
            />
          </div>

          {/* 7. Webhook Secret Status (Read-Only) */}
          <div className="space-y-2 p-3.5 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1E162B] flex items-center gap-1.5">
                <Webhook className="w-3.5 h-3.5 text-[#6D4C9E]" />
                <span>7. مفتاح توقيع Webhooks</span>
              </span>
              {meta?.hasWebhookSecret ? (
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full">
                  مهيأ في أسرار الخادم
                </span>
              ) : (
                <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-2.5 py-0.5 rounded-full">
                  غير مضاف
                </span>
              )}
            </div>
            <p className="text-[11px] text-[#5A4E6E] leading-relaxed">
              يُحفظ سر التحقق في الخادم فقط عبر{' '}
              <code className="px-1.5 py-0.5 rounded bg-white border border-[#E9DFF5] font-mono text-[#4C2C7A]" dir="ltr">
                RESEND_WEBHOOK_SECRET
              </code>
            </p>
          </div>

          <div className="md:col-span-2 p-4 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] space-y-2">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-xs font-bold text-[#1E162B]">تفعيل استقبال Resend Webhooks</p>
                <p className="text-[11px] text-[#6E6282]">
                  يتحقق الخادم من توقيع Svix بواسطة Webhook Secret ويرفض أي حدث غير موثّق لتحديث حالات التسليم والارتداد تلقائياً.
                </p>
              </div>
              <input
                type="checkbox"
                checked={webhooksEnabled}
                onChange={(e) => setWebhooksEnabled(e.target.checked)}
                className="w-5 h-5 accent-[#6D4C9E]"
              />
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFE7F8] text-xs">
              <span className="text-[#5A4E6E]">رابط Webhook للاستخدام في Resend:</span>
              <div className="flex items-center gap-2">
                <code className="px-2.5 py-1 rounded-lg bg-white border border-[#E9DFF5] text-[#4C2C7A]" dir="ltr">
                  {webhookEndpointUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyText(webhookEndpointUrl, 'رابط Webhook')}
                  className="p-1.5 rounded-lg border border-[#D4C2EB] text-[#5B3A8C] hover:bg-[#F4EFF9]"
                  aria-label="نسخ رابط Webhook"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Control Buttons */}
        <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#F4EFF9]">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-bold hover:bg-[#5B3A8C] disabled:opacity-60"
          >
            {saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}
          </button>

          <button
            type="button"
            disabled={testingConn}
            onClick={() => void handleTestConnection()}
            className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] text-[#4C2C7A] text-sm font-bold hover:bg-[#F4EFF9] inline-flex items-center gap-2"
          >
            <Wifi className="w-4 h-4" />
            <span>{testingConn ? 'جارٍ الاختبار...' : 'اختبار الاتصال'}</span>
          </button>

          <button
            type="button"
            disabled={sendingTest}
            onClick={() => void handleSendTest()}
            className="px-4 py-2.5 rounded-xl bg-[#FAF6EC] border border-[#D4AF63]/70 text-[#8A641D] text-sm font-bold hover:brightness-95 inline-flex items-center gap-2"
          >
            <Send className="w-4 h-4" />
            <span>{sendingTest ? 'جارٍ الإرسال...' : 'إرسال رسالة تجريبية'}</span>
          </button>

          <button
            type="button"
            disabled={verifyingDomain}
            onClick={() => void handleVerifyDomain()}
            className="px-4 py-2.5 rounded-xl border border-[#D4C2EB] bg-[#FCFBFD] text-[#1E162B] text-sm font-bold hover:bg-[#F4EFF9] inline-flex items-center gap-2"
          >
            <Globe className="w-4 h-4 text-[#6D4C9E]" />
            <span>{verifyingDomain ? 'جارٍ التحقق...' : 'التحقق من نطاق الإرسال'}</span>
          </button>

          <button
            type="button"
            disabled={retryingAll}
            onClick={() => void handleRetryFailedAll()}
            className="px-4 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-sm font-bold hover:bg-amber-100 inline-flex items-center gap-2"
          >
            <RotateCcw className={`w-4 h-4 ${retryingAll ? 'animate-spin' : ''}`} />
            <span>
              {retryingAll
                ? 'جارٍ إعادة المحاولة...'
                : `إعادة محاولة الرسائل الفاشلة${failedLogsCount > 0 ? ` (${failedLogsCount})` : ''}`}
            </span>
          </button>
        </div>
      </form>

      {/* Sending Domain & DNS Records Verification Section */}
      <section className="bg-white rounded-3xl border border-[#E9DFF5] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#1E162B] flex items-center gap-2">
              <Globe className="w-5 h-5 text-[#6D4C9E]" />
              <span>إعدادات نطاق الإرسال وسجلات DNS</span>
            </h2>
            <p className="text-xs text-[#6E6282] mt-0.5">
              يتطلب الإرسال التجاري توثيق نطاق خاص في Resend وتفعيل سجلات DKIM وSPF.
            </p>
          </div>
          <button
            type="button"
            disabled={verifyingDomain}
            onClick={() => void handleVerifyDomain()}
            className="px-4 py-2 rounded-xl bg-[#F4EFF9] text-[#5B3A8C] text-xs font-bold hover:bg-[#E9DFF5] inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${verifyingDomain ? 'animate-spin' : ''}`} />
            <span>تحديث حالة التوثيق</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3.5 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <span className="text-[#6E6282] block">اسم النطاق</span>
            <span className="font-bold text-[#1E162B] mt-1 block" dir="ltr">
              {meta?.sendingDomain || (senderIsResendTest ? 'resend.dev (وضع الاختبار)' : 'غير محدد')}
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <span className="text-[#6E6282] block">حالة التوثيق</span>
            <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full font-bold border ${domStatus.classes}`}>
              {domStatus.label}
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <span className="text-[#6E6282] block">حالة DKIM</span>
            <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full font-bold ${dkimBadge.classes}`}>
              {dkimBadge.label}
            </span>
          </div>
          <div className="p-3.5 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5]">
            <span className="text-[#6E6282] block">حالة SPF</span>
            <span className={`inline-block mt-1 px-2.5 py-0.5 rounded-full font-bold ${spfBadge.classes}`}>
              {spfBadge.label}
            </span>
          </div>
        </div>

        {meta?.domainStatus !== 'verified' && (
          <div className="p-4 rounded-2xl bg-[#FAF6EC] border border-[#D4AF63]/50 text-xs text-[#6B4D15] leading-relaxed space-y-1">
            <p className="font-bold">تنبيه حول توثيق النطاق:</p>
            <p>
              إذا لم يكن لدى المتجر نطاق موثق بعد، يرجى إضافة نطاق المتجر (مثل <span dir="ltr">ertah.sa</span>) في لوحة تحكم Resend، ثم إضافة سجلات DNS (DKIM وSPF) لدى مزود النطاق والضغط على «تحديث حالة التوثيق». لا يمكن اعتماد <span dir="ltr">gmail.com</span> كنطاق إرسال موثق، بينما يُسمح بعنوان اختبار Resend (<span dir="ltr">onboarding@resend.dev</span>) للاختبار المقيد فقط.
            </p>
          </div>
        )}

        {meta?.dnsRecords && meta.dnsRecords.length > 0 ? (
          <div className="overflow-x-auto border border-[#E9DFF5] rounded-2xl">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-[#6E6282]">
                <tr>
                  <th className="py-2.5 px-3">السجل</th>
                  <th className="py-2.5 px-3">النوع</th>
                  <th className="py-2.5 px-3">الاسم / Host</th>
                  <th className="py-2.5 px-3">القيمة</th>
                  <th className="py-2.5 px-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EFF9]">
                {meta.dnsRecords.map((rec, idx) => {
                  const recStatus = dnsRecordStatusBadge(rec.status);
                  return (
                    <tr key={`${rec.record}-${rec.name}-${idx}`}>
                      <td className="py-2.5 px-3 font-bold text-[#4C2C7A]">{rec.record || 'DNS'}</td>
                      <td className="py-2.5 px-3 font-mono" dir="ltr">
                        {rec.type}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]" dir="ltr">
                        {rec.name}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px] max-w-xs truncate" dir="ltr">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate">{rec.value}</span>
                          <button
                            type="button"
                            onClick={() => void handleCopyText(rec.value, 'قيمة السجل')}
                            className="p-1 rounded hover:bg-[#F4EFF9] shrink-0"
                            aria-label="نسخ القيمة"
                          >
                            <Copy className="w-3 h-3 text-[#6D4C9E]" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className={`px-2 py-0.5 rounded-full font-bold ${recStatus.classes}`}>
                          {recStatus.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-xs text-[#6E6282]">
            ستظهر هنا سجلات DNS المطلوبة (DKIM وSPF) تلقائياً فور إضافة النطاق في Resend والضغط على «تحديث حالة التوثيق».
          </p>
        )}
      </section>

      {/* Granular Notification Type Toggles */}
      <section className="bg-white rounded-3xl border border-[#E9DFF5] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#1E162B] flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#6D4C9E]" />
              <span>إعدادات الإشعارات حسب الحدث</span>
            </h2>
            <p className="text-xs text-[#6E6282]">
              تحكم بتشغيل أو إيقاف كل نوع إشعار (احفظ الإعدادات بعد تعديل المفاتيح لاعتمادها في الخادم).
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full text-xs font-bold ${
              notificationsEnabled
                ? 'bg-emerald-50 text-emerald-700'
                : 'bg-gray-100 text-gray-600'
            }`}
          >
            الإرسال العام: {notificationsEnabled ? 'مفعّل' : 'متوقف'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {(
            [
              { key: 'newOrder', label: 'إشعار طلب جديد', desc: 'عند إرسال طلب باقة أو خدمة جديد' },
              { key: 'newBooking', label: 'إشعار حجز جديد', desc: 'عند إنشاء حجز مجدول من السلة' },
              {
                key: 'newBankTransfer',
                label: 'إشعار تحويل بنكي جديد',
                desc: 'عند رفع إيصال تحويل بنكي للمراجعة',
              },
              {
                key: 'bookingConfirmed',
                label: 'إشعار تأكيد الحجز',
                desc: 'عند اعتماد الحجز وتأكيده من المدير',
              },
              {
                key: 'bookingCancelled',
                label: 'إشعار إلغاء الحجز',
                desc: 'عند إلغاء الحجز من العميل أو الإدارة',
              },
              {
                key: 'emailFailed',
                label: 'إشعار فشل إرسال البريد',
                desc: 'تنبيه إداري فوري عند تعذر التسليم أو الارتداد',
              },
            ] as Array<{ key: keyof EmailNotificationPreferences; label: string; desc: string }>
          ).map((item) => (
            <label
              key={item.key}
              className="flex items-start justify-between gap-3 p-4 rounded-2xl bg-[#FCFBFD] border border-[#E9DFF5] cursor-pointer hover:border-[#D4C2EB]"
            >
              <div>
                <p className="text-xs font-bold text-[#1E162B]">{item.label}</p>
                <p className="text-[11px] text-[#6E6282] mt-0.5">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={prefs[item.key]}
                onChange={(e) =>
                  setPrefs((prev) => ({ ...prev, [item.key]: e.target.checked }))
                }
                className="w-4 h-4 mt-0.5 accent-[#6D4C9E]"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Email Logs Table */}
      <section className="bg-white rounded-3xl border border-[#E9DFF5] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[#1E162B]">سجل رسائل البريد الإلكتروني</h2>
            <p className="text-xs text-[#6E6282]">
              متابعة حالة كل رسالة (قيد الإرسال، تم قبول الإرسال، تم التسليم عبر Webhooks، فشل الإرسال، بانتظار إعادة المحاولة) دون تكرار الطلبات.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loadingLogs}
              className="px-3 py-1.5 rounded-xl border border-[#D4C2EB] text-xs font-bold text-[#5B3A8C] inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} />
              <span>تحديث السجل</span>
            </button>
          </div>
        </div>

        {logs.length === 0 ? (
          <p className="text-sm text-[#6E6282] py-6 text-center">
            لا توجد رسائل مسجلة في السجل بعد.
          </p>
        ) : (
          <div className="overflow-x-auto border border-[#E9DFF5] rounded-2xl">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-[#6E6282]">
                <tr>
                  <th className="py-3 px-3">رقم الرسالة</th>
                  <th className="py-3 px-3">رقم الطلب المرتبط</th>
                  <th className="py-3 px-3">البريد المستلم</th>
                  <th className="py-3 px-3">عنوان الرسالة</th>
                  <th className="py-3 px-3">تاريخ الإرسال</th>
                  <th className="py-3 px-3">حالة الإرسال</th>
                  <th className="py-3 px-3">رسالة الخطأ إن وجدت</th>
                  <th className="py-3 px-3">إجراء</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EFF9]">
                {logs.map((log) => {
                  const badge = logStatusBadge(log.status);
                  const canRetry =
                    log.status === 'failed' ||
                    log.status === 'pending_retry' ||
                    log.notificationType === 'test_email';
                  return (
                    <tr key={log.id} className="hover:bg-[#FCFBFD]">
                      <td className="py-3 px-3 font-mono text-[11px] text-[#5B3A8C]" dir="ltr">
                        {log.providerMessageId || log.id}
                      </td>
                      <td className="py-3 px-3 font-bold text-[#1E162B] tabular-nums" dir="ltr">
                        {log.orderNumber || '—'}
                      </td>
                      <td className="py-3 px-3" dir="ltr">
                        {log.recipientEmail}
                      </td>
                      <td className="py-3 px-3 max-w-52 truncate font-medium text-[#1E162B]">
                        {log.subject}
                      </td>
                      <td className="py-3 px-3 text-[#5A4E6E] whitespace-nowrap">
                        {new Date(log.sentAt || log.createdAt).toLocaleString('ar-SA')}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={`px-2.5 py-0.5 rounded-full font-bold ${badge.classes}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-red-700 max-w-56">
                        {log.errorMessage || (log.deliveredAt ? 'مؤكد التسليم' : '—')}
                      </td>
                      <td className="py-3 px-3">
                        {canRetry ? (
                          <button
                            type="button"
                            disabled={retryingRowId === log.id}
                            onClick={() => void handleRetrySingle(log.id)}
                            className="px-2.5 py-1 rounded-lg bg-[#F4EFF9] text-[#5B3A8C] font-bold hover:bg-[#E9DFF5] disabled:opacity-50 whitespace-nowrap"
                          >
                            {retryingRowId === log.id ? 'جارٍ...' : 'إعادة الإرسال'}
                          </button>
                        ) : (
                          <span className="text-[#9E92B2]">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

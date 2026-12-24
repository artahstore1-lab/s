import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  EmailLogStatus,
  EmailNotificationLog,
  EmailNotificationPreferences,
  EmailProvider,
  EmailSettingsView,
  PackageOrderRecord,
  ResendConnectionStatus,
  ResendDnsRecord,
  ResendDomainStatus,
} from '../src/types/ertah';
import {
  CITY_LABELS,
  ORDER_PAYMENT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
} from '../src/types/ertah';
import { readRuntimeEnv, verifySvixHmacSha256, type RuntimeEnv } from './runtimeEnv';

export interface SmtpAdapter {
  verify(cfg: {
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPass: string;
  }): Promise<void>;
  send(
    cfg: {
      smtpHost: string;
      smtpPort: number;
      smtpSecure: boolean;
      smtpUser: string;
      smtpPass: string;
    },
    message: {
      from: string;
      to: string;
      replyTo?: string;
      subject: string;
      text: string;
      html: string;
    }
  ): Promise<{ messageId?: string }>;
}

export const NEW_ORDER_EMAIL_SUBJECT = 'طلب باقة جديد – متجر ارتاح ERTAH';
export const TEST_EMAIL_SUBJECT = 'اختبار البريد الإلكتروني – متجر ارتاح';
export const TEST_EMAIL_TEXT =
  'مرحباً، هذه رسالة اختبار للتأكد من نجاح ربط Resend مع متجر ارتاح.';
export const DEFAULT_FROM_NAME = 'متجر ارتاح ERTAH';
export const DEFAULT_RECIPIENT_EMAIL = 'artah.store1@gmail.com';

export const DEFAULT_NOTIFICATION_PREFERENCES: EmailNotificationPreferences = {
  newOrder: true,
  newBooking: true,
  newBankTransfer: true,
  bookingConfirmed: true,
  bookingCancelled: true,
  emailFailed: true,
};

const CONSUMER_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
]);

export interface ResolvedEmailConfig {
  serviceName: string;
  provider: EmailProvider;
  recipientEmail: string;
  senderEmail: string;
  fromName: string;
  replyTo: string;
  sendingDomain: string;
  domainStatus: ResendDomainStatus;
  dkimStatus: string;
  spfStatus: string;
  dnsRecords: ResendDnsRecord[];
  connectionStatus: ResendConnectionStatus;
  resendApiKey: string;
  resendWebhookSecret: string;
  webhooksEnabled: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  notificationsEnabled: boolean;
  notificationPreferences: EmailNotificationPreferences;
  lastSentAt: string | null;
  lastSentMessageId: string;
  lastSentSubject: string;
  lastSentRecipient: string;
  lastDeliveryStatus: string;
  lastError: string;
  lastTestedAt: string | null;
  envConfigured: boolean;
}

export function escapeHtml(str: string | number | null | undefined): string {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function extractRawEmailAddress(addressOrHeader: string): string {
  const raw = (addressOrHeader || '').trim();
  if (!raw) return '';
  const angleMatch = raw.match(/<([^>]+)>/);
  return (angleMatch ? angleMatch[1] : raw).trim().toLowerCase();
}

export function extractDomainFromAddress(addressOrHeader: string): string {
  const email = extractRawEmailAddress(addressOrHeader);
  const atIdx = email.lastIndexOf('@');
  if (atIdx < 0) return '';
  return email.slice(atIdx + 1).trim().toLowerCase();
}

export function isConsumerEmailDomain(domain: string): boolean {
  return CONSUMER_EMAIL_DOMAINS.has((domain || '').trim().toLowerCase());
}

export function isResendTestAddress(addressOrHeader: string): boolean {
  return extractRawEmailAddress(addressOrHeader) === 'onboarding@resend.dev';
}

export function isValidEmailAddress(value: string): boolean {
  const email = (value || '').trim();
  return (
    email.length >= 3 &&
    email.length <= 254 &&
    !/[\r\n\s<>]/.test(email) &&
    /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)
  );
}

export function isValidDomainName(value: string): boolean {
  const domain = (value || '').trim().toLowerCase();
  return (
    domain.length >= 4 &&
    domain.length <= 253 &&
    !domain.startsWith('.') &&
    !domain.endsWith('.') &&
    domain
      .split('.')
      .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  );
}

export function formatFromHeader(senderEmail: string, fromName: string): string {
  const raw = extractRawEmailAddress(senderEmail || '');
  if (!isValidEmailAddress(raw)) return '';
  const cleanName = (fromName || DEFAULT_FROM_NAME)
    .replace(/[\r\n<>"]/g, '')
    .trim()
    .slice(0, 80);
  return cleanName ? `${cleanName} <${raw}>` : raw;
}

export function normalizeNotificationPreferences(
  raw: unknown
): EmailNotificationPreferences {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    newOrder: typeof src.newOrder === 'boolean' ? src.newOrder : true,
    newBooking: typeof src.newBooking === 'boolean' ? src.newBooking : true,
    newBankTransfer: typeof src.newBankTransfer === 'boolean' ? src.newBankTransfer : true,
    bookingConfirmed: typeof src.bookingConfirmed === 'boolean' ? src.bookingConfirmed : true,
    bookingCancelled: typeof src.bookingCancelled === 'boolean' ? src.bookingCancelled : true,
    emailFailed: typeof src.emailFailed === 'boolean' ? src.emailFailed : true,
  };
}

export function toPublicEmailSettingsView(cfg: ResolvedEmailConfig): EmailSettingsView {
  return {
    serviceName: cfg.serviceName,
    provider: cfg.provider,
    recipientEmail: cfg.recipientEmail,
    senderEmail: cfg.senderEmail,
    fromName: cfg.fromName,
    replyTo: cfg.replyTo,
    sendingDomain: cfg.sendingDomain,
    domainStatus: cfg.domainStatus,
    dkimStatus: cfg.dkimStatus,
    spfStatus: cfg.spfStatus,
    dnsRecords: cfg.dnsRecords,
    connectionStatus: cfg.connectionStatus,
    webhooksEnabled: cfg.webhooksEnabled,
    hasResendApiKey: Boolean(cfg.resendApiKey),
    hasWebhookSecret: Boolean(cfg.resendWebhookSecret),
    hasSmtpPass: Boolean(cfg.smtpPass),
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser ? `${cfg.smtpUser.slice(0, 2)}***` : '',
    notificationsEnabled: cfg.notificationsEnabled,
    notificationPreferences: cfg.notificationPreferences,
    lastSentAt: cfg.lastSentAt,
    lastSentMessageId: '',
    lastSentSubject: cfg.lastSentSubject,
    lastSentRecipient: '',
    lastDeliveryStatus: cfg.lastDeliveryStatus,
    lastError: cfg.lastError,
    lastTestedAt: cfg.lastTestedAt,
    envConfigured: cfg.envConfigured,
  };
}

export async function resolveEmailConfig(
  admin: SupabaseClient | null,
  env?: RuntimeEnv
): Promise<ResolvedEmailConfig> {
  const runtime = env ?? readRuntimeEnv();
  const envProvider =
    (runtime.EMAIL_PROVIDER || '').toLowerCase() === 'smtp' ? 'smtp' : 'resend';
  const envResendKey = runtime.RESEND_API_KEY || '';
  const envWebhookSecret = runtime.RESEND_WEBHOOK_SECRET || '';
  const envFromEmail = runtime.RESEND_FROM_EMAIL || runtime.EMAIL_FROM || '';
  const envFromName = runtime.RESEND_FROM_NAME || DEFAULT_FROM_NAME;
  const envRecipient =
    runtime.ADMIN_NOTIFICATION_EMAIL || runtime.ADMIN_ORDER_EMAIL || '';
  const envSmtpHost = runtime.SMTP_HOST || '';
  const envSmtpPort = Number(runtime.SMTP_PORT) || 587;
  const envSmtpSecure = runtime.SMTP_SECURE === 'true';
  const envSmtpUser = runtime.SMTP_USER || '';
  const envSmtpPass = runtime.SMTP_PASS || '';

  let dbRow: Record<string, unknown> | null = null;
  if (admin) {
    const { data } = await admin
      .from('email_settings')
      .select('*')
      .eq('id', 'main')
      .maybeSingle();
    if (data) dbRow = data as Record<string, unknown>;
  }

  const dbProvider =
    dbRow?.provider === 'smtp' ? 'smtp' : dbRow?.provider === 'resend' ? 'resend' : null;
  const provider: EmailProvider = dbProvider || envProvider;
  const recipientEmail =
    (typeof dbRow?.recipient_email === 'string' && dbRow.recipient_email.trim()) ||
    envRecipient ||
    DEFAULT_RECIPIENT_EMAIL;
  const senderEmail =
    (typeof dbRow?.sender_email === 'string' && dbRow.sender_email.trim()) || envFromEmail;
  const fromName =
    (typeof dbRow?.from_name === 'string' && dbRow.from_name.trim()) || envFromName;
  const replyTo = typeof dbRow?.reply_to === 'string' ? dbRow.reply_to.trim() : '';
  const derivedDomain = extractDomainFromAddress(senderEmail);
  const sendingDomain =
    (typeof dbRow?.sending_domain === 'string' && dbRow.sending_domain.trim()) ||
    (isResendTestAddress(senderEmail) ? '' : derivedDomain);

  // Secrets MUST come strictly from server environment / Edge Function Secrets (never DB columns)
  const resendApiKey = envResendKey.trim();
  const resendWebhookSecret = envWebhookSecret.trim();
  const webhooksEnabled =
    typeof dbRow?.webhooks_enabled === 'boolean'
      ? dbRow.webhooks_enabled
      : Boolean(resendWebhookSecret);

  // SMTP destination and identity come only from server environment. Values
  // in the database must never redirect the environment password (SSRF /
  // credential disclosure through a compromised delegated admin account).
  const smtpHost = envSmtpHost.trim();
  const smtpPort =
    Number.isFinite(envSmtpPort) && envSmtpPort >= 1 && envSmtpPort <= 65535
      ? Math.floor(envSmtpPort)
      : 587;
  const smtpSecure = envSmtpSecure;
  const smtpUser = envSmtpUser.trim();
  const smtpPass = envSmtpPass.trim();
  const notificationsEnabled =
    typeof dbRow?.notifications_enabled === 'boolean' ? dbRow.notifications_enabled : true;

  const dnsRecords = Array.isArray(dbRow?.dns_records)
    ? (dbRow.dns_records as ResendDnsRecord[])
    : [];

  const rawConn =
    typeof dbRow?.connection_status === 'string' ? dbRow.connection_status : 'needs_setup';
  const connectionStatus: ResendConnectionStatus =
    !resendApiKey && provider === 'resend'
      ? 'needs_setup'
      : rawConn === 'connected' ||
          rawConn === 'disconnected' ||
          rawConn === 'needs_setup' ||
          rawConn === 'error'
        ? rawConn
        : 'needs_setup';

  const rawDomainStatus =
    typeof dbRow?.domain_status === 'string' ? dbRow.domain_status : 'needs_setup';
  const domainStatus: ResendDomainStatus = isResendTestAddress(senderEmail)
    ? 'test_mode'
    : !sendingDomain || isConsumerEmailDomain(sendingDomain)
      ? 'unverified'
      : rawDomainStatus === 'verified' ||
          rawDomainStatus === 'unverified' ||
          rawDomainStatus === 'pending' ||
          rawDomainStatus === 'test_mode' ||
          rawDomainStatus === 'needs_setup'
        ? rawDomainStatus
        : 'unverified';

  const envConfigured =
    Boolean(envResendKey) || Boolean(envSmtpHost && envSmtpUser && envSmtpPass);

  return {
    serviceName:
      (typeof dbRow?.service_name === 'string' && dbRow.service_name.trim()) || 'Resend',
    provider,
    recipientEmail,
    senderEmail,
    fromName,
    replyTo,
    sendingDomain,
    domainStatus,
    dkimStatus: typeof dbRow?.dkim_status === 'string' ? dbRow.dkim_status : 'unknown',
    spfStatus: typeof dbRow?.spf_status === 'string' ? dbRow.spf_status : 'unknown',
    dnsRecords,
    connectionStatus,
    resendApiKey,
    resendWebhookSecret,
    webhooksEnabled,
    smtpHost,
    smtpPort,
    smtpSecure,
    smtpUser,
    smtpPass,
    notificationsEnabled,
    notificationPreferences: normalizeNotificationPreferences(dbRow?.notification_preferences),
    lastSentAt: typeof dbRow?.last_sent_at === 'string' ? dbRow.last_sent_at : null,
    lastSentMessageId:
      typeof dbRow?.last_sent_message_id === 'string' ? dbRow.last_sent_message_id : '',
    lastSentSubject:
      typeof dbRow?.last_sent_subject === 'string' ? dbRow.last_sent_subject : '',
    lastSentRecipient:
      typeof dbRow?.last_sent_recipient === 'string' ? dbRow.last_sent_recipient : '',
    lastDeliveryStatus:
      typeof dbRow?.last_delivery_status === 'string' ? dbRow.last_delivery_status : '',
    lastError: typeof dbRow?.last_error === 'string' ? dbRow.last_error : '',
    lastTestedAt: typeof dbRow?.last_tested_at === 'string' ? dbRow.last_tested_at : null,
    envConfigured,
  };
}

export function buildNewOrderEmailText(order: PackageOrderRecord, adminOrderUrl: string): string {
  const cityLabel = CITY_LABELS[order.city] || order.city;
  const paymentLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
  const paymentStatusLabel =
    ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus;

  const packageText = order.packageName
    ? `${order.packageName}${
        order.packagePrice !== null && order.packagePrice !== undefined && order.packagePrice > 0
          ? ` (${order.packagePrice} ر.س${order.packageQuantity > 1 ? ` × ${order.packageQuantity}` : ''})`
          : ' (تواصل معنا لمعرفة التفاصيل / يُحدَّد من الإدارة)'
      }`
    : 'لم تُختر باقة';

  const packageFeaturesText =
    order.packageFeatures && order.packageFeatures.length > 0
      ? order.packageFeatures.map((f) => `  • ${f}`).join('\n')
      : order.packageName
        ? '  • لا توجد بنود مسجلة — تواصل مع العميل للتفاصيل'
        : '';

  const servicesLines =
    order.servicesItems.length > 0
      ? order.servicesItems
          .map((s) => {
            const unit = s.unitPrice !== null ? `${s.unitPrice} ر.س` : 'يُحدَّد من الإدارة';
            const total = s.lineTotal !== null ? `${s.lineTotal} ر.س` : 'يُحدَّد من الإدارة';
            return `- ${s.name} (الكمية: ${s.quantity} | سعر الوحدة: ${unit} | المجموع: ${total})`;
          })
          .join('\n')
      : '- لا توجد خدمات إضافية';

  const totalText =
    order.totalAmount !== null && order.totalAmount > 0
      ? `${order.totalAmount} ر.س${order.hasUnpricedItems ? ' (+ بنود تُسعَّر من الإدارة)' : ''}`
      : 'يُحدَّد الإجمالي بعد مراجعة الإدارة';

  const receiptLine =
    order.paymentMethod === 'bank_transfer'
      ? `حالة إيصال التحويل: ${order.receiptPath ? 'تم إرفاق صورة الإيصال (متاحة في لوحة التحكم)' : 'لم يُرفق إيصال بعد'}`
      : '';

  const depositLines: string[] = [];
  if (order.depositRequired > 0) {
    depositLines.push(`العربون المطلوب: ${order.depositRequired} ر.س`);
    depositLines.push(`المدفوع حتى الآن: ${order.paidAmount || 0} ر.س`);
    depositLines.push(`المبلغ المتبقي: ${order.remainingAmount ?? Math.max(0, (order.totalAmount || 0) - (order.paidAmount || 0))} ر.س`);
  }

  return [
    NEW_ORDER_EMAIL_SUBJECT,
    '====================================',
    `رقم الطلب: ${order.orderNumber}`,
    `اسم العميل: ${order.customerName}`,
    `رقم الجوال: ${order.customerPhone}`,
    `المدينة: ${cityLabel}`,
    ...(order.eventType ? [`نوع المناسبة: ${order.eventType}`] : []),
    ...(order.eventDate ? [`تاريخ المناسبة: ${order.eventDate}${order.eventTime ? ` (${order.eventTime})` : ''}`] : []),
    ...(order.hallName ? [`اسم القاعة: ${order.hallName}`] : []),
    ...(order.guestCount ? [`عدد الحضور التقريبي: ${order.guestCount}`] : []),
    `الباقة المطلوبة: ${packageText}`,
    ...(packageFeaturesText ? ['الخدمات المشمولة في الباقة:', packageFeaturesText] : []),
    'الخدمات الإضافية:',
    servicesLines,
    `الإجمالي: ${totalText}`,
    ...depositLines,
    `طريقة الدفع: ${paymentLabel}`,
    `حالة الدفع: ${paymentStatusLabel}`,
    ...(receiptLine ? [receiptLine] : []),
    `ملاحظات العميل: ${order.notes || 'لا توجد ملاحظات'}`,
    '====================================',
    `فتح الطلب مباشرة في لوحة تحكم المدير: ${adminOrderUrl}`,
  ].join('\n');
}

export function buildNewOrderEmailHtml(order: PackageOrderRecord, adminOrderUrl: string): string {
  const cityLabel = CITY_LABELS[order.city] || order.city;
  const paymentLabel = PAYMENT_METHOD_LABELS[order.paymentMethod] || order.paymentMethod;
  const paymentStatusLabel =
    ORDER_PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus;

  const packageText = order.packageName
    ? `${escapeHtml(order.packageName)}${
        order.packageQuantity > 1 ? ` &times; ${escapeHtml(order.packageQuantity)}` : ''
      }${
        order.packagePrice !== null && order.packagePrice !== undefined && order.packagePrice > 0
          ? ` — <strong>${escapeHtml(order.packagePrice)} ر.س</strong>`
          : ' — <em>تواصل معنا لمعرفة التفاصيل / يُحدَّد من الإدارة</em>'
      }`
    : 'لم تُختر باقة';

  const packageFeaturesHtml =
    order.packageFeatures && order.packageFeatures.length > 0
      ? `<ul style="margin:6px 0 0;padding-right:18px;color:#3A2E4D;">${order.packageFeatures
          .map((f) => `<li style="margin-bottom:4px;">${escapeHtml(f)}</li>`)
          .join('')}</ul>`
      : '';

  const servicesHtml =
    order.servicesItems.length > 0
      ? order.servicesItems
          .map((s) => {
            const lineTxt = s.lineTotal !== null ? `${s.lineTotal} ر.س` : 'يُحدَّد من الإدارة';
            return `<li style="margin-bottom:6px;">${escapeHtml(s.name)} &times; ${escapeHtml(
              s.quantity
            )} — <strong>${escapeHtml(lineTxt)}</strong></li>`;
          })
          .join('')
      : '<li style="color:#6E6282;">لا توجد خدمات إضافية</li>';

  const totalText =
    order.totalAmount !== null && order.totalAmount > 0
      ? `${order.totalAmount} ر.س${order.hasUnpricedItems ? ' (+ بنود تُسعَّر من الإدارة)' : ''}`
      : 'يُحدَّد بعد مراجعة الإدارة';

  const safeOrderUrl = /^https?:\/\//i.test(adminOrderUrl) ? escapeHtml(adminOrderUrl) : '#';

  return `
  <div dir="rtl" style="font-family:'Tajawal','IBM Plex Sans Arabic',Arial,sans-serif;background:#F7F2FC;padding:24px;color:#1E162B;">
    <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #E5D7F4;overflow:hidden;">
      <div style="background:linear-gradient(135deg,#5B3A8C,#6D4C9E);padding:20px 24px;color:#ffffff;">
        <div style="font-size:12px;color:#E8CF96;font-weight:bold;">متجر ارتاح | ERTAH</div>
        <h1 style="margin:6px 0 0;font-size:20px;">${escapeHtml(NEW_ORDER_EMAIL_SUBJECT)}</h1>
      </div>
      <div style="padding:22px 24px;line-height:1.8;font-size:14px;">
        <p style="margin-top:0;background:#FAF6EC;border:1px solid #DFC07A;padding:10px 14px;border-radius:12px;">
          <strong>رقم الطلب:</strong> <span dir="ltr">${escapeHtml(order.orderNumber)}</span><br/>
          <strong>حالة الطلب:</strong> طلب جديد – بانتظار المراجعة<br/>
          <strong>حالة الدفع:</strong> ${escapeHtml(paymentStatusLabel)}
        </p>

        <table style="width:100%;border-collapse:collapse;margin-top:12px;">
          <tr><td style="padding:6px 0;color:#6E6282;width:170px;">اسم العميل:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(order.customerName)}</td></tr>
          <tr><td style="padding:6px 0;color:#6E6282;">رقم الجوال:</td><td style="padding:6px 0;font-weight:bold;" dir="ltr">${escapeHtml(order.customerPhone)}</td></tr>
          <tr><td style="padding:6px 0;color:#6E6282;">المدينة:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(cityLabel)}</td></tr>
          ${order.eventType ? `<tr><td style="padding:6px 0;color:#6E6282;">نوع المناسبة:</td><td style="padding:6px 0;">${escapeHtml(order.eventType)}</td></tr>` : ''}
          ${order.eventDate ? `<tr><td style="padding:6px 0;color:#6E6282;">تاريخ المناسبة:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(order.eventDate)}${order.eventTime ? ` (${escapeHtml(order.eventTime)})` : ''}</td></tr>` : ''}
          ${order.hallName ? `<tr><td style="padding:6px 0;color:#6E6282;">اسم القاعة:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(order.hallName)}</td></tr>` : ''}
          ${order.guestCount ? `<tr><td style="padding:6px 0;color:#6E6282;">عدد الحضور التقريبي:</td><td style="padding:6px 0;">${escapeHtml(order.guestCount)}</td></tr>` : ''}
          <tr><td style="padding:6px 0;color:#6E6282;">طريقة الدفع:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(paymentLabel)}</td></tr>
          ${
            order.paymentMethod === 'bank_transfer'
              ? `<tr><td style="padding:6px 0;color:#6E6282;">إيصال التحويل:</td><td style="padding:6px 0;font-weight:bold;">${
                  order.receiptPath
                    ? 'تم إرفاق صورة الإيصال (للمراجعة من لوحة التحكم)'
                    : 'لم يُرفق إيصال بعد'
                }</td></tr>`
              : ''
          }
        </table>

        <div style="margin-top:16px;padding:14px;background:#FAF7FE;border-radius:12px;border:1px solid #E9DFF5;">
          <div style="font-weight:bold;color:#4C2C7A;margin-bottom:6px;">الباقة المطلوبة:</div>
          <div>${packageText}</div>
          ${
            packageFeaturesHtml
              ? `<div style="font-weight:bold;color:#4C2C7A;margin-top:10px;">الخدمات المشمولة في الباقة:</div>${packageFeaturesHtml}`
              : ''
          }
          <div style="font-weight:bold;color:#4C2C7A;margin-top:12px;margin-bottom:6px;">الخدمات الإضافية:</div>
          <ul style="margin:0;padding-right:18px;">${servicesHtml}</ul>
          <div style="margin-top:12px;padding-top:10px;border-top:1px solid #E5D7F4;font-size:15px;">
            <div><strong>الإجمالي:</strong> <span style="color:#5B3A8C;font-weight:bold;">${escapeHtml(totalText)}</span></div>
            ${
              order.depositRequired > 0
                ? `<div style="margin-top:6px;font-size:13px;color:#3B2660;">
                    <strong>العربون المطلوب:</strong> ${escapeHtml(order.depositRequired)} ر.س ·
                    <strong>المدفوع:</strong> ${escapeHtml(order.paidAmount || 0)} ر.س ·
                    <strong>المتبقي:</strong> ${escapeHtml(order.remainingAmount ?? Math.max(0, (order.totalAmount || 0) - (order.paidAmount || 0)))} ر.س
                  </div>`
                : ''
            }
          </div>
        </div>

        <div style="margin-top:14px;">
          <strong>ملاحظات العميل:</strong> ${escapeHtml(order.notes || 'لا توجد ملاحظات إضافية')}
        </div>

        <div style="margin-top:22px;text-align:center;">
          <a href="${safeOrderUrl}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#6D4C9E;color:#ffffff;text-decoration:none;font-weight:bold;">
            فتح الطلب مباشرة في لوحة تحكم المدير
          </a>
        </div>
      </div>
    </div>
  </div>
  `;
}

export function buildTestEmailHtml(cfg: ResolvedEmailConfig, adminUrl: string): string {
  const safeUrl = /^https?:\/\//i.test(adminUrl) ? escapeHtml(adminUrl) : '#';
  const fromLabel = formatFromHeader(cfg.senderEmail, cfg.fromName) || cfg.senderEmail;
  return `
  <div dir="rtl" style="font-family:'Tajawal','IBM Plex Sans Arabic',Arial,sans-serif;background:#F7F2FC;padding:24px;color:#1E162B;">
    <div style="max-width:580px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #E5D7F4;overflow:hidden;">
      <div style="background:linear-gradient(135deg,#5B3A8C,#6D4C9E);padding:20px 24px;color:#ffffff;">
        <div style="font-size:12px;color:#E8CF96;font-weight:bold;">متجر ارتاح | ERTAH</div>
        <h1 style="margin:6px 0 0;font-size:20px;">${escapeHtml(TEST_EMAIL_SUBJECT)}</h1>
      </div>
      <div style="padding:22px 24px;line-height:1.9;font-size:15px;">
        <p style="margin-top:0;">${escapeHtml(TEST_EMAIL_TEXT)}</p>
        <div style="background:#FAF7FE;border:1px solid #E9DFF5;border-radius:12px;padding:12px 14px;font-size:13px;color:#4A3E5C;">
          <div><strong>الخدمة:</strong> Resend API</div>
          <div><strong>المرسل:</strong> <span dir="ltr">${escapeHtml(fromLabel)}</span></div>
          <div><strong>المستلم:</strong> <span dir="ltr">${escapeHtml(cfg.recipientEmail)}</span></div>
        </div>
        <div style="margin-top:20px;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;padding:10px 22px;border-radius:999px;background:#6D4C9E;color:#ffffff;text-decoration:none;font-weight:bold;">
            فتح إعدادات البريد في لوحة التحكم
          </a>
        </div>
      </div>
    </div>
  </div>
  `;
}

export function buildEventNotificationHtml(params: {
  title: string;
  referenceNumber: string;
  lines: Array<{ label: string; value: string }>;
  adminUrl: string;
}): string {
  const safeUrl = /^https?:\/\//i.test(params.adminUrl) ? escapeHtml(params.adminUrl) : '#';
  const rows = params.lines
    .map(
      (l) =>
        `<tr><td style="padding:6px 0;color:#6E6282;width:160px;">${escapeHtml(l.label)}:</td><td style="padding:6px 0;font-weight:bold;">${escapeHtml(l.value)}</td></tr>`
    )
    .join('');

  return `
  <div dir="rtl" style="font-family:'Tajawal','IBM Plex Sans Arabic',Arial,sans-serif;background:#F7F2FC;padding:24px;color:#1E162B;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #E5D7F4;overflow:hidden;">
      <div style="background:linear-gradient(135deg,#5B3A8C,#6D4C9E);padding:20px 24px;color:#ffffff;">
        <div style="font-size:12px;color:#E8CF96;font-weight:bold;">متجر ارتاح | ERTAH</div>
        <h1 style="margin:6px 0 0;font-size:19px;">${escapeHtml(params.title)}</h1>
      </div>
      <div style="padding:22px 24px;line-height:1.8;font-size:14px;">
        <p style="margin-top:0;background:#FAF6EC;border:1px solid #DFC07A;padding:10px 14px;border-radius:12px;">
          <strong>المرجع:</strong> <span dir="ltr">${escapeHtml(params.referenceNumber)}</span>
        </p>
        <table style="width:100%;border-collapse:collapse;">${rows}</table>
        <div style="margin-top:20px;text-align:center;">
          <a href="${safeUrl}" style="display:inline-block;padding:11px 22px;border-radius:999px;background:#6D4C9E;color:#ffffff;text-decoration:none;font-weight:bold;">
            عرض التفاصيل في لوحة التحكم
          </a>
        </div>
      </div>
    </div>
  </div>
  `;
}

export async function recordEmailNotification(
  admin: SupabaseClient | null,
  entry: Omit<EmailNotificationLog, 'id' | 'createdAt'> & { id?: string }
): Promise<string> {
  const id = entry.id || `eml-${crypto.randomUUID()}`;
  if (!admin) return id;
  const { error } = await admin.from('email_notifications').upsert(
    {
      id,
      order_id: entry.orderId || '',
      order_number: entry.orderNumber || '',
      notification_type: entry.notificationType || 'new_order',
      recipient_email: entry.recipientEmail,
      subject: entry.subject,
      provider: entry.provider,
      status: entry.status,
      provider_message_id: entry.providerMessageId || '',
      error_message: (entry.errorMessage || '').slice(0, 500),
      retry_count: entry.retryCount || 0,
      webhook_event: entry.webhookEvent || '',
      sent_at: entry.sentAt || null,
      delivered_at: entry.deliveredAt || null,
    },
    { onConflict: 'id' }
  );
  if (error) {
    console.error('recordEmailNotification error:', error.code, error.message);
  }
  return id;
}

export async function updateEmailSettingsRuntimeStatus(
  admin: SupabaseClient | null,
  patch: Partial<{
    connectionStatus: ResendConnectionStatus;
    domainStatus: ResendDomainStatus;
    dkimStatus: string;
    spfStatus: string;
    dnsRecords: ResendDnsRecord[];
    sendingDomain: string;
    lastSentAt: string;
    lastSentMessageId: string;
    lastSentSubject: string;
    lastSentRecipient: string;
    lastDeliveryStatus: string;
    lastError: string;
    lastTestedAt: string;
  }>
): Promise<void> {
  if (!admin) return;
  try {
    const dbPatch: Record<string, unknown> = {};
    if (patch.connectionStatus !== undefined) dbPatch.connection_status = patch.connectionStatus;
    if (patch.domainStatus !== undefined) dbPatch.domain_status = patch.domainStatus;
    if (patch.dkimStatus !== undefined) dbPatch.dkim_status = patch.dkimStatus;
    if (patch.spfStatus !== undefined) dbPatch.spf_status = patch.spfStatus;
    if (patch.dnsRecords !== undefined) dbPatch.dns_records = patch.dnsRecords;
    if (patch.sendingDomain !== undefined) dbPatch.sending_domain = patch.sendingDomain;
    if (patch.lastSentAt !== undefined) dbPatch.last_sent_at = patch.lastSentAt;
    if (patch.lastSentMessageId !== undefined)
      dbPatch.last_sent_message_id = patch.lastSentMessageId;
    if (patch.lastSentSubject !== undefined) dbPatch.last_sent_subject = patch.lastSentSubject;
    if (patch.lastSentRecipient !== undefined)
      dbPatch.last_sent_recipient = patch.lastSentRecipient;
    if (patch.lastDeliveryStatus !== undefined)
      dbPatch.last_delivery_status = patch.lastDeliveryStatus;
    if (patch.lastError !== undefined) dbPatch.last_error = patch.lastError.slice(0, 600);
    if (patch.lastTestedAt !== undefined) dbPatch.last_tested_at = patch.lastTestedAt;
    if (Object.keys(dbPatch).length === 0) return;

    await admin.from('email_settings').update(dbPatch).eq('id', 'main');
  } catch {
    // Non-fatal status telemetry update
  }
}

interface ResendDomainRecordRaw {
  record?: string;
  name?: string;
  type?: string;
  ttl?: string;
  status?: string;
  value?: string;
  priority?: number;
}

interface ResendDomainRaw {
  id: string;
  name: string;
  status: string;
  records?: ResendDomainRecordRaw[];
}

function summarizeDomainVerification(domainObj: ResendDomainRaw | null): {
  domainStatus: ResendDomainStatus;
  dkimStatus: string;
  spfStatus: string;
  dnsRecords: ResendDnsRecord[];
} {
  if (!domainObj) {
    return {
      domainStatus: 'unverified',
      dkimStatus: 'not_found',
      spfStatus: 'not_found',
      dnsRecords: [],
    };
  }

  const records: ResendDnsRecord[] = (domainObj.records || []).map((r) => ({
    record: String(r.record || ''),
    name: String(r.name || ''),
    type: String(r.type || ''),
    ttl: r.ttl ? String(r.ttl) : 'Auto',
    status: String(r.status || 'pending'),
    value: String(r.value || ''),
    priority: typeof r.priority === 'number' ? r.priority : undefined,
  }));

  const dkimRecs = records.filter(
    (r) => r.record.toUpperCase() === 'DKIM' || r.name.includes('_domainkey')
  );
  const spfRecs = records.filter(
    (r) =>
      r.record.toUpperCase() === 'SPF' ||
      (r.type.toUpperCase() === 'TXT' && r.value.includes('v=spf1')) ||
      r.name.startsWith('send')
  );

  const dkimStatus =
    dkimRecs.length > 0
      ? dkimRecs.every((r) => r.status === 'verified')
        ? 'verified'
        : dkimRecs.some((r) => r.status === 'failed')
          ? 'failed'
          : dkimRecs[0].status
      : domainObj.status === 'verified'
        ? 'verified'
        : 'pending';

  const spfStatus =
    spfRecs.length > 0
      ? spfRecs.every((r) => r.status === 'verified')
        ? 'verified'
        : spfRecs.some((r) => r.status === 'failed')
          ? 'failed'
          : spfRecs[0].status
      : domainObj.status === 'verified'
        ? 'verified'
        : 'pending';

  const domainStatus: ResendDomainStatus =
    domainObj.status === 'verified'
      ? 'verified'
      : domainObj.status === 'pending' || domainObj.status === 'not_started'
        ? 'pending'
        : 'unverified';

  return { domainStatus, dkimStatus, spfStatus, dnsRecords: records };
}

export async function verifySendingDomainWithResend(
  cfg: ResolvedEmailConfig,
  admin: SupabaseClient | null,
  explicitDomain?: string
): Promise<{
  ok: boolean;
  domain: string;
  domainStatus: ResendDomainStatus;
  dkimStatus: string;
  spfStatus: string;
  dnsRecords: ResendDnsRecord[];
  details: string;
}> {
  const fromAddrDomain = extractDomainFromAddress(cfg.senderEmail);
  const domain = (explicitDomain || cfg.sendingDomain || fromAddrDomain || '').trim().toLowerCase();

  if (!cfg.resendApiKey) {
    await updateEmailSettingsRuntimeStatus(admin, {
      connectionStatus: 'needs_setup',
      domainStatus: 'needs_setup',
      lastError: 'مفتاح Resend API غير مضاف بعد.',
    });
    return {
      ok: false,
      domain,
      domainStatus: 'needs_setup',
      dkimStatus: 'unknown',
      spfStatus: 'unknown',
      dnsRecords: [],
      details: 'يرجى إضافة مفتاح Resend API أولاً للتحقق من النطاق.',
    };
  }

  if (isResendTestAddress(cfg.senderEmail) && !explicitDomain) {
    await updateEmailSettingsRuntimeStatus(admin, {
      domainStatus: 'test_mode',
      dkimStatus: 'test_mode',
      spfStatus: 'test_mode',
      dnsRecords: [],
    });
    return {
      ok: true,
      domain: 'resend.dev',
      domainStatus: 'test_mode',
      dkimStatus: 'test_mode',
      spfStatus: 'test_mode',
      dnsRecords: [],
      details:
        'تستخدم عنوان اختبار Resend (onboarding@resend.dev). الإرسال مقيد في وضع الاختبار فقط، ويجب إضافة وتوثيق نطاق خاص للإطلاق التجاري.',
    };
  }

  if (!domain || isConsumerEmailDomain(domain)) {
    const errText = isConsumerEmailDomain(domain)
      ? `النطاق (${domain}) بريد مجاني عام ولا يمكن توثيقه كنطاق إرسال في Resend. يجب إضافة نطاق مخصص مثل ertah.sa.`
      : 'يرجى تحديد اسم نطاق الإرسال أو عنوان بريد مرسل بنطاق مخصص أولاً.';
    await updateEmailSettingsRuntimeStatus(admin, {
      domainStatus: 'unverified',
      dkimStatus: 'not_allowed',
      spfStatus: 'not_allowed',
      dnsRecords: [],
      lastError: errText,
    });
    return {
      ok: false,
      domain,
      domainStatus: 'unverified',
      dkimStatus: 'not_allowed',
      spfStatus: 'not_allowed',
      dnsRecords: [],
      details: errText,
    };
  }

  const listResp = await fetch('https://api.resend.com/domains', {
    method: 'GET',
    headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
    signal: AbortSignal.timeout(15000),
  });

  if (!listResp.ok) {
    const bodyText = await listResp.text().catch(() => '');
    void bodyText;
    const errMsg = `فشل الاستعلام عن النطاقات من Resend (${listResp.status}). تحقق من المفتاح.`;
    await updateEmailSettingsRuntimeStatus(admin, {
      connectionStatus: 'error',
      lastError: errMsg,
      lastTestedAt: new Date().toISOString(),
    });
    return {
      ok: false,
      domain,
      domainStatus: 'unverified',
      dkimStatus: 'unknown',
      spfStatus: 'unknown',
      dnsRecords: [],
      details: errMsg,
    };
  }

  const listJson = (await listResp.json().catch(() => ({}))) as { data?: ResendDomainRaw[] };
  const domains = Array.isArray(listJson.data) ? listJson.data : [];
  const matched = domains.find((d) => d.name.toLowerCase() === domain);

  if (!matched) {
    const msg = `النطاق (${domain}) غير مضاف بعد في حساب Resend. أضف النطاق من لوحة Resend ثم انسخ سجلات DNS وتحقق مرة أخرى.`;
    await updateEmailSettingsRuntimeStatus(admin, {
      connectionStatus: 'connected',
      sendingDomain: domain,
      domainStatus: 'unverified',
      dkimStatus: 'not_found',
      spfStatus: 'not_found',
      dnsRecords: [],
      lastError: msg,
      lastTestedAt: new Date().toISOString(),
    });
    return {
      ok: false,
      domain,
      domainStatus: 'unverified',
      dkimStatus: 'not_found',
      spfStatus: 'not_found',
      dnsRecords: [],
      details: msg,
    };
  }

  // Trigger verification check if not yet verified, then fetch full DNS records
  if (matched.status !== 'verified') {
    await fetch(`https://api.resend.com/domains/${encodeURIComponent(matched.id)}/verify`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
      signal: AbortSignal.timeout(15000),
    }).catch(() => undefined);
  }

  const detailResp = await fetch(
    `https://api.resend.com/domains/${encodeURIComponent(matched.id)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
      signal: AbortSignal.timeout(15000),
    }
  );
  const detailObj = detailResp.ok
    ? ((await detailResp.json().catch(() => matched)) as ResendDomainRaw)
    : matched;

  const summary = summarizeDomainVerification(detailObj);
  const detailsMsg =
    summary.domainStatus === 'verified'
      ? `تم توثيق النطاق (${domain}) بنجاح واكتمال سجلات DKIM وSPF في Resend.`
      : `النطاق (${domain}) موجود في Resend وحالته الحالية (${detailObj.status}). يرجى التأكد من إضافة سجلات DNS المطلوبة لدى مزود النطاق.`;

  await updateEmailSettingsRuntimeStatus(admin, {
    connectionStatus: 'connected',
    sendingDomain: domain,
    domainStatus: summary.domainStatus,
    dkimStatus: summary.dkimStatus,
    spfStatus: summary.spfStatus,
    dnsRecords: summary.dnsRecords,
    lastError: summary.domainStatus === 'verified' ? '' : detailsMsg,
    lastTestedAt: new Date().toISOString(),
  });

  return {
    ok: summary.domainStatus === 'verified',
    domain,
    ...summary,
    details: detailsMsg,
  };
}

export async function testEmailConnection(
  cfg: ResolvedEmailConfig,
  admin: SupabaseClient | null = null,
  smtpAdapter?: SmtpAdapter
): Promise<{ ok: boolean; details: string }> {
  const nowIso = new Date().toISOString();
  if (!cfg.recipientEmail || !cfg.recipientEmail.includes('@')) {
    return { ok: false, details: 'يرجى تحديد البريد الإلكتروني المستلم بشكل صحيح.' };
  }

  if (cfg.provider === 'resend') {
    if (!cfg.resendApiKey) {
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'needs_setup',
        lastTestedAt: nowIso,
        lastError: 'مفتاح Resend API غير مضاف بعد.',
      });
      return {
        ok: false,
        details:
          'مفتاح Resend API غير مضاف بعد. أضفه في إعدادات البريد أو في متغيرات البيئة (RESEND_API_KEY).',
      };
    }
    if (!cfg.senderEmail) {
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'needs_setup',
        lastTestedAt: nowIso,
        lastError: 'عنوان البريد المرسل (From Email) غير محدد.',
      });
      return {
        ok: false,
        details: 'يرجى إدخال عنوان البريد المرسل (From Email) أو استخدام عنوان الاختبار عند توفر شروطه.',
      };
    }

    const senderDomain = extractDomainFromAddress(cfg.senderEmail);
    if (isConsumerEmailDomain(senderDomain)) {
      const errMsg = `لا يمكن استخدام (${senderDomain}) كبريد إرسال في Resend؛ يجب توثيق نطاق مخصص أو استخدام عنوان اختبار Resend (onboarding@resend.dev).`;
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'error',
        domainStatus: 'unverified',
        lastTestedAt: nowIso,
        lastError: errMsg,
      });
      return { ok: false, details: errMsg };
    }

    const resp = await fetch('https://api.resend.com/domains', {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.resendApiKey}` },
      signal: AbortSignal.timeout(15000),
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      void errText;
      const details = `فشل الاتصال بخدمة Resend (${resp.status}). تحقق من صحة مفتاح API.`;
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'error',
        lastTestedAt: nowIso,
        lastError: details,
      });
      return { ok: false, details };
    }

    const domainCheck = await verifySendingDomainWithResend(cfg, admin);
    await updateEmailSettingsRuntimeStatus(admin, {
      connectionStatus: 'connected',
      lastTestedAt: nowIso,
      lastError: domainCheck.ok ? '' : domainCheck.details,
    });

    return {
      ok: true,
      details: `تم الاتصال بخدمة Resend بنجاح والتحقق من صلاحية المفتاح. ${domainCheck.details}`,
    };
  }

  if (!cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass) {
    return {
      ok: false,
      details: 'إعدادات SMTP غير مكتملة (المضيف واسم المستخدم وكلمة المرور مطلوبة).',
    };
  }
  if (!smtpAdapter) {
    return {
      ok: false,
      details:
        'إرسال SMTP المباشر غير مدعوم على بيئة Cloudflare Workers؛ يرجى استخدام Resend API.',
    };
  }
  await smtpAdapter.verify({
    smtpHost: cfg.smtpHost,
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser,
    smtpPass: cfg.smtpPass,
  });
  await updateEmailSettingsRuntimeStatus(admin, {
    connectionStatus: 'connected',
    lastTestedAt: nowIso,
    lastError: '',
  });
  return { ok: true, details: `تم التحقق من اتصال خادم SMTP (${cfg.smtpHost}) بنجاح.` };
}

export async function sendEmailMessage(
  cfg: ResolvedEmailConfig,
  payload: {
    to: string;
    subject: string;
    html: string;
    text: string;
    order?: PackageOrderRecord;
    claimedLogId?: string;
    adminUrl?: string;
    edgeFunctionName?: 'send-new-order-email' | 'send-test-email' | 'retry-failed-email';
  },
  env?: RuntimeEnv,
  smtpAdapter?: SmtpAdapter
): Promise<{ messageId?: string; via?: string; skippedDuplicate?: boolean }> {
  const runtime = env ?? readRuntimeEnv();
  const fromHeader = formatFromHeader(cfg.senderEmail, cfg.fromName);
  const useEdge = runtime.SUPABASE_EDGE_EMAIL_ENABLED === 'true';
  const sbUrl = runtime.SUPABASE_URL || runtime.VITE_SUPABASE_URL || '';
  const sbServiceKey = runtime.SUPABASE_SERVICE_ROLE_KEY || '';

  let trustedSupabaseOrigin = '';
  try {
    const parsed = new URL(sbUrl);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.supabase.co') ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1')
    ) {
      trustedSupabaseOrigin = parsed.origin;
    }
  } catch {
    trustedSupabaseOrigin = '';
  }
  if (useEdge && trustedSupabaseOrigin && sbServiceKey && payload.edgeFunctionName) {
    const fnResp = await fetch(
      `${trustedSupabaseOrigin}/functions/v1/${payload.edgeFunctionName}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sbServiceKey}`,
        },
        body: JSON.stringify({
          orderId: payload.order?.id || undefined,
          claimedLogId: payload.claimedLogId || undefined,
        }),
        signal: AbortSignal.timeout(20000),
      }
    );
    const fnJson = (await fnResp.json().catch(() => ({}))) as {
      ok?: boolean;
      messageId?: string;
      skippedDuplicate?: boolean;
      error?: string;
    };
    if (!fnResp.ok || !fnJson.ok) {
      void fnJson.error;
      throw new Error(`تعذر الإرسال عبر خدمة البريد (${fnResp.status}).`);
    }
    return {
      messageId: fnJson.messageId,
      via: `supabase_edge:${payload.edgeFunctionName}`,
      skippedDuplicate: Boolean(fnJson.skippedDuplicate),
    };
  }

  if (cfg.provider === 'resend') {
    if (!cfg.resendApiKey) {
      throw new Error('مفتاح RESEND_API_KEY غير مهيأ.');
    }
    if (!fromHeader) {
      throw new Error('عنوان البريد المرسل (From Email) غير محدد.');
    }
    const senderDomain = extractDomainFromAddress(fromHeader);
    if (isConsumerEmailDomain(senderDomain)) {
      throw new Error(
        `لا يمكن الإرسال عبر Resend من نطاق بريد مجاني (${senderDomain}). استخدم نطاق متجر موثق أو عنوان الاختبار onboarding@resend.dev.`
      );
    }

    const requestBody: Record<string, unknown> = {
      from: fromHeader,
      to: [payload.to],
      subject: payload.subject,
      html: payload.html,
      text: payload.text,
    };
    if (cfg.replyTo && isValidEmailAddress(cfg.replyTo)) {
      requestBody.reply_to = cfg.replyTo;
    }

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.resendApiKey}`,
        ...(payload.claimedLogId
          ? { 'Idempotency-Key': payload.claimedLogId }
          : {}),
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(20000),
    });
    const body = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!resp.ok) {
      void body.message;
      throw new Error(`تعذر الإرسال عبر Resend (${resp.status}).`);
    }
    return { messageId: body.id, via: 'resend' };
  }

  if (!cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass) {
    throw new Error('بيانات خادم SMTP غير مكتملة.');
  }
  if (!smtpAdapter) {
    throw new Error(
      'إرسال SMTP المباشر غير مدعوم على بيئة Cloudflare Workers؛ يرجى استخدام Resend API.'
    );
  }

  const info = await smtpAdapter.send(
    {
      smtpHost: cfg.smtpHost,
      smtpPort: cfg.smtpPort,
      smtpSecure: cfg.smtpSecure,
      smtpUser: cfg.smtpUser,
      smtpPass: cfg.smtpPass,
    },
    {
      from: fromHeader || cfg.smtpUser,
      to: payload.to,
      replyTo: cfg.replyTo || undefined,
      subject: payload.subject,
      text: payload.text,
      html: payload.html,
    }
  );

  return { messageId: info.messageId, via: 'smtp' };
}

export async function verifyResendWebhookSignature(params: {
  rawBody: string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  secret: string;
}): Promise<boolean> {
  return verifySvixHmacSha256(params);
}

export function mapWebhookEventToLogUpdate(eventType: string, payloadData: Record<string, unknown>): {
  status?: EmailLogStatus;
  errorMessage?: string;
  deliveredAt?: string;
} {
  switch (eventType) {
    case 'email.sent':
      return { status: 'accepted' };
    case 'email.delivered':
      return {
        status: 'delivered',
        deliveredAt: new Date().toISOString(),
      };
    case 'email.delivery_delayed':
      // Provider is still retrying; do not make the log eligible for a
      // second manual send.
      return {
        errorMessage: 'تأخر التسليم مؤقتاً لدى خادم المستلم — قيد إعادة المحاولة',
      };
    case 'email.bounced': {
      const bounce = payloadData?.bounce as Record<string, unknown> | undefined;
      return {
        status: 'failed',
        errorMessage:
          (typeof bounce?.message === 'string' && bounce.message.slice(0, 300)) ||
          'ارتداد الرسالة (Bounced) — تحقق من صحة بريد المستلم.',
      };
    }
    case 'email.complained':
      return {
        status: 'failed',
        errorMessage: 'تم الإبلاغ عن الرسالة كرسالة مزعجة (Complained).',
      };
    case 'email.failed':
      return {
        status: 'failed',
        errorMessage: 'فشل إرسال الرسالة من مزود Resend.',
      };
    default:
      return {};
  }
}

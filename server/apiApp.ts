import { Hono, type Context } from 'hono';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import {
  buildEventNotificationHtml,
  buildNewOrderEmailHtml,
  buildNewOrderEmailText,
  buildTestEmailHtml,
  DEFAULT_FROM_NAME,
  DEFAULT_RECIPIENT_EMAIL,
  extractDomainFromAddress,
  isConsumerEmailDomain,
  isResendTestAddress,
  mapWebhookEventToLogUpdate,
  NEW_ORDER_EMAIL_SUBJECT,
  normalizeNotificationPreferences,
  recordEmailNotification,
  resolveEmailConfig,
  sendEmailMessage,
  TEST_EMAIL_SUBJECT,
  TEST_EMAIL_TEXT,
  testEmailConnection,
  toPublicEmailSettingsView,
  updateEmailSettingsRuntimeStatus,
  verifyResendWebhookSignature,
  verifySendingDomainWithResend,
  type SmtpAdapter,
} from './emailService';
import type {
  DepositStatus,
  PackageOrderRecord,
  PackageOrderServiceLine,
  PackageOrderStatus,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
} from '../src/types/ertah';
import {
  applyAdminLedgerAction,
  calculateServerOrderFinancials,
  normalizeDepositConfig,
  type AdminLedgerAction,
  type PricedOrderLineInput,
} from './depositCalculator';
import {
  parseDataUrl,
  randomHex,
  readRuntimeEnv,
  sha256Hex,
  type RuntimeEnv,
} from './runtimeEnv';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

export interface ApiAppOptions {
  smtpAdapter?: SmtpAdapter;
  defaultPort?: number;
}

function getEnv(c: Context): RuntimeEnv {
  return readRuntimeEnv(c.env as Record<string, unknown> | undefined);
}

function getSupabaseCredentials(env: RuntimeEnv): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
} {
  return {
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim(),
    supabaseAnonKey: (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim(),
    supabaseServiceRoleKey: (env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  };
}

function getSupabaseAdmin(env: RuntimeEnv): SupabaseClient | null {
  const { supabaseUrl, supabaseServiceRoleKey } = getSupabaseCredentials(env);
  if (!supabaseUrl || !supabaseServiceRoleKey) return null;
  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getSupabaseUserClient(env: RuntimeEnv, token: string): SupabaseClient | null {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseCredentials(env);
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authenticateRequest(
  c: Context,
  env: RuntimeEnv
): Promise<{ user: User; token: string } | null> {
  const authHeader = c.req.header('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;

  const client = getSupabaseAdmin(env) || getSupabaseUserClient(env, token);
  if (!client) return null;

  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return null;
  return { user: data.user, token };
}

async function verifyAdminCaller(env: RuntimeEnv, user: User): Promise<boolean> {
  if (!user.email_confirmed_at) return false;
  const email = (user.email || '').toLowerCase();
  if (email === ROOT_ADMIN_EMAIL) {
    return true;
  }
  const admin = getSupabaseAdmin(env);
  if (!admin) return false;
  const { data } = await admin
    .from('admin_roles')
    .select('active')
    .eq('uid', user.id)
    .maybeSingle();
  return Boolean(data?.active);
}

function getClientIp(c: Context): string {
  const cfIp = (c.req.header('cf-connecting-ip') || '').trim();
  if (cfIp) return cfIp;
  const fwd = c.req.header('x-forwarded-for') || '';
  const first = fwd.split(',')[0]?.trim();
  return first || 'unknown';
}

function getAppOrigin(c: Context, env: RuntimeEnv, defaultPort = 3000): string {
  if (env.APP_URL) return env.APP_URL.replace(/\/$/, '');
  const fwdProto = (c.req.header('x-forwarded-proto') || '').split(',')[0]?.trim();
  const fwdHost = (c.req.header('x-forwarded-host') || c.req.header('host') || '').trim();
  if (fwdHost) {
    return `${fwdProto || 'https'}://${fwdHost}`;
  }
  try {
    return new URL(c.req.url).origin;
  } catch {
    return `http://localhost:${defaultPort}`;
  }
}

async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function mapPackageOrderRow(row: any): PackageOrderRecord {
  const totalAmt =
    row.total_amount === null || row.total_amount === undefined
      ? null
      : Number(row.total_amount);
  const depositRequired = Number(row.deposit_required || 0);
  const paidAmount = Number(row.paid_amount || 0);
  const remainingAmount =
    row.remaining_amount !== undefined && row.remaining_amount !== null
      ? Number(row.remaining_amount)
      : totalAmt !== null
        ? Math.max(0, totalAmt - paidAmount)
        : 0;
  const depositStatus: DepositStatus =
    row.deposit_status || (depositRequired > 0 ? 'awaiting_deposit' : 'not_required');

  return {
    id: row.id,
    orderNumber: row.order_number,
    userId: row.user_id || null,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email || '',
    city: row.city,
    eventType: row.event_type || '',
    eventDate: row.event_date || '',
    eventTime: row.event_time || '',
    hallName: row.hall_name || '',
    guestCount:
      row.guest_count === null || row.guest_count === undefined
        ? null
        : Number(row.guest_count),
    packageId: row.package_id || '',
    packageName: row.package_name || '',
    packagePrice:
      row.package_price === null || row.package_price === undefined
        ? null
        : Number(row.package_price),
    packageQuantity: Number(row.package_quantity || 1),
    packageFeatures: Array.isArray(row.package_features) ? row.package_features : [],
    servicesItems: Array.isArray(row.services_items) ? row.services_items : [],
    totalAmount: totalAmt,
    depositRequired,
    paidAmount,
    remainingAmount,
    depositStatus,
    hasUnpricedItems: Boolean(row.has_unpriced_items),
    orderKind:
      row.order_kind === 'pricing_request'
        ? 'pricing_request'
        : Boolean(row.has_unpriced_items) && (totalAmt === null || totalAmt <= 0)
          ? 'pricing_request'
          : 'priced_order',
    paymentMethod: row.payment_method,
    paymentStatus:
      row.payment_status ||
      (depositRequired > 0
        ? 'awaiting_deposit'
        : row.payment_method === 'bank_transfer'
          ? 'pending_verification'
          : 'cash_on_agreement'),
    bankName: row.bank_name || '',
    accountHolder: row.account_holder || '',
    transferRef: row.transfer_ref || '',
    receiptPath: row.receipt_path || '',
    notes: row.notes || '',
    status: row.status,
    adminNotes: row.admin_notes || '',
    emailStatus: row.email_status || 'pending',
    emailError: row.email_error || '',
    emailSentAt: row.email_sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPaymentRow(row: any): PaymentRecord {
  return {
    id: row.id,
    bookingId: row.booking_id ?? null,
    packageOrderId: row.package_order_id ?? null,
    userId: row.user_id ?? null,
    method: (row.method === 'bank_transfer' ? 'bank_transfer' : 'cash') as PaymentMethod,
    paymentKind: (row.payment_kind || 'full') as PaymentKind,
    amount: Number(row.amount || 0),
    status: (row.status || 'unpaid') as PaymentStatus,
    receiptPath: row.receipt_path || '',
    bankName: row.bank_name || '',
    accountHolder: row.account_holder || '',
    transferRef: row.transfer_ref || '',
    notes: row.notes || '',
    reviewNotes: row.review_notes || '',
    verifiedBy: row.verified_by || '',
    paidAt: row.paid_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export function createApiApp(options: ApiAppOptions = {}) {
  const app = new Hono();
  const { smtpAdapter, defaultPort = 3000 } = options;

  async function dispatchOrderEmail(
    admin: SupabaseClient,
    order: PackageOrderRecord,
    appOrigin: string,
    env: RuntimeEnv,
    dispatchOptions?: { allowDuplicate?: boolean; existingLogId?: string; retryCount?: number }
  ): Promise<{
    emailStatus: 'sent' | 'failed' | 'disabled';
    emailError: string;
    messageId?: string;
    skippedDuplicate?: boolean;
  }> {
    const cfg = await resolveEmailConfig(admin, env);
    if (!cfg.notificationsEnabled || !cfg.notificationPreferences.newOrder) {
      await admin
        .from('package_orders')
        .update({ email_status: 'disabled', email_error: '' })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'disabled',
        errorMessage: '',
      });
      return { emailStatus: 'disabled', emailError: '' };
    }

    // Idempotency guard: prevent duplicate emails for the same order if already sending/accepted/delivered
    if (!dispatchOptions?.allowDuplicate && !dispatchOptions?.existingLogId) {
      const { data: existingDelivered } = await admin
        .from('email_notifications')
        .select('id, status, provider_message_id')
        .eq('order_id', order.id)
        .eq('notification_type', 'new_order')
        .in('status', ['sending', 'accepted', 'delivered', 'sent'])
        .limit(1)
        .maybeSingle();

      if (existingDelivered) {
        return {
          emailStatus: 'sent',
          emailError: '',
          messageId: String(existingDelivered.provider_message_id || ''),
          skippedDuplicate: true,
        };
      }
    }

    const adminUrl = `${appOrigin}/admin/orders?order=${encodeURIComponent(order.orderNumber)}`;
    const logId =
      dispatchOptions?.existingLogId ||
      `eml-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (dispatchOptions?.existingLogId) {
      const { data: claimedRetry, error: claimErr } = await admin
        .from('email_notifications')
        .update({
          status: 'sending',
          retry_count: dispatchOptions?.retryCount || 0,
          error_message: '',
          provider: cfg.provider,
          recipient_email: cfg.recipientEmail,
        })
        .eq('id', dispatchOptions.existingLogId)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (claimErr?.code === '23505' || (!claimErr && !claimedRetry)) {
        return {
          emailStatus: 'sent',
          emailError: '',
          skippedDuplicate: true,
        };
      }
      if (claimErr) {
        return {
          emailStatus: 'failed',
          emailError: claimErr.message,
        };
      }
    } else {
      const { error: lockErr } = await admin.from('email_notifications').insert({
        id: logId,
        order_id: order.id,
        order_number: order.orderNumber,
        notification_type: 'new_order',
        recipient_email: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'sending',
        retry_count: dispatchOptions?.retryCount || 0,
        error_message: '',
      });
      if (lockErr) {
        if (lockErr.code === '23505') {
          return {
            emailStatus: 'sent',
            emailError: '',
            skippedDuplicate: true,
          };
        }
        return {
          emailStatus: 'failed',
          emailError: lockErr.message,
        };
      }
    }

    try {
      const sendRes = await sendEmailMessage(
        cfg,
        {
          to: cfg.recipientEmail,
          subject: NEW_ORDER_EMAIL_SUBJECT,
          html: buildNewOrderEmailHtml(order, adminUrl),
          text: buildNewOrderEmailText(order, adminUrl),
          order,
          claimedLogId: logId,
          adminUrl,
          edgeFunctionName: 'send-new-order-email',
        },
        env,
        smtpAdapter
      );
      const sentAt = new Date().toISOString();
      await admin
        .from('package_orders')
        .update({
          email_status: 'sent',
          email_error: '',
          email_sent_at: sentAt,
        })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        id: logId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'accepted',
        providerMessageId: sendRes.messageId || '',
        retryCount: dispatchOptions?.retryCount || 0,
        errorMessage: '',
        sentAt,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'connected',
        lastSentAt: sentAt,
        lastSentMessageId: sendRes.messageId || '',
        lastSentSubject: NEW_ORDER_EMAIL_SUBJECT,
        lastSentRecipient: cfg.recipientEmail,
        lastDeliveryStatus: 'accepted',
        lastError: '',
      });
      return { emailStatus: 'sent', emailError: '', messageId: sendRes.messageId || '' };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'تعذر إرسال البريد الإلكتروني';
      await admin
        .from('package_orders')
        .update({ email_status: 'failed', email_error: errMsg.slice(0, 500) })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        id: logId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'failed',
        retryCount: dispatchOptions?.retryCount || 0,
        errorMessage: errMsg,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        lastError: errMsg,
        lastDeliveryStatus: 'failed',
      });
      if (cfg.notificationPreferences.emailFailed) {
        try {
          const { data: adminRoleRow } = await admin
            .from('admin_roles')
            .select('uid')
            .eq('active', true)
            .limit(1)
            .maybeSingle();
          if (adminRoleRow?.uid) {
            await admin.from('notifications').insert({
              id: `ntf-${Date.now()}-emlfail`,
              target_role: 'admin',
              user_id: adminRoleRow.uid,
              created_by: 'system',
              title: `فشل إرسال إشعار الطلب (${order.orderNumber})`,
              message: errMsg.slice(0, 400),
              type: 'email_failed',
              related_booking_id: order.id,
              is_read: false,
            });
          }
        } catch {
          // Non-critical alert
        }
      }
      return { emailStatus: 'failed', emailError: errMsg };
    }
  }

  app.get('/api/health', (c) => {
    const env = getEnv(c);
    const { supabaseUrl, supabaseAnonKey, supabaseServiceRoleKey } = getSupabaseCredentials(env);
    const isCloudflareWorkers =
      typeof (globalThis as Record<string, unknown>).WebSocketPair !== 'undefined' ||
      (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers');
    return c.json({
      ok: true,
      backend: 'supabase',
      runtime: isCloudflareWorkers ? 'cloudflare-workers' : 'node',
      supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
      serviceRoleConfigured: Boolean(supabaseUrl && supabaseServiceRoleKey),
    });
  });

  app.get('/api/public-config', (c) => {
    const env = getEnv(c);
    const { supabaseUrl, supabaseAnonKey } = getSupabaseCredentials(env);
    return c.json({
      configured: Boolean(supabaseUrl && supabaseAnonKey),
      supabaseUrl,
      supabaseAnonKey,
    });
  });

  // Server-backed receipt upload to private Supabase Storage bucket
  app.post('/api/upload-receipt', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لرفع إيصال التحويل.' }, 401);
      }

      const body = await readJsonBody(c);
      const { bookingId, paymentId, bankName, accountHolder, transferRef, receiptDataUrl } = body;

      if (!bookingId || !paymentId || !receiptDataUrl) {
        return c.json({ error: 'بيانات إيصال التحويل غير مكتملة.' }, 400);
      }

      const { mime, bytes } = parseDataUrl(String(receiptDataUrl));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${auth.user.id}/${bookingId}-${Date.now()}.${ext}`;

      const admin = getSupabaseAdmin(env);
      const userClient = getSupabaseUserClient(env, auth.token);
      const storageClient = admin || userClient;
      if (!storageClient) {
        return c.json({ error: 'لم تكتمل إعدادات Supabase في الخادم بعد.' }, 503);
      }

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-receipts')
        .upload(storagePath, bytes, { contentType: mime, upsert: false });

      if (uploadErr) {
        return c.json({ error: uploadErr.message }, 400);
      }

      const rpcClient = userClient || admin;
      if (!rpcClient) {
        return c.json({ error: 'تعذر الاتصال بقاعدة البيانات.' }, 503);
      }

      const { data: transferId, error: rpcErr } = await rpcClient.rpc('submit_ertah_transfer', {
        p_booking_id: String(bookingId),
        p_payment_id: String(paymentId),
        p_bank_name: String(bankName || ''),
        p_account_holder: String(accountHolder || ''),
        p_transfer_ref: String(transferRef || ''),
        p_receipt_path: storagePath,
      });

      if (rpcErr) {
        return c.json({ error: rpcErr.message }, 400);
      }

      return c.json({ transferId, storagePath });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر رفع الإيصال' }, 400);
    }
  });

  // Admin-only public media upload (packages, services, hero)
  app.post('/api/upload-media', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة لرفع الصور.' }, 403);
      }

      const body = await readJsonBody(c);
      const { folder, dataUrl } = body;
      const safeFolder = String(folder || 'catalog').replace(/[^a-z0-9_-]/gi, '');
      const { mime, bytes } = parseDataUrl(String(dataUrl || ''));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const storageClient = getSupabaseAdmin(env) || getSupabaseUserClient(env, auth.token);
      if (!storageClient) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-media')
        .upload(storagePath, bytes, { contentType: mime, upsert: true });

      if (uploadErr) {
        return c.json({ error: uploadErr.message }, 400);
      }

      const { data: urlData } = storageClient.storage
        .from('ertah-media')
        .getPublicUrl(storagePath);

      return c.json({ publicUrl: urlData.publicUrl, path: storagePath });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'فشل رفع الصورة' }, 400);
    }
  });

  // Admin-only signed URL for private bank transfer receipts
  app.post('/api/admin/signed-receipt-url', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }

      const body = await readJsonBody(c);
      const receiptPath = String(body.path || '');
      if (!receiptPath) {
        return c.json({ error: 'مسار الإيصال مفقود.' }, 400);
      }
      if (receiptPath.startsWith('data:') || receiptPath.startsWith('http')) {
        return c.json({ url: receiptPath });
      }

      const client = getSupabaseAdmin(env) || getSupabaseUserClient(env, auth.token);
      if (!client) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const { data, error } = await client.storage
        .from('ertah-receipts')
        .createSignedUrl(receiptPath, 60 * 15);

      if (error) {
        return c.json({ error: error.message }, 400);
      }

      return c.json({ url: data.signedUrl });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'تعذر إنشاء رابط المعاينة' },
        500
      );
    }
  });

  // Admin-only role assignment
  app.post('/api/admin/assign-role', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'مفتاح SUPABASE_SERVICE_ROLE_KEY غير مضاف في الخادم.' }, 503);
      }

      const body = await readJsonBody(c);
      const { uid, email, role } = body;
      const cleanRole = role === 'staff' || role === 'super_admin' ? role : 'manager';
      let targetUid = String(uid || '').trim();
      const targetEmail = String(email || '').trim().toLowerCase();

      if (!targetUid && targetEmail) {
        const { data: usersList } = await admin.auth.admin.listUsers();
        const found = usersList?.users.find(
          (u) => (u.email || '').toLowerCase() === targetEmail
        );
        if (!found) {
          return c.json({ error: 'لم يتم العثور على مستخدم مسجل بهذا البريد الإلكتروني.' }, 404);
        }
        targetUid = found.id;
      }

      if (!targetUid) {
        return c.json({ error: 'يرجى تحديد UID المستخدم أو بريده الإلكتروني.' }, 400);
      }

      const { error } = await admin.from('admin_roles').upsert({
        uid: targetUid,
        email: targetEmail,
        name: String(body.name || '').trim(),
        role: cleanRole,
        active: body.active !== undefined ? Boolean(body.active) : true,
      });

      if (error) {
        return c.json({ error: error.message }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'assign_admin_role',
        entity_type: 'admin_role',
        entity_id: targetUid,
        details: `${cleanRole} (${targetEmail})`,
      });

      return c.json({ ok: true, uid: targetUid });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر منح الصلاحية' }, 500);
    }
  });

  // Create new package/service order in Supabase & trigger email notification on server
  app.post('/api/orders', async (c) => {
    try {
      const env = getEnv(c);
      const body = await readJsonBody(c);
      if (String(body.companyWebsite || '').trim() !== '') {
        return c.json({ error: 'تم رفض الطلب للاشتباه في إرسال آلي.' }, 400);
      }

      const customerName = String(body.customerName || '').trim().slice(0, 120);
      const customerPhone = String(body.customerPhone || '').trim().slice(0, 30);
      const customerEmail = String(body.customerEmail || '').trim().slice(0, 160);
      const city = String(body.city || '').trim();
      const eventType = String(body.eventType || '').trim().slice(0, 100);
      const eventDate = String(body.eventDate || '').trim();
      const eventTime = String(body.eventTime || '').trim().slice(0, 60);
      const hallName = String(body.hallName || '').trim().slice(0, 160);
      const guestCount = Number(body.guestCount);
      const paymentMethod = String(body.paymentMethod || '').trim();
      const notes = String(body.notes || '').trim().slice(0, 2000);
      const packageId = String(body.packageId || '').trim().slice(0, 80);
      const packageQuantity = Math.max(
        1,
        Math.min(20, Math.floor(Number(body.packageQuantity || 1)))
      );
      const rawServices = Array.isArray(body.services) ? body.services.slice(0, 30) : [];
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' && body.receiptDataUrl.trim()
          ? body.receiptDataUrl.trim()
          : '';

      if (!customerName || customerName.length < 2) {
        return c.json({ error: 'يرجى إدخال الاسم الكامل.' }, 400);
      }
      const phoneDigits = customerPhone.replace(/\D/g, '');
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        return c.json({ error: 'يرجى إدخال رقم جوال صحيح للتواصل.' }, 400);
      }
      if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
        return c.json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' }, 400);
      }
      if (city !== 'makkah' && city !== 'jeddah') {
        return c.json({ error: 'الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.' }, 400);
      }
      if (paymentMethod !== 'cash' && paymentMethod !== 'bank_transfer') {
        return c.json({ error: 'طريقة الدفع يجب أن تكون كاش أو تحويل بنكي فقط.' }, 400);
      }
      if (!packageId && rawServices.length === 0) {
        return c.json({ error: 'يرجى اختيار باقة أو خدمة واحدة على الأقل.' }, 400);
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (eventDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
          return c.json({ error: 'صيغة تاريخ المناسبة غير صحيحة.' }, 400);
        }
        if (eventDate < todayIso) {
          return c.json({ error: 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.' }, 400);
        }
      }

      // Validate optional receipt image BEFORE calling Supabase
      let parsedReceipt: { mime: string; bytes: Uint8Array } | null = null;
      if (paymentMethod === 'bank_transfer' && receiptDataUrl) {
        try {
          parsedReceipt = parseDataUrl(receiptDataUrl);
        } catch (err) {
          return c.json(
            {
              error: err instanceof Error ? err.message : 'صيغة إيصال التحويل غير صالحة.',
            },
            400
          );
        }
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json(
          {
            error:
              'قاعدة بيانات Supabase غير مهيأة على الخادم بعد (SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY).',
          },
          503
        );
      }

      // Lookup canonical prices, deposit config & checkout requirements from Supabase catalog ONLY
      const [
        { data: dbPackages, error: packagesErr },
        { data: dbServices, error: servicesErr },
        { data: dbPkgServices, error: pkgServicesErr },
        { data: storeRow, error: storeErr },
      ] = await Promise.all([
        admin.from('packages').select('*'),
        admin.from('services').select('*'),
        admin.from('package_services').select('*').order('sort_order', { ascending: true }),
        admin
          .from('store_settings')
          .select('deposit_enabled, deposit_type, deposit_value')
          .eq('id', 'main')
          .maybeSingle(),
      ]);

      if (packagesErr || servicesErr || pkgServicesErr || storeErr) {
        const dbErrMsg =
          storeErr?.message ||
          packagesErr?.message ||
          servicesErr?.message ||
          pkgServicesErr?.message ||
          'Database read error';
        return c.json(
          {
            error: `تعذر قراءة بيانات الكتالوج أو إعدادات العربون من قاعدة البيانات: ${dbErrMsg}`,
          },
          503
        );
      }

      let chosenPkgName = '';
      let chosenPkgPrice: number | null = null;
      let chosenPkgFeatures: string[] = [];
      const pricedLines: PricedOrderLineInput[] = [];

      if (packageId) {
        const pkgRow = (dbPackages || []).find((p) => p.id === packageId);
        if (!pkgRow || pkgRow.is_visible === false) {
          return c.json({ error: 'الباقة المختارة غير موجودة أو غير متاحة.' }, 400);
        }
        if (
          Array.isArray(pkgRow.cities) &&
          pkgRow.cities.length > 0 &&
          !pkgRow.cities.includes(city)
        ) {
          return c.json(
            { error: `الباقة "${pkgRow.name}" غير متوفرة في المدينة المختارة.` },
            400
          );
        }
        chosenPkgName = pkgRow.name;
        const rawP =
          pkgRow.price === null || pkgRow.price === undefined ? null : Number(pkgRow.price);
        chosenPkgPrice = rawP !== null && Number.isFinite(rawP) && rawP > 0 ? rawP : null;

        const linkedNames = (dbPkgServices || [])
          .filter((ps) => ps.package_id === packageId)
          .map((ps) => {
            const svc = (dbServices || []).find((s) => s.id === ps.service_id);
            if (!svc) return '';
            const qtyLabel = Number(ps.quantity || 1) > 1 ? ` × ${ps.quantity}` : '';
            const noteLabel = ps.note ? ` (${ps.note})` : '';
            return `${svc.name}${qtyLabel}${noteLabel}`;
          })
          .filter(Boolean);
        const rawFeatures = Array.isArray(pkgRow.features) ? pkgRow.features.filter(Boolean) : [];
        chosenPkgFeatures = Array.from(new Set([...linkedNames, ...rawFeatures]));

        pricedLines.push({
          itemType: 'package',
          id: pkgRow.id,
          name: pkgRow.name,
          quantity: packageQuantity,
          unitPrice: chosenPkgPrice,
          lineTotal: chosenPkgPrice !== null ? chosenPkgPrice * packageQuantity : null,
          depositMode: pkgRow.deposit_mode || 'inherit',
          depositValue:
            pkgRow.deposit_value === null || pkgRow.deposit_value === undefined
              ? null
              : Number(pkgRow.deposit_value),
          requiresSchedule: pkgRow.requires_schedule !== false,
          requiresHall: pkgRow.requires_hall !== false,
          requiresGuestInfo: Boolean(pkgRow.requires_guest_info),
        });
      }

      const serviceLines: PackageOrderServiceLine[] = [];
      for (const item of rawServices) {
        const sId = String((item as Record<string, unknown>)?.id || '').trim();
        if (!sId) continue;
        const svcRow = (dbServices || []).find((s) => s.id === sId);
        if (!svcRow) continue;
        if (
          Array.isArray(svcRow.cities) &&
          svcRow.cities.length > 0 &&
          !svcRow.cities.includes(city)
        ) {
          return c.json(
            { error: `الخدمة "${svcRow.name}" غير متوفرة في المدينة المختارة.` },
            400
          );
        }
        const maxQty = svcRow.allow_quantity ? Math.max(1, Number(svcRow.max_quantity || 20)) : 1;
        const rawQty = Number((item as Record<string, unknown>)?.quantity || 1);
        const qty = Math.max(1, Math.min(maxQty, Math.floor(rawQty)));
        const rawUnit =
          svcRow.price === null || svcRow.price === undefined ? null : Number(svcRow.price);
        const unitPrice = rawUnit !== null && Number.isFinite(rawUnit) && rawUnit > 0 ? rawUnit : null;
        const lineTotal = unitPrice !== null ? unitPrice * qty : null;

        serviceLines.push({
          id: svcRow.id,
          name: svcRow.name,
          quantity: qty,
          unitPrice,
          lineTotal,
        });
        pricedLines.push({
          itemType: 'service',
          id: svcRow.id,
          name: svcRow.name,
          quantity: qty,
          unitPrice,
          lineTotal,
          depositMode: svcRow.deposit_mode || 'inherit',
          depositValue:
            svcRow.deposit_value === null || svcRow.deposit_value === undefined
              ? null
              : Number(svcRow.deposit_value),
          requiresSchedule: svcRow.requires_schedule !== false,
          requiresHall: svcRow.requires_hall !== false,
          requiresGuestInfo: Boolean(svcRow.requires_guest_info),
        });
      }

      if (!chosenPkgName && serviceLines.length === 0) {
        return c.json({ error: 'لم يتم العثور على باقات أو خدمات صالحة في الطلب.' }, 400);
      }

      // Compute server-only deposit, remaining & conditional checkout requirements
      let financials;
      try {
        financials = calculateServerOrderFinancials({
          lines: pricedLines,
          storeDeposit: normalizeDepositConfig(storeRow),
          paymentMethod: paymentMethod as PaymentMethod,
          hasReceiptAttached: Boolean(parsedReceipt),
        });
      } catch (calcErr) {
        return c.json(
          {
            error:
              calcErr instanceof Error ? calcErr.message : 'تعذر حساب العربون من إعدادات المتجر.',
          },
          400
        );
      }

      if (financials.requiresSchedule && (!eventDate || !eventTime)) {
        return c.json({ error: 'يرجى تحديد تاريخ ووقت المناسبة.' }, 400);
      }
      if (financials.requiresHall && !hallName) {
        return c.json({ error: 'يرجى إدخال اسم القاعة أو الموقع.' }, 400);
      }
      if (financials.requiresGuestInfo) {
        if (!eventType) {
          return c.json({ error: 'يرجى تحديد نوع المناسبة.' }, 400);
        }
        if (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 10000) {
          return c.json({ error: 'يرجى إدخال عدد حضور تقريبي صحيح.' }, 400);
        }
      }

      // Sliding-window rate limit + duplicate submission check (fail-closed)
      const ipHash = await sha256Hex(getClientIp(c));
      const { data: rlData, error: rlErr } = await admin.rpc('check_package_order_rate_limit', {
        p_ip_hash: ipHash,
        p_phone_digits: phoneDigits,
        p_package_id: packageId,
        p_event_date: eventDate || null,
      });
      if (rlErr || !rlData) {
        return c.json(
          {
            error: 'تعذر التحقق من حد الطلبات المسموح حالياً. يرجى المحاولة بعد قليل.',
          },
          503
        );
      }
      if (rlData.allowed === false) {
        return c.json(
          {
            error: rlData.reason || 'تم تجاوز الحد المسموح للإرسال حالياً، يرجى المحاولة لاحقاً.',
          },
          429
        );
      }

      // Optional caller authentication so order links to customer account if signed in
      const callerAuth = await authenticateRequest(c, env);

      const now = new Date();
      const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(
        2,
        '0'
      )}${String(now.getDate()).padStart(2, '0')}`;
      const rand4 = Math.floor(1000 + Math.random() * 9000);
      const orderId = `ord-${Date.now()}-${rand4}`;
      const orderNumber = `ERT-ORD-${yymmdd}-${rand4}`;

      // Upload optional bank transfer receipt to private bucket `ertah-receipts`
      let uploadedReceiptPath = '';
      if (parsedReceipt) {
        const ext =
          parsedReceipt.mime === 'image/png'
            ? 'png'
            : parsedReceipt.mime === 'image/webp'
              ? 'webp'
              : 'jpg';
        const storagePath = `package-orders/${orderId}/receipt-${Date.now()}.${ext}`;
        const { error: uploadErr } = await admin.storage
          .from('ertah-receipts')
          .upload(storagePath, parsedReceipt.bytes, {
            contentType: parsedReceipt.mime,
            upsert: false,
          });
        if (uploadErr) {
          return c.json({ error: `تعذر رفع صورة إيصال التحويل: ${uploadErr.message}` }, 400);
        }
        uploadedReceiptPath = storagePath;
      }

      const validGuestCount =
        Number.isFinite(guestCount) && guestCount > 0
          ? Math.min(10000, Math.floor(guestCount))
          : null;

      const insertPayload = {
        id: orderId,
        order_number: orderNumber,
        user_id: callerAuth?.user.id || null,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        city,
        event_type: eventType,
        event_date: eventDate || null,
        event_time: eventTime,
        hall_name: hallName,
        guest_count: validGuestCount,
        package_id: packageId,
        package_name: chosenPkgName,
        package_price: chosenPkgPrice,
        package_quantity: packageQuantity,
        package_features: chosenPkgFeatures,
        services_items: serviceLines,
        total_amount:
          financials.totalAmount > 0 ? financials.totalAmount : financials.hasUnpricedItems ? null : 0,
        deposit_required: financials.depositRequired,
        paid_amount: 0,
        remaining_amount: financials.remainingAmount,
        deposit_status: financials.depositStatus,
        has_unpriced_items: financials.hasUnpricedItems,
        order_kind: financials.orderKind,
        payment_method: paymentMethod,
        payment_status: financials.initialPaymentStatus,
        bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
        account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
        transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
        receipt_path: uploadedReceiptPath,
        notes,
        status: 'new_pending_review',
        admin_notes: '',
        email_status: 'pending',
        email_error: '',
      };

      const { data: createdRow, error: insertErr } = await admin
        .from('package_orders')
        .insert(insertPayload)
        .select('*')
        .single();

      if (insertErr || !createdRow) {
        if (uploadedReceiptPath) {
          await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
        }
        return c.json({ error: insertErr?.message || 'تعذر حفظ الطلب في قاعدة البيانات.' }, 400);
      }

      const orderRecord = mapPackageOrderRow(createdRow);

      // Record initial payment / deposit entry in unified `public.payments` ledger (NEVER marked paid)
      if (financials.totalAmount > 0) {
        const ledgerStatus: PaymentStatus =
          paymentMethod === 'bank_transfer' && uploadedReceiptPath ? 'pending_verification' : 'unpaid';
        const { error: payInsErr } = await admin.from('payments').insert({
          id: `pay-${Date.now()}-${rand4}`,
          booking_id: null,
          package_order_id: orderId,
          user_id: callerAuth?.user.id || null,
          method: paymentMethod,
          payment_kind: financials.initialPaymentKind,
          amount: financials.initialPaymentAmount,
          status: ledgerStatus,
          receipt_path: uploadedReceiptPath,
          bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
          account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
          transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
          notes:
            financials.depositRequired > 0
              ? 'دفعة العربون المطلوبة لتأكيد الطلب'
              : 'المبلغ الإجمالي للطلب',
        });
        if (payInsErr) {
          await admin.from('package_orders').delete().eq('id', orderId);
          if (uploadedReceiptPath) {
            await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
          }
          return c.json({ error: `تعذر حفظ سجل الدفع للطلب: ${payInsErr.message}` }, 500);
        }
      }

      // Bank details & one-time receipt upload token ONLY for this bank_transfer order
      let bankDetails: Record<string, string> | null = null;
      let receiptUploadToken: string | null = null;
      if (paymentMethod === 'bank_transfer') {
        const { data: bankRow, error: bankErr } = await admin
          .from('store_bank_settings')
          .select('bank_name, bank_account_name, bank_account_number, bank_iban')
          .eq('id', 'main')
          .maybeSingle();

        if (bankErr) {
          console.error('Bank details read error:', bankErr.message);
        }

        bankDetails = {
          bankName: String(bankRow?.bank_name || ''),
          bankAccountName: String(bankRow?.bank_account_name || ''),
          bankAccountNumber: String(bankRow?.bank_account_number || ''),
          bankIban: String(bankRow?.bank_iban || ''),
        };

        if (!uploadedReceiptPath) {
          receiptUploadToken = randomHex(32);
          const tokenHash = await sha256Hex(receiptUploadToken);
          const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
          const { error: tokInsErr } = await admin.from('package_order_tokens').insert({
            id: `pot-${Date.now()}-${rand4}`,
            order_id: orderId,
            token_hash: tokenHash,
            expires_at: expiresAt,
          });
          if (tokInsErr) {
            await admin.from('payments').delete().eq('package_order_id', orderId);
            await admin.from('package_orders').delete().eq('id', orderId);
            return c.json(
              {
                error: `تعذر إصدار رمز رفع الإيصال للطلب: ${tokInsErr.message}`,
              },
              500
            );
          }
        }
      }

      // Best-effort atomic customer CRM record upsert (increments orders_count)
      try {
        await admin.rpc('upsert_ertah_customer', {
          p_user_id: callerAuth?.user.id || null,
          p_full_name: customerName,
          p_phone: customerPhone,
          p_email: customerEmail,
          p_city: city,
        });
      } catch {
        // Non-critical CRM sync
      }

      // Dispatch email on server (never fails or duplicates order if email fails)
      const emailOutcome = await dispatchOrderEmail(
        admin,
        orderRecord,
        getAppOrigin(c, env, defaultPort),
        env
      );
      orderRecord.emailStatus = emailOutcome.emailStatus;
      orderRecord.emailError = emailOutcome.emailError;

      // Best-effort in-app admin notification if root admin or active admin row exists
      try {
        const { data: adminRoleRows } = await admin
          .from('admin_roles')
          .select('uid')
          .eq('active', true)
          .limit(3);
        const targetUid = adminRoleRows?.[0]?.uid || callerAuth?.user.id;
        if (targetUid) {
          await admin.from('notifications').insert({
            id: `ntf-${Date.now()}-${rand4}`,
            target_role: 'admin',
            user_id: targetUid,
            created_by: callerAuth?.user.id || 'guest',
            title: `طلب جديد (${orderNumber})`,
            message: `طلب من ${customerName} — ${chosenPkgName || serviceLines.map((s) => s.name).join('، ')}`,
            type: 'new_package_order',
            related_booking_id: orderId,
            is_read: false,
          });
        }
      } catch {
        // Non-critical notification insert
      }

      return c.json(
        {
          order: orderRecord,
          bankDetails,
          receiptUploadToken,
          emailStatus: emailOutcome.emailStatus,
          emailError: emailOutcome.emailError,
        },
        201
      );
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء إنشاء الطلب.',
        },
        500
      );
    }
  });

  // Upload bank transfer receipt for an existing package_order (guest via one-time token OR authenticated owner/admin)
  app.post('/api/orders/upload-receipt', async (c) => {
    try {
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const body = await readJsonBody(c);
      const orderId = String(body.orderId || '').trim();
      const uploadToken = String(body.receiptUploadToken || '').trim();
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl.trim() : '';

      if (!orderId || !receiptDataUrl || bankName.length < 2 || accountHolder.length < 2) {
        return c.json(
          {
            error: 'يرجى إدخال اسم البنك واسم صاحب الحساب وإرفاق صورة إيصال التحويل.',
          },
          400
        );
      }

      const parsedReceipt = parseDataUrl(receiptDataUrl);
      const { data: orderRow, error: orderErr } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (orderErr || !orderRow) {
        return c.json({ error: 'الطلب غير موجود.' }, 404);
      }
      if (orderRow.payment_method !== 'bank_transfer') {
        return c.json({ error: 'طريقة الدفع لهذا الطلب ليست تحويلاً بنكياً.' }, 400);
      }
      if (orderRow.status === 'cancelled' || orderRow.status === 'rejected') {
        return c.json({ error: 'لا يمكن رفع إيصال لطلب ملغى أو مرفوض.' }, 400);
      }
      if (orderRow.payment_status === 'paid') {
        return c.json({ error: 'تم سداد وإقفال المدفوعات لهذا الطلب مسبقاً.' }, 400);
      }

      const callerAuth = await authenticateRequest(c, env);
      const isAdminCaller = callerAuth ? await verifyAdminCaller(env, callerAuth.user) : false;
      const isOwner = Boolean(
        callerAuth && orderRow.user_id && orderRow.user_id === callerAuth.user.id
      );

      let claimedToken: { id: string; claimIso: string } | null = null;
      if (!isAdminCaller && !isOwner) {
        if (!uploadToken || uploadToken.length < 32) {
          return c.json({ error: 'رمز رفع الإيصال مفقود أو غير صالح.' }, 403);
        }
        const tokenHash = await sha256Hex(uploadToken);
        const claimIso = new Date().toISOString();
        const { data: tokRow, error: tokClaimErr } = await admin
          .from('package_order_tokens')
          .update({ used_at: claimIso })
          .eq('order_id', orderId)
          .eq('token_hash', tokenHash)
          .is('used_at', null)
          .gt('expires_at', claimIso)
          .select('id')
          .maybeSingle();

        if (tokClaimErr) {
          return c.json({ error: 'تعذر التحقق من رمز رفع الإيصال.' }, 500);
        }
        if (!tokRow) {
          return c.json({ error: 'رمز رفع الإيصال منتهي الصلاحية أو مستخدم مسبقاً.' }, 403);
        }
        claimedToken = { id: tokRow.id, claimIso };
      }

      const releaseClaimedToken = async () => {
        if (!claimedToken) return;
        await admin
          .from('package_order_tokens')
          .update({ used_at: null })
          .eq('id', claimedToken.id)
          .eq('used_at', claimedToken.claimIso);
      };

      const ext =
        parsedReceipt.mime === 'image/png'
          ? 'png'
          : parsedReceipt.mime === 'image/webp'
            ? 'webp'
            : 'jpg';
      const storagePath = `package-orders/${orderId}/receipt-${Date.now()}.${ext}`;

      const { error: uploadErr } = await admin.storage
        .from('ertah-receipts')
        .upload(storagePath, parsedReceipt.bytes, {
          contentType: parsedReceipt.mime,
          upsert: false,
        });

      if (uploadErr) {
        await releaseClaimedToken();
        return c.json({ error: `تعذر رفع صورة الإيصال: ${uploadErr.message}` }, 400);
      }

      const hasDeposit = Number(orderRow.deposit_required || 0) > 0;
      const depositNotYetConfirmed =
        hasDeposit && orderRow.deposit_status !== 'deposit_confirmed';

      const { data: updatedOrder, error: updErr } = await admin
        .from('package_orders')
        .update({
          bank_name: bankName,
          account_holder: accountHolder,
          transfer_ref: transferRef,
          receipt_path: storagePath,
          payment_status: 'pending_verification',
          deposit_status: depositNotYetConfirmed
            ? 'pending_verification'
            : orderRow.deposit_status || 'not_required',
        })
        .eq('id', orderId)
        .select('*')
        .single();

      if (updErr || !updatedOrder) {
        await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
        await releaseClaimedToken();
        return c.json({ error: updErr?.message || 'تعذر تحديث بيانات الإيصال للطلب.' }, 400);
      }

      const targetKind: PaymentKind = depositNotYetConfirmed
        ? 'deposit'
        : Number(orderRow.paid_amount || 0) > 0
          ? 'remaining'
          : 'full';
      const dueAmount = depositNotYetConfirmed
        ? Number(orderRow.deposit_required || 0)
        : Math.max(0, Number(orderRow.remaining_amount ?? orderRow.total_amount ?? 0));

      const { data: existingOpenPay, error: openPayErr } = await admin
        .from('payments')
        .select('id, status')
        .eq('package_order_id', orderId)
        .in('status', ['unpaid', 'pending_verification'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (openPayErr) {
        await admin
          .from('package_orders')
          .update({
            bank_name: orderRow.bank_name,
            account_holder: orderRow.account_holder,
            transfer_ref: orderRow.transfer_ref,
            receipt_path: orderRow.receipt_path,
            payment_status: orderRow.payment_status,
            deposit_status: orderRow.deposit_status,
          })
          .eq('id', orderId);
        await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
        await releaseClaimedToken();
        return c.json({ error: `تعذر قراءة سجل الدفعات: ${openPayErr.message}` }, 500);
      }

      if (existingOpenPay) {
        const { error: payUpdErr } = await admin
          .from('payments')
          .update({
            status: 'pending_verification',
            receipt_path: storagePath,
            bank_name: bankName,
            account_holder: accountHolder,
            transfer_ref: transferRef,
            review_notes: '',
          })
          .eq('id', existingOpenPay.id);
        if (payUpdErr) {
          await admin
            .from('package_orders')
            .update({
              bank_name: orderRow.bank_name,
              account_holder: orderRow.account_holder,
              transfer_ref: orderRow.transfer_ref,
              receipt_path: orderRow.receipt_path,
              payment_status: orderRow.payment_status,
              deposit_status: orderRow.deposit_status,
            })
            .eq('id', orderId);
          await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
          await releaseClaimedToken();
          return c.json({ error: `تعذر تحديث سجل الدفعات: ${payUpdErr.message}` }, 500);
        }
      } else {
        const { error: payInsErr } = await admin.from('payments').insert({
          id: `pay-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
          booking_id: null,
          package_order_id: orderId,
          user_id: orderRow.user_id || null,
          method: 'bank_transfer',
          payment_kind: targetKind,
          amount: dueAmount,
          status: 'pending_verification',
          receipt_path: storagePath,
          bank_name: bankName,
          account_holder: accountHolder,
          transfer_ref: transferRef,
          notes:
            targetKind === 'deposit'
              ? 'إيصال تحويل بنكي للعربون'
              : 'إيصال تحويل بنكي للدفعة',
        });
        if (payInsErr) {
          await admin
            .from('package_orders')
            .update({
              bank_name: orderRow.bank_name,
              account_holder: orderRow.account_holder,
              transfer_ref: orderRow.transfer_ref,
              receipt_path: orderRow.receipt_path,
              payment_status: orderRow.payment_status,
              deposit_status: orderRow.deposit_status,
            })
            .eq('id', orderId);
          await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
          await releaseClaimedToken();
          return c.json({ error: `تعذر حفظ سجل الدفع: ${payInsErr.message}` }, 500);
        }
      }

      return c.json({
        ok: true,
        receiptPath: storagePath,
        order: mapPackageOrderRow(updatedOrder),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر رفع الإيصال' }, 400);
    }
  });

  // Customer's own package_orders
  app.get('/api/orders/my', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لعرض طلباتك.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: false });

      if (error) {
        return c.json({ error: error.message }, 400);
      }
      return c.json({ orders: (data || []).map(mapPackageOrderRow) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحميل الطلبات' }, 500);
    }
  });

  // Admin: List all new/history package orders
  app.get('/api/admin/orders', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        return c.json({ error: error.message }, 400);
      }
      return c.json({ orders: (data || []).map(mapPackageOrderRow) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحميل الطلبات' }, 500);
    }
  });

  // Admin: Approve / Reject / Update status & adminNotes of an order
  app.patch('/api/admin/orders/:id', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const body = await readJsonBody(c);
      const allowedStatuses: PackageOrderStatus[] = [
        'new_pending_review',
        'approved',
        'in_progress',
        'completed',
        'rejected',
        'cancelled',
      ];
      if (body.paymentStatus !== undefined) {
        return c.json(
          {
            error:
              'لا يمكن تعديل حالة الدفع يدوياً؛ تُحدَّث تلقائياً عبر إجراءات العربون وسجل الدفعات.',
          },
          400
        );
      }
      const patch: Record<string, unknown> = {};
      if (
        typeof body.status === 'string' &&
        allowedStatuses.includes(body.status as PackageOrderStatus)
      ) {
        patch.status = body.status;
      }
      if (body.adminNotes !== undefined) {
        patch.admin_notes = String(body.adminNotes || '').slice(0, 1500);
      }

      if (Object.keys(patch).length === 0) {
        return c.json({ error: 'لا توجد تعديلات صالحة.' }, 400);
      }

      const { data, error } = await admin
        .from('package_orders')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();

      if (error || !data) {
        return c.json({ error: error?.message || 'تعذر تحديث الطلب.' }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'update_package_order',
        entity_type: 'package_order',
        entity_id: id,
        details: JSON.stringify(patch),
      });

      return c.json({ order: mapPackageOrderRow(data) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحديث الطلب' }, 500);
    }
  });

  // Customer (owner) or Admin: Read payment ledger for an order or booking
  app.get('/api/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لعرض سجل الدفعات.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const targetType = c.req.query('targetType') === 'booking' ? 'booking' : 'package_order';
      const isAdmin = await verifyAdminCaller(env, auth.user);

      if (!isAdmin) {
        const table = targetType === 'booking' ? 'bookings' : 'package_orders';
        const { data: parentRow } = await admin
          .from(table)
          .select('user_id')
          .eq('id', id)
          .maybeSingle();
        if (!parentRow || parentRow.user_id !== auth.user.id) {
          return c.json({ error: 'غير مصرح بالوصول إلى سجل دفعات هذا الطلب.' }, 403);
        }
      }

      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const { data: payRows, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false });

      if (error) {
        return c.json({ error: error.message }, 400);
      }

      return c.json({ payments: (payRows || []).map(mapPaymentRow) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الدفعات' }, 500);
    }
  });

  // Admin: Read payment ledger for an order or booking
  app.get('/api/admin/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const targetType = c.req.query('targetType') === 'booking' ? 'booking' : 'package_order';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';

      const { data, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false });

      if (error) {
        return c.json({ error: error.message }, 400);
      }

      return c.json({ payments: (data || []).map(mapPaymentRow) });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الدفعات' }, 500);
    }
  });

  // Admin: Confirm deposit, reject receipt, record remaining/additional payment, or refund deposit
  app.post('/api/admin/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const body = await readJsonBody(c);
      const targetType = body.targetType === 'booking' ? 'booking' : 'package_order';
      const action = String(body.action || '').trim() as AdminLedgerAction;
      const allowedActions: AdminLedgerAction[] = [
        'confirm_deposit',
        'reject_receipt',
        'record_payment',
        'refund_deposit',
      ];
      if (!allowedActions.includes(action)) {
        return c.json({ error: 'الإجراء المالي المطلوب غير مدعوم.' }, 400);
      }

      const paymentId = body.paymentId ? String(body.paymentId).trim() : null;
      const method: PaymentMethod = body.method === 'bank_transfer' ? 'bank_transfer' : 'cash';
      const amount =
        body.amount !== undefined && body.amount !== null && body.amount !== ''
          ? Number(body.amount)
          : null;
      const notes = String(body.notes || '').slice(0, 600);
      const actorEmail = auth.user.email || auth.user.id;

      // Primary atomic execution via PostgreSQL RPC `admin_process_ertah_payment`
      const { data: rpcRes, error: rpcErr } = await admin.rpc('admin_process_ertah_payment', {
        p_target_type: targetType,
        p_target_id: id,
        p_action: action,
        p_payment_id: paymentId,
        p_method: method,
        p_amount: amount,
        p_notes: notes,
        p_actor_email: actorEmail,
      });

      if (rpcErr) {
        if (
          rpcErr.message.includes('admin_process_ertah_payment') &&
          rpcErr.message.includes('does not exist')
        ) {
          const table = targetType === 'booking' ? 'bookings' : 'package_orders';
          const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
          const [{ data: parentRow }, { data: payRows }] = await Promise.all([
            admin.from(table).select('*').eq('id', id).maybeSingle(),
            admin.from('payments').select('*').eq(col, id).order('created_at', { ascending: true }),
          ]);
          if (!parentRow) {
            return c.json({ error: 'السجل غير موجود.' }, 404);
          }
          const existingPayments = (payRows || []).map(mapPaymentRow);
          const ledgerOutcome = applyAdminLedgerAction({
            targetType,
            targetId: id,
            userId: parentRow.user_id || null,
            totalAmount: Number(parentRow.total_amount || 0),
            depositRequired: Number(parentRow.deposit_required || 0),
            depositStatus: (parentRow.deposit_status || 'not_required') as DepositStatus,
            paymentMethod: parentRow.payment_method === 'bank_transfer' ? 'bank_transfer' : 'cash',
            action,
            payments: existingPayments,
            paymentId: paymentId || undefined,
            method,
            amount: amount ?? undefined,
            notes,
            actorEmail,
          });

          for (const p of ledgerOutcome.updatedPayments) {
            const { error: payUpdErr } = await admin.from('payments').upsert({
              id: p.id,
              booking_id: p.bookingId ?? null,
              package_order_id: p.packageOrderId ?? null,
              user_id: p.userId ?? null,
              method: p.method,
              payment_kind: p.paymentKind,
              amount: p.amount,
              status: p.status,
              receipt_path: p.receiptPath || '',
              bank_name: p.bankName || '',
              account_holder: p.accountHolder || '',
              transfer_ref: p.transferRef || '',
              notes: p.notes || '',
              review_notes: p.reviewNotes || '',
              verified_by: p.verifiedBy || '',
              paid_at: p.paidAt || null,
            });
            if (payUpdErr) {
              throw new Error(`تعذر تحديث سجل الدفعات: ${payUpdErr.message}`);
            }
          }

          const { error: parentUpdErr } = await admin
            .from(table)
            .update({
              paid_amount: ledgerOutcome.aggregate.paidAmount,
              remaining_amount: ledgerOutcome.aggregate.remainingAmount,
              deposit_status: ledgerOutcome.aggregate.depositStatus,
              payment_status: ledgerOutcome.aggregate.paymentStatus,
            })
            .eq('id', id);
          if (parentUpdErr) {
            throw new Error(`تعذر تحديث ملخص المدفوعات على الطلب: ${parentUpdErr.message}`);
          }
        } else {
          return c.json({ error: rpcErr.message }, 400);
        }
      }

      const table = targetType === 'booking' ? 'bookings' : 'package_orders';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const [{ data: updatedParent }, { data: updatedPayments }] = await Promise.all([
        admin.from(table).select('*').eq('id', id).maybeSingle(),
        admin.from('payments').select('*').eq(col, id).order('created_at', { ascending: false }),
      ]);

      if (updatedParent?.user_id) {
        const refLabel = updatedParent.order_number || updatedParent.reference_number || id;
        const notifCopy: Record<AdminLedgerAction, { title: string; message: string }> = {
          confirm_deposit: {
            title: `تم تأكيد العربون (${refLabel})`,
            message: `تم تأكيد استلام العربون بقيمة ${updatedParent.deposit_required} ر.س، والمتبقي ${updatedParent.remaining_amount} ر.س.`,
          },
          reject_receipt: {
            title: `تم رفض إيصال التحويل (${refLabel})`,
            message: notes
              ? `السبب: ${notes}`
              : 'تعذر قبول الإيصال المرفق، يمكنك إعادة رفعه أو التواصل معنا.',
          },
          record_payment: {
            title: `تم تسجيل دفعة جديدة (${refLabel})`,
            message: `إجمالي المدفوع الآن ${updatedParent.paid_amount} ر.س، والمتبقي ${updatedParent.remaining_amount} ر.س.`,
          },
          refund_deposit: {
            title: `تم استرداد العربون (${refLabel})`,
            message: notes || 'تم تسجيل عملية استرداد العربون من الإدارة.',
          },
        };
        try {
          await admin.from('notifications').insert({
            id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            target_role: 'user',
            user_id: updatedParent.user_id,
            created_by: auth.user.id,
            title: notifCopy[action].title,
            message: notifCopy[action].message,
            type: `payment_${action}`,
            related_booking_id: id,
            is_read: false,
          });
        } catch {
          // Non-critical notification
        }
      }

      return c.json({
        ok: true,
        result: rpcRes || null,
        order:
          targetType === 'package_order' && updatedParent
            ? mapPackageOrderRow(updatedParent)
            : undefined,
        booking: targetType === 'booking' ? updatedParent : undefined,
        payments: (updatedPayments || []).map(mapPaymentRow),
      });
    } catch (err) {
      return c.json(
        {
          error: err instanceof Error ? err.message : 'تعذر تنفيذ العملية المالية.',
        },
        400
      );
    }
  });

  // Admin: Retry sending new-order email without duplicating order
  app.post('/api/admin/orders/:id/resend-email', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error || !data) {
        return c.json({ error: 'الطلب غير موجود.' }, 404);
      }

      const order = mapPackageOrderRow(data);
      const outcome = await dispatchOrderEmail(
        admin,
        order,
        getAppOrigin(c, env, defaultPort),
        env
      );
      return c.json({
        ok: outcome.emailStatus === 'sent',
        emailStatus: outcome.emailStatus,
        emailError: outcome.emailError,
        messageId: outcome.messageId || '',
        skippedDuplicate: Boolean(outcome.skippedDuplicate),
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر إعادة الإرسال' }, 500);
    }
  });

  // Event-driven booking notifications (newBooking, newBankTransfer, bookingConfirmed, bookingCancelled)
  app.post('/api/notifications/event', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ ok: false, skipped: true });
      }
      const body = await readJsonBody(c);
      const eventType = String(body.eventType || '').trim();
      const bookingId = String(body.bookingId || '').trim();
      if (!bookingId) {
        return c.json({ error: 'معرف الحجز مفقود.' }, 400);
      }

      const isAdminCaller = await verifyAdminCaller(env, auth.user);
      const { data: booking } = await admin
        .from('bookings')
        .select('*')
        .eq('id', bookingId)
        .maybeSingle();

      if (!booking) {
        return c.json({ error: 'الحجز غير موجود.' }, 404);
      }
      if (!isAdminCaller && booking.user_id !== auth.user.id) {
        return c.json({ error: 'غير مصرح.' }, 403);
      }

      const cfg = await resolveEmailConfig(admin, env);
      if (!cfg.notificationsEnabled) {
        return c.json({ ok: false, disabled: true });
      }

      const prefMap: Record<string, boolean> = {
        new_booking: cfg.notificationPreferences.newBooking,
        new_bank_transfer: cfg.notificationPreferences.newBankTransfer,
        booking_confirmed: cfg.notificationPreferences.bookingConfirmed,
        booking_cancelled: cfg.notificationPreferences.bookingCancelled,
      };
      if (prefMap[eventType] === false) {
        return c.json({ ok: false, disabled: true });
      }

      const titleMap: Record<string, string> = {
        new_booking: `حجز جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        new_bank_transfer: `إيصال تحويل بنكي جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_confirmed: `تأكيد الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_cancelled: `إلغاء الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
      };
      const subject = titleMap[eventType];
      if (!subject) {
        return c.json({ error: 'نوع الإشعار غير مدعوم.' }, 400);
      }

      const adminUrl = `${getAppOrigin(c, env, defaultPort)}/admin/bookings`;
      const cityName = booking.city === 'makkah' ? 'مكة المكرمة' : 'جدة';
      const html = buildEventNotificationHtml({
        title: subject,
        referenceNumber: String(booking.reference_number),
        lines: [
          { label: 'العميل', value: String(booking.customer_name) },
          { label: 'رقم الجوال', value: String(booking.customer_phone) },
          { label: 'المدينة', value: cityName },
          ...(booking.hall_name ? [{ label: 'القاعة', value: String(booking.hall_name) }] : []),
          ...(booking.event_date
            ? [
                {
                  label: 'تاريخ المناسبة',
                  value: `${booking.event_date}${booking.start_time ? ` (${booking.start_time})` : ''}`,
                },
              ]
            : []),
          { label: 'الإجمالي', value: `${booking.total_amount} ر.س` },
        ],
        adminUrl,
      });

      const result = await sendEmailMessage(
        cfg,
        {
          to: cfg.recipientEmail,
          subject,
          html,
          text: `${subject}\nالمرجع: ${booking.reference_number}\nالعميل: ${booking.customer_name}\nالجوال: ${booking.customer_phone}\nالقاعة: ${booking.hall_name}`,
          adminUrl,
        },
        env,
        smtpAdapter
      );

      const sentAt = new Date().toISOString();
      await recordEmailNotification(admin, {
        orderId: String(booking.id),
        orderNumber: String(booking.reference_number),
        notificationType: eventType,
        recipientEmail: cfg.recipientEmail,
        subject,
        provider: cfg.provider,
        status: 'accepted',
        providerMessageId: result.messageId || '',
        sentAt,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        lastSentAt: sentAt,
        lastSentMessageId: result.messageId || '',
        lastSentSubject: subject,
        lastSentRecipient: cfg.recipientEmail,
        lastDeliveryStatus: 'accepted',
      });

      return c.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'تعذر الإرسال' }, 400);
    }
  });

  // Admin: Read Email Settings (NEVER returns secret keys or passwords)
  app.get('/api/admin/email-settings', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(cfg) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'تعذر قراءة إعدادات البريد' },
        500
      );
    }
  });

  // Admin: Save Email Settings safely on server
  app.put('/api/admin/email-settings', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const b = await readJsonBody(c);
      const provider = b.provider === 'smtp' ? 'smtp' : 'resend';
      const recipientEmail = String(b.recipientEmail || DEFAULT_RECIPIENT_EMAIL).trim();
      if (!recipientEmail || !recipientEmail.includes('@')) {
        return c.json({ error: 'يرجى إدخال بريد إلكتروني مستلم صحيح.' }, 400);
      }

      const senderEmail = String(b.senderEmail || '').trim();
      const fromName = String(b.fromName || DEFAULT_FROM_NAME).trim() || DEFAULT_FROM_NAME;
      const replyTo = String(b.replyTo || '').trim();
      if (replyTo && !replyTo.includes('@')) {
        return c.json({ error: 'بريد الرد (Reply-To) غير صالح.' }, 400);
      }

      const derivedDomain = isResendTestAddress(senderEmail)
        ? ''
        : extractDomainFromAddress(senderEmail);
      const sendingDomain = String(b.sendingDomain || derivedDomain || '')
        .trim()
        .toLowerCase();

      if (provider === 'resend' && senderEmail) {
        const senderDom = extractDomainFromAddress(senderEmail);
        if (isConsumerEmailDomain(senderDom)) {
          return c.json(
            {
              error: `لا يمكن استخدام (${senderDom}) كنطاق إرسال في Resend؛ يجب توثيق نطاق خاص أو استخدام عنوان اختبار Resend (onboarding@resend.dev).`,
            },
            400
          );
        }
      }

      const currentCfg = await resolveEmailConfig(admin, env);
      const prefs = normalizeNotificationPreferences(b.notificationPreferences);
      const payload = {
        id: 'main',
        service_name: 'Resend',
        provider,
        recipient_email: recipientEmail,
        sender_email: senderEmail,
        from_name: fromName,
        reply_to: replyTo,
        sending_domain: sendingDomain,
        domain_status: isResendTestAddress(senderEmail)
          ? 'test_mode'
          : !sendingDomain
            ? 'needs_setup'
            : undefined,
        connection_status:
          !currentCfg.resendApiKey && provider === 'resend' ? 'needs_setup' : undefined,
        webhooks_enabled: Boolean(b.webhooksEnabled),
        smtp_host: String(b.smtpHost || '').trim(),
        smtp_port: Math.max(1, Math.min(65535, Number(b.smtpPort) || 587)),
        smtp_secure: Boolean(b.smtpSecure),
        smtp_user: String(b.smtpUser || '').trim(),
        notifications_enabled: b.notificationsEnabled !== false,
        notification_preferences: prefs,
      };

      const cleanPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(payload).filter(([, v]) => v !== undefined)
      );

      const { error } = await admin.from('email_settings').upsert(cleanPayload, { onConflict: 'id' });
      if (error) {
        return c.json({ error: error.message }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'update_email_settings',
        entity_type: 'email_settings',
        entity_id: 'main',
        details: `provider=${payload.provider}, recipient=${payload.recipient_email}, domain=${sendingDomain}, enabled=${payload.notifications_enabled}`,
      });

      const resolved = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات البريد' },
        500
      );
    }
  });

  // Admin: Enable / Disable Order Email Notifications explicitly
  app.patch('/api/admin/email-settings/toggle', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const body = await readJsonBody(c);
      const enabled = Boolean(body.notificationsEnabled);
      const { error } = await admin
        .from('email_settings')
        .upsert({ id: 'main', notifications_enabled: enabled }, { onConflict: 'id' });
      if (error) {
        return c.json({ error: error.message }, 400);
      }
      const resolved = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'تعذر تحديث حالة الإشعارات' },
        500
      );
    }
  });

  // Admin: Test Email Provider Connection (REAL check against Resend API)
  app.post('/api/admin/email-test', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const result = await testEmailConnection(cfg, admin, smtpAdapter);
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      if (!result.ok) {
        return c.json({ ...result, settings: updated }, 400);
      }
      return c.json({ ...result, settings: updated });
    } catch (err) {
      return c.json(
        {
          ok: false,
          details: err instanceof Error ? err.message : 'فشل اختبار اتصال البريد',
        },
        400
      );
    }
  });

  // Admin: Verify Sending Domain & Fetch Live DNS Records from Resend
  app.post('/api/admin/email-verify-domain', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const body = await readJsonBody(c);
      const explicitDomain = typeof body.domain === 'string' ? body.domain.trim() : undefined;
      const result = await verifySendingDomainWithResend(cfg, admin, explicitDomain);
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      return c.json({ ...result, settings: updated }, result.ok ? 200 : 400);
    } catch (err) {
      return c.json(
        {
          ok: false,
          details: err instanceof Error ? err.message : 'تعذر التحقق من نطاق الإرسال',
        },
        500
      );
    }
  });

  // Admin: Read Email Notification Logs
  app.get('/api/admin/email-logs', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const { data, error } = await admin
        .from('email_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) {
        return c.json({ error: error.message }, 400);
      }
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const logs = (data || []).map((r: any) => ({
        id: r.id,
        orderId: r.order_id || '',
        orderNumber: r.order_number || '',
        notificationType: r.notification_type || 'new_order',
        recipientEmail: r.recipient_email,
        subject: r.subject,
        provider: r.provider,
        status: r.status,
        providerMessageId: r.provider_message_id || '',
        errorMessage: r.error_message || '',
        retryCount: Number(r.retry_count || 0),
        webhookEvent: r.webhook_event || '',
        sentAt: r.sent_at || null,
        deliveredAt: r.delivered_at || null,
        createdAt: r.created_at,
      }));
      /* eslint-enable @typescript-eslint/no-explicit-any */
      return c.json({ logs });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الإشعارات' }, 500);
    }
  });

  // Admin: Send Test Notification Email
  app.post('/api/admin/email-send-test', async (c) => {
    const env = getEnv(c);
    try {
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const targetEmail = cfg.recipientEmail || DEFAULT_RECIPIENT_EMAIL;
      const adminUrl = `${getAppOrigin(c, env, defaultPort)}/admin/email-settings`;
      const result = await sendEmailMessage(
        cfg,
        {
          to: targetEmail,
          subject: TEST_EMAIL_SUBJECT,
          html: buildTestEmailHtml(cfg, adminUrl),
          text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
          adminUrl,
          edgeFunctionName: 'send-test-email',
        },
        env,
        smtpAdapter
      );
      const sentAt = new Date().toISOString();
      await recordEmailNotification(admin, {
        orderId: '',
        orderNumber: 'TEST-EMAIL',
        notificationType: 'test_email',
        recipientEmail: targetEmail,
        subject: TEST_EMAIL_SUBJECT,
        provider: result.via || cfg.provider,
        status: 'accepted',
        providerMessageId: result.messageId || '',
        errorMessage: '',
        sentAt,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'connected',
        lastSentAt: sentAt,
        lastSentMessageId: result.messageId || '',
        lastSentSubject: TEST_EMAIL_SUBJECT,
        lastSentRecipient: targetEmail,
        lastDeliveryStatus: 'accepted',
        lastError: '',
      });
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      return c.json({
        ok: true,
        messageId: result.messageId || '',
        recipientEmail: targetEmail,
        deliveryNote:
          'تم قبول الرسالة للإرسال لدى Resend بنجاح. يتم تأكيد وصولها لصندوق البريد عبر Webhooks أو بمراجعة البريد الوارد.',
        settings: updated,
      });
    } catch (err) {
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const errMsg = err instanceof Error ? err.message : 'فشل إرسال الرسالة التجريبية';
      await recordEmailNotification(admin, {
        orderId: '',
        orderNumber: 'TEST-EMAIL',
        notificationType: 'test_email',
        recipientEmail: cfg.recipientEmail || DEFAULT_RECIPIENT_EMAIL,
        subject: TEST_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'failed',
        errorMessage: errMsg,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        lastError: errMsg,
        lastDeliveryStatus: 'failed',
      });
      return c.json(
        {
          ok: false,
          error: errMsg,
        },
        400
      );
    }
  });

  // Admin: Retry ALL Failed / Pending-Retry Emails
  app.post('/api/admin/email-retry-failed', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const { data: failedLogs, error } = await admin
        .from('email_notifications')
        .select('*')
        .in('status', ['failed', 'pending_retry'])
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        return c.json({ error: error.message }, 400);
      }

      const items = failedLogs || [];
      let succeeded = 0;
      let failed = 0;
      let skipped = 0;
      const appOrigin = getAppOrigin(c, env, defaultPort);

      for (const row of items) {
        const nextRetryCount = Number(row.retry_count || 0) + 1;
        if (row.order_id && row.notification_type === 'new_order') {
          const { data: ordRow } = await admin
            .from('package_orders')
            .select('*')
            .eq('id', row.order_id)
            .maybeSingle();

          if (!ordRow) {
            skipped++;
            continue;
          }
          const order = mapPackageOrderRow(ordRow);
          const outcome = await dispatchOrderEmail(admin, order, appOrigin, env, {
            existingLogId: row.id,
            retryCount: nextRetryCount,
          });
          if (outcome.skippedDuplicate) {
            await admin
              .from('email_notifications')
              .update({
                status: 'accepted',
                error_message: 'تم تخطي التكرار لوجود إرسال مقبول مسبقاً للطلب',
              })
              .eq('id', row.id);
            skipped++;
          } else if (outcome.emailStatus === 'sent') {
            succeeded++;
          } else {
            failed++;
          }
        } else if (row.notification_type === 'test_email') {
          const { data: claimedTest, error: claimTestErr } = await admin
            .from('email_notifications')
            .update({ status: 'sending', retry_count: nextRetryCount, error_message: '' })
            .eq('id', row.id)
            .in('status', ['failed', 'pending_retry'])
            .select('id')
            .maybeSingle();
          if (claimTestErr || !claimedTest) {
            skipped++;
            continue;
          }
          try {
            const cfg = await resolveEmailConfig(admin, env);
            const targetEmail = String(row.recipient_email || cfg.recipientEmail);
            const adminUrl = `${appOrigin}/admin/email-settings`;
            const resSend = await sendEmailMessage(
              cfg,
              {
                to: targetEmail,
                subject: TEST_EMAIL_SUBJECT,
                html: buildTestEmailHtml(cfg, adminUrl),
                text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
                adminUrl,
                edgeFunctionName: 'retry-failed-email',
              },
              env,
              smtpAdapter
            );
            await recordEmailNotification(admin, {
              id: row.id,
              orderId: '',
              orderNumber: String(row.order_number || 'TEST-EMAIL'),
              notificationType: 'test_email',
              recipientEmail: targetEmail,
              subject: TEST_EMAIL_SUBJECT,
              provider: resSend.via || cfg.provider,
              status: 'accepted',
              providerMessageId: resSend.messageId || '',
              retryCount: nextRetryCount,
              errorMessage: '',
              sentAt: new Date().toISOString(),
            });
            succeeded++;
          } catch (retryErr) {
            await admin
              .from('email_notifications')
              .update({
                status: 'failed',
                retry_count: nextRetryCount,
                error_message:
                  retryErr instanceof Error ? retryErr.message.slice(0, 500) : 'فشلت إعادة المحاولة',
              })
              .eq('id', row.id);
            failed++;
          }
        } else {
          skipped++;
        }
      }

      return c.json({
        ok: true,
        total: items.length,
        succeeded,
        failed,
        skipped,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'تعذر إعادة المحاولة' }, 500);
    }
  });

  // Admin: Retry single log entry
  app.post('/api/admin/email-logs/:logId/retry', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const logId = String(c.req.param('logId') || '').trim();
      const { data: row } = await admin
        .from('email_notifications')
        .select('*')
        .eq('id', logId)
        .maybeSingle();

      if (!row) {
        return c.json({ error: 'سجل الرسالة غير موجود.' }, 404);
      }

      const appOrigin = getAppOrigin(c, env, defaultPort);
      const nextRetryCount = Number(row.retry_count || 0) + 1;
      if (row.order_id && row.notification_type === 'new_order') {
        const { data: ordRow } = await admin
          .from('package_orders')
          .select('*')
          .eq('id', row.order_id)
          .maybeSingle();
        if (!ordRow) {
          return c.json({ error: 'الطلب المرتبط غير موجود.' }, 404);
        }
        const outcome = await dispatchOrderEmail(
          admin,
          mapPackageOrderRow(ordRow),
          appOrigin,
          env,
          { existingLogId: logId, retryCount: nextRetryCount }
        );
        return c.json({ ok: outcome.emailStatus === 'sent', ...outcome });
      }

      const { data: claimedNonOrder, error: claimNonOrderErr } = await admin
        .from('email_notifications')
        .update({ status: 'sending', retry_count: nextRetryCount, error_message: '' })
        .eq('id', logId)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (claimNonOrderErr || !claimedNonOrder) {
        return c.json({ ok: true, skippedDuplicate: true });
      }

      const cfg = await resolveEmailConfig(admin, env);
      const targetEmail = String(row.recipient_email || cfg.recipientEmail);
      const adminUrl = `${appOrigin}/admin/email-settings`;
      const result = await sendEmailMessage(
        cfg,
        {
          to: targetEmail,
          subject: String(row.subject || TEST_EMAIL_SUBJECT),
          html: buildTestEmailHtml(cfg, adminUrl),
          text: `${row.subject || TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
          adminUrl,
          edgeFunctionName: 'retry-failed-email',
        },
        env,
        smtpAdapter
      );
      const sentAt = new Date().toISOString();
      await recordEmailNotification(admin, {
        id: logId,
        orderId: String(row.order_id || ''),
        orderNumber: String(row.order_number || ''),
        notificationType: String(row.notification_type || 'test_email'),
        recipientEmail: targetEmail,
        subject: String(row.subject || TEST_EMAIL_SUBJECT),
        provider: result.via || cfg.provider,
        status: 'accepted',
        providerMessageId: result.messageId || '',
        retryCount: nextRetryCount,
        errorMessage: '',
        sentAt,
      });
      return c.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : 'فشلت إعادة الإرسال' }, 400);
    }
  });

  // Resend Webhooks Receiver (Verifies Svix Signature — REJECTS unverified requests)
  app.post('/api/webhooks/resend', async (c) => {
    try {
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const secret = cfg.resendWebhookSecret || env.RESEND_WEBHOOK_SECRET || '';
      if (!secret) {
        return c.json({ error: 'Webhook secret not configured.' }, 401);
      }

      const rawBody = await c.req.text();
      const svixId = String(c.req.header('svix-id') || '');
      const svixTimestamp = String(c.req.header('svix-timestamp') || '');
      const svixSignature = String(c.req.header('svix-signature') || '');

      const isValid = await verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature,
        secret,
      });

      if (!isValid) {
        return c.json({ error: 'Invalid webhook signature.' }, 401);
      }

      const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const eventType = String(parsed.type || '');
      const eventData = (parsed.data || {}) as Record<string, unknown>;
      const emailId = String(eventData?.email_id || '').trim();

      if (admin && emailId && eventType) {
        const updateInfo = mapWebhookEventToLogUpdate(eventType, eventData);
        const logPatch: Record<string, unknown> = { webhook_event: eventType };
        if (updateInfo.status) logPatch.status = updateInfo.status;
        if (updateInfo.errorMessage !== undefined) logPatch.error_message = updateInfo.errorMessage;
        if (updateInfo.deliveredAt) logPatch.delivered_at = updateInfo.deliveredAt;

        await admin
          .from('email_notifications')
          .update(logPatch)
          .eq('provider_message_id', emailId);

        if (updateInfo.status === 'delivered') {
          await updateEmailSettingsRuntimeStatus(admin, {
            lastDeliveryStatus: 'delivered',
            lastError: '',
          });
        } else if (updateInfo.status === 'failed' && updateInfo.errorMessage) {
          await updateEmailSettingsRuntimeStatus(admin, {
            lastDeliveryStatus: 'failed',
            lastError: updateInfo.errorMessage,
          });
        }
      }

      return c.json({ received: true });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : 'Webhook processing failed' },
        400
      );
    }
  });

  app.all('/api/*', (c) => c.json({ error: 'المسار غير موجود.' }, 404));

  return app;
}

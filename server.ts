import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import path from 'path';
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
} from './server/emailService';
import type {
  DepositStatus,
  OrderPaymentStatus,
  PackageOrderRecord,
  PackageOrderServiceLine,
  PackageOrderStatus,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
} from './src/types/ertah';
import {
  applyAdminLedgerAction,
  calculateServerOrderFinancials,
  normalizeDepositConfig,
  type AdminLedgerAction,
  type PricedOrderLineInput,
} from './server/depositCalculator';

const PORT = Number(process.env.PORT) || 3000;
const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

function getSupabaseAdmin(): SupabaseClient | null {
  if (!supabaseUrl || !supabaseServiceRoleKey) return null;
  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getSupabaseUserClient(token: string): SupabaseClient | null {
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authenticateRequest(
  req: Request
): Promise<{ user: User; token: string } | null> {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;

  const client = getSupabaseAdmin() || getSupabaseUserClient(token);
  if (!client) return null;

  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return null;
  return { user: data.user, token };
}

async function verifyAdminCaller(user: User): Promise<boolean> {
  if (!user.email_confirmed_at) return false;
  const email = (user.email || '').toLowerCase();
  if (email === ROOT_ADMIN_EMAIL) {
    return true;
  }
  const admin = getSupabaseAdmin();
  if (!admin) return false;
  const { data } = await admin
    .from('admin_roles')
    .select('active')
    .eq('uid', user.id)
    .maybeSingle();
  return Boolean(data?.active);
}

function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function parseDataUrl(dataUrl: string): { mime: string; buffer: Buffer } {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('صيغة الملف غير مدعومة. يرجى رفع صورة PNG أو JPG أو WebP.');
  }
  const declaredMime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error('حجم الصورة يتجاوز الحد المسموح (5 ميجابايت).');
  }
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    throw new Error('محتوى الملف لا يطابق صورة صالحة بصيغة PNG أو JPG أو WebP.');
  }
  return { mime: detectedMime, buffer };
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function getClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '');
  const first = fwd.split(',')[0]?.trim();
  return first || req.ip || 'unknown';
}

async function startServer() {
  const app = express();
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      backend: 'supabase',
      supabaseConfigured: Boolean(supabaseUrl && supabaseAnonKey),
      serviceRoleConfigured: Boolean(supabaseUrl && supabaseServiceRoleKey),
    });
  });

  app.get('/api/public-config', (_req: Request, res: Response) => {
    res.json({
      configured: Boolean(supabaseUrl && supabaseAnonKey),
      supabaseUrl,
      supabaseAnonKey,
    });
  });

  // Server-backed receipt upload to private Supabase Storage bucket
  app.post('/api/upload-receipt', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth) {
        res.status(401).json({ error: 'يجب تسجيل الدخول لرفع إيصال التحويل.' });
        return;
      }

      const { bookingId, paymentId, bankName, accountHolder, transferRef, receiptDataUrl } =
        req.body || {};

      if (!bookingId || !paymentId || !receiptDataUrl) {
        res.status(400).json({ error: 'بيانات إيصال التحويل غير مكتملة.' });
        return;
      }

      const { mime, buffer } = parseDataUrl(String(receiptDataUrl));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${auth.user.id}/${bookingId}-${Date.now()}.${ext}`;

      const admin = getSupabaseAdmin();
      const userClient = getSupabaseUserClient(auth.token);
      const storageClient = admin || userClient;
      if (!storageClient) {
        res.status(503).json({ error: 'لم تكتمل إعدادات Supabase في الخادم بعد.' });
        return;
      }

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-receipts')
        .upload(storagePath, buffer, { contentType: mime, upsert: false });

      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message });
        return;
      }

      const rpcClient = userClient || admin;
      if (!rpcClient) {
        res.status(503).json({ error: 'تعذر الاتصال بقاعدة البيانات.' });
        return;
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
        res.status(400).json({ error: rpcErr.message });
        return;
      }

      res.json({ transferId, storagePath });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر رفع الإيصال' });
    }
  });

  // Admin-only public media upload (packages, services, hero)
  app.post('/api/upload-media', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة لرفع الصور.' });
        return;
      }

      const { folder, dataUrl } = req.body || {};
      const safeFolder = String(folder || 'catalog').replace(/[^a-z0-9_-]/gi, '');
      const { mime, buffer } = parseDataUrl(String(dataUrl || ''));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${safeFolder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

      const storageClient = getSupabaseAdmin() || getSupabaseUserClient(auth.token);
      if (!storageClient) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-media')
        .upload(storagePath, buffer, { contentType: mime, upsert: true });

      if (uploadErr) {
        res.status(400).json({ error: uploadErr.message });
        return;
      }

      const { data: urlData } = storageClient.storage
        .from('ertah-media')
        .getPublicUrl(storagePath);

      res.json({ publicUrl: urlData.publicUrl, path: storagePath });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'فشل رفع الصورة' });
    }
  });

  // Admin-only signed URL for private bank transfer receipts
  app.post('/api/admin/signed-receipt-url', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }

      const receiptPath = String(req.body?.path || '');
      if (!receiptPath) {
        res.status(400).json({ error: 'مسار الإيصال مفقود.' });
        return;
      }
      if (receiptPath.startsWith('data:') || receiptPath.startsWith('http')) {
        res.json({ url: receiptPath });
        return;
      }

      const client = getSupabaseAdmin() || getSupabaseUserClient(auth.token);
      if (!client) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const { data, error } = await client.storage
        .from('ertah-receipts')
        .createSignedUrl(receiptPath, 60 * 15);

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      res.json({ url: data.signedUrl });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إنشاء رابط المعاينة' });
    }
  });

  // Admin-only role assignment
  app.post('/api/admin/assign-role', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }

      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'مفتاح SUPABASE_SERVICE_ROLE_KEY غير مضاف في الخادم.' });
        return;
      }

      const { uid, email, role } = req.body || {};
      const cleanRole = role === 'staff' || role === 'super_admin' ? role : 'manager';
      let targetUid = String(uid || '').trim();
      const targetEmail = String(email || '').trim().toLowerCase();

      if (!targetUid && targetEmail) {
        const { data: usersList } = await admin.auth.admin.listUsers();
        const found = usersList?.users.find(
          (u) => (u.email || '').toLowerCase() === targetEmail
        );
        if (!found) {
          res.status(404).json({ error: 'لم يتم العثور على مستخدم مسجل بهذا البريد الإلكتروني.' });
          return;
        }
        targetUid = found.id;
      }

      if (!targetUid) {
        res.status(400).json({ error: 'يرجى تحديد UID المستخدم أو بريده الإلكتروني.' });
        return;
      }

      const { error } = await admin.from('admin_roles').upsert({
        uid: targetUid,
        email: targetEmail,
        name: String(req.body?.name || '').trim(),
        role: cleanRole,
        active: req.body?.active !== undefined ? Boolean(req.body.active) : true,
      });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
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

      res.json({ ok: true, uid: targetUid });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر منح الصلاحية' });
    }
  });

  // Helper: map package_orders & payments DB rows to camelCase records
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

  function getAppOrigin(req: Request): string {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'http';
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || `localhost:${PORT}`;
    return `${proto}://${host}`;
  }

  async function dispatchOrderEmail(
    admin: SupabaseClient,
    order: PackageOrderRecord,
    appOrigin: string,
    options?: { allowDuplicate?: boolean; existingLogId?: string; retryCount?: number }
  ): Promise<{
    emailStatus: 'sent' | 'failed' | 'disabled';
    emailError: string;
    messageId?: string;
    skippedDuplicate?: boolean;
  }> {
    const cfg = await resolveEmailConfig(admin);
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
    if (!options?.allowDuplicate && !options?.existingLogId) {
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
      options?.existingLogId || `eml-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (options?.existingLogId) {
      const { data: claimedRetry, error: claimErr } = await admin
        .from('email_notifications')
        .update({
          status: 'sending',
          retry_count: options?.retryCount || 0,
          error_message: '',
          provider: cfg.provider,
          recipient_email: cfg.recipientEmail,
        })
        .eq('id', options.existingLogId)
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
        retry_count: options?.retryCount || 0,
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
      const sendRes = await sendEmailMessage(cfg, {
        to: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        html: buildNewOrderEmailHtml(order, adminUrl),
        text: buildNewOrderEmailText(order, adminUrl),
        order,
        claimedLogId: logId,
        adminUrl,
        edgeFunctionName: 'send-new-order-email',
      });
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
        retryCount: options?.retryCount || 0,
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
        retryCount: options?.retryCount || 0,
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

  // Create new package/service order in Supabase & trigger email notification on server
  app.post('/api/orders', async (req: Request, res: Response) => {
    try {
      const body = req.body || {};
      if (String(body.companyWebsite || '').trim() !== '') {
        res.status(400).json({ error: 'تم رفض الطلب للاشتباه في إرسال آلي.' });
        return;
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
      const packageQuantity = Math.max(1, Math.min(20, Math.floor(Number(body.packageQuantity || 1))));
      const rawServices = Array.isArray(body.services) ? body.services.slice(0, 30) : [];
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' && body.receiptDataUrl.trim()
          ? body.receiptDataUrl.trim()
          : '';

      if (!customerName || customerName.length < 2) {
        res.status(400).json({ error: 'يرجى إدخال الاسم الكامل.' });
        return;
      }
      const phoneDigits = customerPhone.replace(/\D/g, '');
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        res.status(400).json({ error: 'يرجى إدخال رقم جوال صحيح للتواصل.' });
        return;
      }
      if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
        res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
        return;
      }
      if (city !== 'makkah' && city !== 'jeddah') {
        res.status(400).json({ error: 'الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.' });
        return;
      }
      if (paymentMethod !== 'cash' && paymentMethod !== 'bank_transfer') {
        res.status(400).json({ error: 'طريقة الدفع يجب أن تكون كاش أو تحويل بنكي فقط.' });
        return;
      }
      if (!packageId && rawServices.length === 0) {
        res.status(400).json({ error: 'يرجى اختيار باقة أو خدمة واحدة على الأقل.' });
        return;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (eventDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
          res.status(400).json({ error: 'صيغة تاريخ المناسبة غير صحيحة.' });
          return;
        }
        if (eventDate < todayIso) {
          res.status(400).json({ error: 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.' });
          return;
        }
      }

      // Validate optional receipt image BEFORE calling Supabase
      let parsedReceipt: { mime: string; buffer: Buffer } | null = null;
      if (paymentMethod === 'bank_transfer' && receiptDataUrl) {
        try {
          parsedReceipt = parseDataUrl(receiptDataUrl);
        } catch (err) {
          res.status(400).json({
            error: err instanceof Error ? err.message : 'صيغة إيصال التحويل غير صالحة.',
          });
          return;
        }
      }

      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({
          error:
            'قاعدة بيانات Supabase غير مهيأة على الخادم بعد (SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY).',
        });
        return;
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
        res.status(503).json({
          error: `تعذر قراءة بيانات الكتالوج أو إعدادات العربون من قاعدة البيانات: ${dbErrMsg}`,
        });
        return;
      }

      let chosenPkgName = '';
      let chosenPkgPrice: number | null = null;
      let chosenPkgFeatures: string[] = [];
      const pricedLines: PricedOrderLineInput[] = [];

      if (packageId) {
        const pkgRow = (dbPackages || []).find((p) => p.id === packageId);
        if (!pkgRow || pkgRow.is_visible === false) {
          res.status(400).json({ error: 'الباقة المختارة غير موجودة أو غير متاحة.' });
          return;
        }
        if (Array.isArray(pkgRow.cities) && pkgRow.cities.length > 0 && !pkgRow.cities.includes(city)) {
          res.status(400).json({ error: `الباقة "${pkgRow.name}" غير متوفرة في المدينة المختارة.` });
          return;
        }
        chosenPkgName = pkgRow.name;
        const rawP = pkgRow.price === null || pkgRow.price === undefined ? null : Number(pkgRow.price);
        chosenPkgPrice = rawP !== null && Number.isFinite(rawP) && rawP > 0 ? rawP : null;

        // Build canonical included services list (relational package_services + explicit features)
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
        const sId = String(item?.id || '').trim();
        if (!sId) continue;
        const svcRow = (dbServices || []).find((s) => s.id === sId);
        if (!svcRow) continue;
        if (Array.isArray(svcRow.cities) && svcRow.cities.length > 0 && !svcRow.cities.includes(city)) {
          res.status(400).json({ error: `الخدمة "${svcRow.name}" غير متوفرة في المدينة المختارة.` });
          return;
        }
        const maxQty = svcRow.allow_quantity ? Math.max(1, Number(svcRow.max_quantity || 20)) : 1;
        const qty = Math.max(1, Math.min(maxQty, Math.floor(Number(item?.quantity || 1))));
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
        res.status(400).json({ error: 'لم يتم العثور على باقات أو خدمات صالحة في الطلب.' });
        return;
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
        res.status(400).json({
          error: calcErr instanceof Error ? calcErr.message : 'تعذر حساب العربون من إعدادات المتجر.',
        });
        return;
      }

      if (financials.requiresSchedule && (!eventDate || !eventTime)) {
        res.status(400).json({ error: 'يرجى تحديد تاريخ ووقت المناسبة.' });
        return;
      }
      if (financials.requiresHall && !hallName) {
        res.status(400).json({ error: 'يرجى إدخال اسم القاعة أو الموقع.' });
        return;
      }
      if (financials.requiresGuestInfo) {
        if (!eventType) {
          res.status(400).json({ error: 'يرجى تحديد نوع المناسبة.' });
          return;
        }
        if (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 10000) {
          res.status(400).json({ error: 'يرجى إدخال عدد حضور تقريبي صحيح.' });
          return;
        }
      }

      // Sliding-window rate limit + duplicate submission check (fail-closed)
      const ipHash = sha256Hex(getClientIp(req));
      const { data: rlData, error: rlErr } = await admin.rpc('check_package_order_rate_limit', {
        p_ip_hash: ipHash,
        p_phone_digits: phoneDigits,
        p_package_id: packageId,
        p_event_date: eventDate || null,
      });
      if (rlErr || !rlData) {
        res.status(503).json({
          error: 'تعذر التحقق من حد الطلبات المسموح حالياً. يرجى المحاولة بعد قليل.',
        });
        return;
      }
      if (rlData.allowed === false) {
        res.status(429).json({
          error: rlData.reason || 'تم تجاوز الحد المسموح للإرسال حالياً، يرجى المحاولة لاحقاً.',
        });
        return;
      }

      // Optional caller authentication so order links to customer account if signed in
      const callerAuth = await authenticateRequest(req);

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
          .upload(storagePath, parsedReceipt.buffer, {
            contentType: parsedReceipt.mime,
            upsert: false,
          });
        if (uploadErr) {
          res.status(400).json({ error: `تعذر رفع صورة إيصال التحويل: ${uploadErr.message}` });
          return;
        }
        uploadedReceiptPath = storagePath;
      }

      const validGuestCount =
        Number.isFinite(guestCount) && guestCount > 0 ? Math.min(10000, Math.floor(guestCount)) : null;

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
        total_amount: financials.totalAmount > 0 ? financials.totalAmount : financials.hasUnpricedItems ? null : 0,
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
        res.status(400).json({ error: insertErr?.message || 'تعذر حفظ الطلب في قاعدة البيانات.' });
        return;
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
          res.status(500).json({ error: `تعذر حفظ سجل الدفع للطلب: ${payInsErr.message}` });
          return;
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
          receiptUploadToken = crypto.randomBytes(32).toString('hex');
          const tokenHash = sha256Hex(receiptUploadToken);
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
            res.status(500).json({
              error: `تعذر إصدار رمز رفع الإيصال للطلب: ${tokInsErr.message}`,
            });
            return;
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
      const emailOutcome = await dispatchOrderEmail(admin, orderRecord, getAppOrigin(req));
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

      res.status(201).json({
        order: orderRecord,
        bankDetails,
        receiptUploadToken,
        emailStatus: emailOutcome.emailStatus,
        emailError: emailOutcome.emailError,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء إنشاء الطلب.',
      });
    }
  });

  // Upload bank transfer receipt for an existing package_order (guest via one-time token OR authenticated owner/admin)
  // NEVER confirms payment or order automatically — puts deposit/payment in `pending_verification`
  app.post('/api/orders/upload-receipt', async (req: Request, res: Response) => {
    try {
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const body = req.body || {};
      const orderId = String(body.orderId || '').trim();
      const uploadToken = String(body.receiptUploadToken || '').trim();
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl.trim() : '';

      if (!orderId || !receiptDataUrl || bankName.length < 2 || accountHolder.length < 2) {
        res.status(400).json({
          error: 'يرجى إدخال اسم البنك واسم صاحب الحساب وإرفاق صورة إيصال التحويل.',
        });
        return;
      }

      const parsedReceipt = parseDataUrl(receiptDataUrl);
      const { data: orderRow, error: orderErr } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (orderErr || !orderRow) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      if (orderRow.payment_method !== 'bank_transfer') {
        res.status(400).json({ error: 'طريقة الدفع لهذا الطلب ليست تحويلاً بنكياً.' });
        return;
      }
      if (orderRow.status === 'cancelled' || orderRow.status === 'rejected') {
        res.status(400).json({ error: 'لا يمكن رفع إيصال لطلب ملغى أو مرفوض.' });
        return;
      }
      if (orderRow.payment_status === 'paid') {
        res.status(400).json({ error: 'تم سداد وإقفال المدفوعات لهذا الطلب مسبقاً.' });
        return;
      }

      const callerAuth = await authenticateRequest(req);
      const isAdminCaller = callerAuth ? await verifyAdminCaller(callerAuth.user) : false;
      const isOwner = Boolean(callerAuth && orderRow.user_id && orderRow.user_id === callerAuth.user.id);

      let claimedToken: { id: string; claimIso: string } | null = null;
      if (!isAdminCaller && !isOwner) {
        if (!uploadToken || uploadToken.length < 32) {
          res.status(403).json({ error: 'رمز رفع الإيصال مفقود أو غير صالح.' });
          return;
        }
        const tokenHash = sha256Hex(uploadToken);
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
          res.status(500).json({ error: 'تعذر التحقق من رمز رفع الإيصال.' });
          return;
        }
        if (!tokRow) {
          res.status(403).json({ error: 'رمز رفع الإيصال منتهي الصلاحية أو مستخدم مسبقاً.' });
          return;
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
        .upload(storagePath, parsedReceipt.buffer, {
          contentType: parsedReceipt.mime,
          upsert: false,
        });

      if (uploadErr) {
        await releaseClaimedToken();
        res.status(400).json({ error: `تعذر رفع صورة الإيصال: ${uploadErr.message}` });
        return;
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
        res.status(400).json({ error: updErr?.message || 'تعذر تحديث بيانات الإيصال للطلب.' });
        return;
      }

      // Sync with unified `public.payments` ledger (never marks paid)
      const targetKind: PaymentKind = depositNotYetConfirmed
        ? 'deposit'
        : Number(orderRow.paid_amount || 0) > 0
          ? 'remaining'
          : 'full';
      const dueAmount = depositNotYetConfirmed
        ? Number(orderRow.deposit_required || 0)
        : Math.max(
            0,
            Number(orderRow.remaining_amount ?? orderRow.total_amount ?? 0)
          );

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
        res.status(500).json({ error: `تعذر قراءة سجل الدفعات: ${openPayErr.message}` });
        return;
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
          res.status(500).json({ error: `تعذر تحديث سجل الدفعات: ${payUpdErr.message}` });
          return;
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
          res.status(500).json({ error: `تعذر حفظ سجل الدفع: ${payInsErr.message}` });
          return;
        }
      }

      res.json({
        ok: true,
        receiptPath: storagePath,
        order: mapPackageOrderRow(updatedOrder),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'تعذر رفع الإيصال' });
    }
  });

  // Customer's own package_orders
  app.get('/api/orders/my', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth) {
        res.status(401).json({ error: 'يجب تسجيل الدخول لعرض طلباتك.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: false });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.json({ orders: (data || []).map(mapPackageOrderRow) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل الطلبات' });
    }
  });

  // Admin: List all new/history package orders
  app.get('/api/admin/orders', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.json({ orders: (data || []).map(mapPackageOrderRow) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل الطلبات' });
    }
  });

  // Admin: Approve / Reject / Update status & adminNotes of an order
  app.patch('/api/admin/orders/:id', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const id = String(req.params.id || '').trim();
      const allowedStatuses: PackageOrderStatus[] = [
        'new_pending_review',
        'approved',
        'in_progress',
        'completed',
        'rejected',
        'cancelled',
      ];
      if (req.body?.paymentStatus !== undefined) {
        res.status(400).json({
          error:
            'لا يمكن تعديل حالة الدفع يدوياً؛ تُحدَّث تلقائياً عبر إجراءات العربون وسجل الدفعات.',
        });
        return;
      }
      const patch: Record<string, unknown> = {};
      if (req.body?.status && allowedStatuses.includes(req.body.status)) {
        patch.status = req.body.status;
      }
      if (req.body?.adminNotes !== undefined) {
        patch.admin_notes = String(req.body.adminNotes || '').slice(0, 1500);
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({ error: 'لا توجد تعديلات صالحة.' });
        return;
      }

      const { data, error } = await admin
        .from('package_orders')
        .update(patch)
        .eq('id', id)
        .select('*')
        .single();

      if (error || !data) {
        res.status(400).json({ error: error?.message || 'تعذر تحديث الطلب.' });
        return;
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

      res.json({ order: mapPackageOrderRow(data) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث الطلب' });
    }
  });

  // Customer (owner) or Admin: Read payment ledger for an order or booking
  app.get('/api/orders/:id/payments', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth) {
        res.status(401).json({ error: 'يجب تسجيل الدخول لعرض سجل الدفعات.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const id = String(req.params.id || '').trim();
      const targetType = req.query.targetType === 'booking' ? 'booking' : 'package_order';
      const isAdmin = await verifyAdminCaller(auth.user);

      if (!isAdmin) {
        const table = targetType === 'booking' ? 'bookings' : 'package_orders';
        const { data: parentRow } = await admin
          .from(table)
          .select('user_id')
          .eq('id', id)
          .maybeSingle();
        if (!parentRow || parentRow.user_id !== auth.user.id) {
          res.status(403).json({ error: 'غير مصرح بالوصول إلى سجل دفعات هذا الطلب.' });
          return;
        }
      }

      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const { data: payRows, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      res.json({ payments: (payRows || []).map(mapPaymentRow) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الدفعات' });
    }
  });

  // Admin: Read payment ledger for an order or booking
  app.get('/api/admin/orders/:id/payments', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const id = String(req.params.id || '').trim();
      const targetType = req.query.targetType === 'booking' ? 'booking' : 'package_order';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';

      const { data, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false });

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      res.json({ payments: (data || []).map(mapPaymentRow) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الدفعات' });
    }
  });

  // Admin: Confirm deposit, reject receipt, record remaining/additional payment, or refund deposit
  app.post('/api/admin/orders/:id/payments', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const id = String(req.params.id || '').trim();
      const body = req.body || {};
      const targetType = body.targetType === 'booking' ? 'booking' : 'package_order';
      const action = String(body.action || '').trim() as AdminLedgerAction;
      const allowedActions: AdminLedgerAction[] = [
        'confirm_deposit',
        'reject_receipt',
        'record_payment',
        'refund_deposit',
      ];
      if (!allowedActions.includes(action)) {
        res.status(400).json({ error: 'الإجراء المالي المطلوب غير مدعوم.' });
        return;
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
        // Fallback if RPC function is not yet deployed on a dev instance, using shared TypeScript ledger logic
        if (rpcErr.message.includes('admin_process_ertah_payment') && rpcErr.message.includes('does not exist')) {
          const table = targetType === 'booking' ? 'bookings' : 'package_orders';
          const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
          const [{ data: parentRow }, { data: payRows }] = await Promise.all([
            admin.from(table).select('*').eq('id', id).maybeSingle(),
            admin.from('payments').select('*').eq(col, id).order('created_at', { ascending: true }),
          ]);
          if (!parentRow) {
            res.status(404).json({ error: 'السجل غير موجود.' });
            return;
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
          res.status(400).json({ error: rpcErr.message });
          return;
        }
      }

      const table = targetType === 'booking' ? 'bookings' : 'package_orders';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const [{ data: updatedParent }, { data: updatedPayments }] = await Promise.all([
        admin.from(table).select('*').eq('id', id).maybeSingle(),
        admin.from('payments').select('*').eq(col, id).order('created_at', { ascending: false }),
      ]);

      // Notify authenticated customer about deposit / payment update
      if (updatedParent?.user_id) {
        const refLabel = updatedParent.order_number || updatedParent.reference_number || id;
        const notifCopy: Record<AdminLedgerAction, { title: string; message: string }> = {
          confirm_deposit: {
            title: `تم تأكيد العربون (${refLabel})`,
            message: `تم تأكيد استلام العربون بقيمة ${updatedParent.deposit_required} ر.س، والمتبقي ${updatedParent.remaining_amount} ر.س.`,
          },
          reject_receipt: {
            title: `تم رفض إيصال التحويل (${refLabel})`,
            message: notes ? `السبب: ${notes}` : 'تعذر قبول الإيصال المرفق، يمكنك إعادة رفعه أو التواصل معنا.',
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

      res.json({
        ok: true,
        result: rpcRes || null,
        order: targetType === 'package_order' && updatedParent ? mapPackageOrderRow(updatedParent) : undefined,
        booking: targetType === 'booking' ? updatedParent : undefined,
        payments: (updatedPayments || []).map(mapPaymentRow),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'تعذر تنفيذ العملية المالية.',
      });
    }
  });

  // Admin: Retry sending new-order email without duplicating order
  app.post('/api/admin/orders/:id/resend-email', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const id = String(req.params.id || '').trim();
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error || !data) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }

      const order = mapPackageOrderRow(data);
      const outcome = await dispatchOrderEmail(admin, order, getAppOrigin(req));
      res.json({
        ok: outcome.emailStatus === 'sent',
        emailStatus: outcome.emailStatus,
        emailError: outcome.emailError,
        messageId: outcome.messageId || '',
        skippedDuplicate: Boolean(outcome.skippedDuplicate),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إعادة الإرسال' });
    }
  });

  // Event-driven booking notifications (newBooking, newBankTransfer, bookingConfirmed, bookingCancelled)
  app.post('/api/notifications/event', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth) {
        res.status(401).json({ error: 'يجب تسجيل الدخول.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.json({ ok: false, skipped: true });
        return;
      }
      const eventType = String(req.body?.eventType || '').trim();
      const bookingId = String(req.body?.bookingId || '').trim();
      if (!bookingId) {
        res.status(400).json({ error: 'معرف الحجز مفقود.' });
        return;
      }

      const isAdminCaller = await verifyAdminCaller(auth.user);
      const { data: booking } = await admin
        .from('bookings')
        .select('*')
        .eq('id', bookingId)
        .maybeSingle();

      if (!booking) {
        res.status(404).json({ error: 'الحجز غير موجود.' });
        return;
      }
      if (!isAdminCaller && booking.user_id !== auth.user.id) {
        res.status(403).json({ error: 'غير مصرح.' });
        return;
      }

      const cfg = await resolveEmailConfig(admin);
      if (!cfg.notificationsEnabled) {
        res.json({ ok: false, disabled: true });
        return;
      }

      const prefMap: Record<string, boolean> = {
        new_booking: cfg.notificationPreferences.newBooking,
        new_bank_transfer: cfg.notificationPreferences.newBankTransfer,
        booking_confirmed: cfg.notificationPreferences.bookingConfirmed,
        booking_cancelled: cfg.notificationPreferences.bookingCancelled,
      };
      if (prefMap[eventType] === false) {
        res.json({ ok: false, disabled: true });
        return;
      }

      const titleMap: Record<string, string> = {
        new_booking: `حجز جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        new_bank_transfer: `إيصال تحويل بنكي جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_confirmed: `تأكيد الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_cancelled: `إلغاء الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
      };
      const subject = titleMap[eventType];
      if (!subject) {
        res.status(400).json({ error: 'نوع الإشعار غير مدعوم.' });
        return;
      }

      const adminUrl = `${getAppOrigin(req)}/admin/bookings`;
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

      const result = await sendEmailMessage(cfg, {
        to: cfg.recipientEmail,
        subject,
        html,
        text: `${subject}\nالمرجع: ${booking.reference_number}\nالعميل: ${booking.customer_name}\nالجوال: ${booking.customer_phone}\nالقاعة: ${booking.hall_name}`,
        adminUrl,
      });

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

      res.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'تعذر الإرسال' });
    }
  });

  // Admin: Read Email Settings (NEVER returns secret keys or passwords)
  app.get('/api/admin/email-settings', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
      res.json({ settings: toPublicEmailSettingsView(cfg) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر قراءة إعدادات البريد' });
    }
  });

  // Admin: Save Email Settings safely on server
  app.put('/api/admin/email-settings', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const b = req.body || {};
      const provider = b.provider === 'smtp' ? 'smtp' : 'resend';
      const recipientEmail = String(b.recipientEmail || DEFAULT_RECIPIENT_EMAIL).trim();
      if (!recipientEmail || !recipientEmail.includes('@')) {
        res.status(400).json({ error: 'يرجى إدخال بريد إلكتروني مستلم صحيح.' });
        return;
      }

      const senderEmail = String(b.senderEmail || '').trim();
      const fromName = String(b.fromName || DEFAULT_FROM_NAME).trim() || DEFAULT_FROM_NAME;
      const replyTo = String(b.replyTo || '').trim();
      if (replyTo && !replyTo.includes('@')) {
        res.status(400).json({ error: 'بريد الرد (Reply-To) غير صالح.' });
        return;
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
          res.status(400).json({
            error: `لا يمكن استخدام (${senderDom}) كنطاق إرسال في Resend؛ يجب توثيق نطاق خاص أو استخدام عنوان اختبار Resend (onboarding@resend.dev).`,
          });
          return;
        }
      }

      // Secrets NEVER live in DB columns; read readiness strictly from environment variables
      const currentCfg = await resolveEmailConfig(admin);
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

      // Clean undefined keys before upsert
      const cleanPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(payload).filter(([, v]) => v !== undefined)
      );

      const { error } = await admin.from('email_settings').upsert(cleanPayload, { onConflict: 'id' });
      if (error) {
        res.status(400).json({ error: error.message });
        return;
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

      const resolved = await resolveEmailConfig(admin);
      res.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر حفظ إعدادات البريد' });
    }
  });

  // Admin: Enable / Disable Order Email Notifications explicitly
  app.patch('/api/admin/email-settings/toggle', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }
      const enabled = Boolean(req.body?.notificationsEnabled);
      const { error } = await admin
        .from('email_settings')
        .upsert({ id: 'main', notifications_enabled: enabled }, { onConflict: 'id' });
      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      const resolved = await resolveEmailConfig(admin);
      res.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة الإشعارات' });
    }
  });

  // Admin: Test Email Provider Connection (REAL check against Resend API)
  app.post('/api/admin/email-test', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
      const result = await testEmailConnection(cfg, admin);
      const updated = admin ? toPublicEmailSettingsView(await resolveEmailConfig(admin)) : undefined;
      if (!result.ok) {
        res.status(400).json({ ...result, settings: updated });
        return;
      }
      res.json({ ...result, settings: updated });
    } catch (err) {
      res.status(400).json({
        ok: false,
        details: err instanceof Error ? err.message : 'فشل اختبار اتصال البريد',
      });
    }
  });

  // Admin: Verify Sending Domain & Fetch Live DNS Records from Resend
  app.post('/api/admin/email-verify-domain', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
      const explicitDomain =
        typeof req.body?.domain === 'string' ? req.body.domain.trim() : undefined;
      const result = await verifySendingDomainWithResend(cfg, admin, explicitDomain);
      const updated = admin ? toPublicEmailSettingsView(await resolveEmailConfig(admin)) : undefined;
      res.status(result.ok ? 200 : 400).json({ ...result, settings: updated });
    } catch (err) {
      res.status(500).json({
        ok: false,
        details: err instanceof Error ? err.message : 'تعذر التحقق من نطاق الإرسال',
      });
    }
  });

  // Admin: Read Email Notification Logs
  app.get('/api/admin/email-logs', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }
      const { data, error } = await admin
        .from('email_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) {
        res.status(400).json({ error: error.message });
        return;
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
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحميل سجل الإشعارات' });
    }
  });

  // Admin: Send Test Notification Email (exact subject & content required by spec)
  app.post('/api/admin/email-send-test', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
      const targetEmail = cfg.recipientEmail || DEFAULT_RECIPIENT_EMAIL;
      const adminUrl = `${getAppOrigin(req)}/admin/email-settings`;
      const result = await sendEmailMessage(cfg, {
        to: targetEmail,
        subject: TEST_EMAIL_SUBJECT,
        html: buildTestEmailHtml(cfg, adminUrl),
        text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
        adminUrl,
        edgeFunctionName: 'send-test-email',
      });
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
      const updated = admin ? toPublicEmailSettingsView(await resolveEmailConfig(admin)) : undefined;
      res.json({
        ok: true,
        messageId: result.messageId || '',
        recipientEmail: targetEmail,
        deliveryNote:
          'تم قبول الرسالة للإرسال لدى Resend بنجاح. يتم تأكيد وصولها لصندوق البريد عبر Webhooks أو بمراجعة البريد الوارد.',
        settings: updated,
      });
    } catch (err) {
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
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
      res.status(400).json({
        ok: false,
        error: errMsg,
      });
    }
  });

  // Admin: Retry ALL Failed / Pending-Retry Emails (without duplicating accepted orders)
  app.post('/api/admin/email-retry-failed', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }

      const { data: failedLogs, error } = await admin
        .from('email_notifications')
        .select('*')
        .in('status', ['failed', 'pending_retry'])
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }

      const items = failedLogs || [];
      let succeeded = 0;
      let failed = 0;
      let skipped = 0;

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
          const outcome = await dispatchOrderEmail(admin, order, getAppOrigin(req), {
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
            const cfg = await resolveEmailConfig(admin);
            const targetEmail = String(row.recipient_email || cfg.recipientEmail);
            const adminUrl = `${getAppOrigin(req)}/admin/email-settings`;
            const resSend = await sendEmailMessage(cfg, {
              to: targetEmail,
              subject: TEST_EMAIL_SUBJECT,
              html: buildTestEmailHtml(cfg, adminUrl),
              text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
              adminUrl,
              edgeFunctionName: 'retry-failed-email',
            });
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

      res.json({
        ok: true,
        total: items.length,
        succeeded,
        failed,
        skipped,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إعادة المحاولة' });
    }
  });

  // Admin: Retry single log entry
  app.post('/api/admin/email-logs/:logId/retry', async (req: Request, res: Response) => {
    try {
      const auth = await authenticateRequest(req);
      if (!auth || !(await verifyAdminCaller(auth.user))) {
        res.status(403).json({ error: 'صلاحية الإدارة مطلوبة.' });
        return;
      }
      const admin = getSupabaseAdmin();
      if (!admin) {
        res.status(503).json({ error: 'إعدادات Supabase غير مكتملة.' });
        return;
      }
      const logId = String(req.params.logId || '').trim();
      const { data: row } = await admin
        .from('email_notifications')
        .select('*')
        .eq('id', logId)
        .maybeSingle();

      if (!row) {
        res.status(404).json({ error: 'سجل الرسالة غير موجود.' });
        return;
      }

      const nextRetryCount = Number(row.retry_count || 0) + 1;
      if (row.order_id && row.notification_type === 'new_order') {
        const { data: ordRow } = await admin
          .from('package_orders')
          .select('*')
          .eq('id', row.order_id)
          .maybeSingle();
        if (!ordRow) {
          res.status(404).json({ error: 'الطلب المرتبط غير موجود.' });
          return;
        }
        const outcome = await dispatchOrderEmail(
          admin,
          mapPackageOrderRow(ordRow),
          getAppOrigin(req),
          { existingLogId: logId, retryCount: nextRetryCount }
        );
        res.json({ ok: outcome.emailStatus === 'sent', ...outcome });
        return;
      }

      const { data: claimedNonOrder, error: claimNonOrderErr } = await admin
        .from('email_notifications')
        .update({ status: 'sending', retry_count: nextRetryCount, error_message: '' })
        .eq('id', logId)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (claimNonOrderErr || !claimedNonOrder) {
        res.json({ ok: true, skippedDuplicate: true });
        return;
      }

      const cfg = await resolveEmailConfig(admin);
      const targetEmail = String(row.recipient_email || cfg.recipientEmail);
      const adminUrl = `${getAppOrigin(req)}/admin/email-settings`;
      const result = await sendEmailMessage(cfg, {
        to: targetEmail,
        subject: String(row.subject || TEST_EMAIL_SUBJECT),
        html: buildTestEmailHtml(cfg, adminUrl),
        text: `${row.subject || TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
        adminUrl,
        edgeFunctionName: 'retry-failed-email',
      });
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
      res.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'فشلت إعادة الإرسال' });
    }
  });

  // Resend Webhooks Receiver (Verifies Svix Signature — REJECTS unverified requests)
  app.post('/api/webhooks/resend', async (req: Request, res: Response) => {
    try {
      const admin = getSupabaseAdmin();
      const cfg = await resolveEmailConfig(admin);
      const secret = cfg.resendWebhookSecret || process.env.RESEND_WEBHOOK_SECRET || '';
      if (!secret) {
        res.status(401).json({ error: 'Webhook secret not configured.' });
        return;
      }

      const rawBody =
        (req as Request & { rawBody?: string }).rawBody ?? JSON.stringify(req.body || {});
      const svixId = String(req.headers['svix-id'] || '');
      const svixTimestamp = String(req.headers['svix-timestamp'] || '');
      const svixSignature = String(req.headers['svix-signature'] || '');

      const isValid = verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature,
        secret,
      });

      if (!isValid) {
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }

      const eventType = String(req.body?.type || '');
      const eventData = (req.body?.data || {}) as Record<string, unknown>;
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

      res.json({ received: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Webhook processing failed' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ERTAH server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

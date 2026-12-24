// Supabase Edge Function: send-new-order-email
// Sends automated Resend notification to configured recipient (default: artah.store1@gmail.com)
// Secrets MUST be set via `supabase secrets set`: RESEND_API_KEY, RESEND_FROM_EMAIL, RESEND_FROM_NAME, ADMIN_NOTIFICATION_EMAIL

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';
const SUBJECT = 'طلب باقة جديد – متجر ارتاح ERTAH';

function escapeHtml(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFrom(email: string, name: string): string {
  const raw = email.trim();
  const match = raw.match(/<([^>]+)>/);
  const cleanEmail = (match ? match[1] : raw).trim().toLowerCase();
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(cleanEmail)) return '';
  const cleanName = name.replace(/[\r\n<>"]/g, '').trim().slice(0, 80) || 'متجر ارتاح ERTAH';
  return `${cleanName} <${cleanEmail}>`;
}

interface NormalizedOrderPayload {
  id: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  city: string;
  eventType: string;
  eventDate: string;
  eventTime: string;
  hallName: string;
  guestCount: number | null;
  packageName: string;
  packagePrice: number | null;
  packageQuantity: number;
  packageFeatures: string[];
  servicesItems: Array<{ name: string; quantity: number; lineTotal: number | null }>;
  totalAmount: number | null;
  depositRequired: number;
  paidAmount: number;
  remainingAmount: number;
  hasUnpricedItems: boolean;
  orderKind: string;
  paymentMethod: string;
  paymentStatus: string;
  receiptPath: string;
  notes: string;
}

function normalizeOrderFromDbOrBody(src: Record<string, unknown>): NormalizedOrderPayload {
  const servicesRaw = (src.services_items ?? src.servicesItems ?? []) as Array<Record<string, unknown>>;
  const pkgPriceRaw = src.package_price ?? src.packagePrice;
  const totalRaw = src.total_amount ?? src.totalAmount;
  const totalNum = totalRaw === null || totalRaw === undefined ? null : Number(totalRaw);
  const depositRequired = Number(src.deposit_required ?? src.depositRequired ?? 0);
  const paidAmount = Number(src.paid_amount ?? src.paidAmount ?? 0);
  const remainingRaw = src.remaining_amount ?? src.remainingAmount;
  const remainingAmount =
    remainingRaw !== undefined && remainingRaw !== null
      ? Number(remainingRaw)
      : totalNum !== null
        ? Math.max(0, totalNum - paidAmount)
        : 0;
  return {
    id: String(src.id || ''),
    orderNumber: String(src.order_number ?? src.orderNumber ?? ''),
    customerName: String(src.customer_name ?? src.customerName ?? ''),
    customerPhone: String(src.customer_phone ?? src.customerPhone ?? ''),
    city: String(src.city || 'makkah'),
    eventType: String(src.event_type ?? src.eventType ?? ''),
    eventDate: String(src.event_date ?? src.eventDate ?? ''),
    eventTime: String(src.event_time ?? src.eventTime ?? ''),
    hallName: String(src.hall_name ?? src.hallName ?? ''),
    guestCount:
      src.guest_count === null || src.guest_count === undefined
        ? null
        : Number(src.guest_count ?? src.guestCount),
    packageName: String(src.package_name ?? src.packageName ?? ''),
    packagePrice: pkgPriceRaw === null || pkgPriceRaw === undefined ? null : Number(pkgPriceRaw),
    packageQuantity: Number(src.package_quantity ?? src.packageQuantity ?? 1),
    packageFeatures: Array.isArray(src.package_features ?? src.packageFeatures)
      ? ((src.package_features ?? src.packageFeatures) as unknown[]).map(String)
      : [],
    servicesItems: Array.isArray(servicesRaw)
      ? servicesRaw.map((s) => ({
          name: String(s.name || ''),
          quantity: Number(s.quantity || 1),
          lineTotal:
            s.lineTotal === null || s.lineTotal === undefined ? null : Number(s.lineTotal),
        }))
      : [],
    totalAmount: totalNum,
    depositRequired,
    paidAmount,
    remainingAmount,
    hasUnpricedItems: Boolean(src.has_unpriced_items ?? src.hasUnpricedItems),
    orderKind: String(src.order_kind ?? src.orderKind ?? 'priced_order'),
    paymentMethod: String(src.payment_method ?? src.paymentMethod ?? 'cash'),
    paymentStatus: String(src.payment_status ?? src.paymentStatus ?? 'cash_on_agreement'),
    receiptPath: String(src.receipt_path ?? src.receiptPath ?? ''),
    notes: String(src.notes || ''),
  };
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  const guard = guardEdgeRequest(req);
  if (guard) return guard;
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Missing Supabase server credentials.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Strict caller authentication: ONLY service_role OR verified Admin user
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const sb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (!token) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Unauthorized caller.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const callerIsServiceRole = token === serviceRoleKey;
    if (!callerIsServiceRole) {
      const { data: userData } = await sb.auth.getUser(token);
      const user = userData?.user;
      if (!user || !user.email_confirmed_at) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Unauthorized caller.' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const isRoot =
        (user.email || '').toLowerCase() === ROOT_ADMIN_EMAIL &&
        Boolean(user.email_confirmed_at);
      let isAdmin = isRoot;
      if (!isAdmin) {
        const { data: roleRow } = await sb
          .from('admin_roles')
          .select('active, role')
          .eq('uid', user.id)
          .maybeSingle();
        isAdmin = Boolean(
          roleRow?.active &&
            (roleRow.role === 'manager' || roleRow.role === 'super_admin') &&
            user.email_confirmed_at
        );
      }
      if (!isAdmin) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Admin or service role required.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // Secrets strictly from Edge Function Secrets (NEVER stored in DB)
    const resendApiKey = (Deno.env.get('RESEND_API_KEY') || '').trim();
    const { data: dbSettings } = await sb
      .from('email_settings')
      .select('*')
      .eq('id', 'main')
      .maybeSingle();

    const notificationsEnabled =
      typeof dbSettings?.notifications_enabled === 'boolean'
        ? dbSettings.notifications_enabled
        : true;
    const prefs = (dbSettings?.notification_preferences || {}) as Record<string, unknown>;
    const newOrderPref = typeof prefs.newOrder === 'boolean' ? prefs.newOrder : true;

    const rawFromEmail =
      (typeof dbSettings?.sender_email === 'string' && dbSettings.sender_email.trim()) ||
      Deno.env.get('RESEND_FROM_EMAIL') ||
      Deno.env.get('EMAIL_FROM') ||
      '';
    const rawFromName =
      (typeof dbSettings?.from_name === 'string' && dbSettings.from_name.trim()) ||
      Deno.env.get('RESEND_FROM_NAME') ||
      'متجر ارتاح ERTAH';
    const defaultRecipient =
      (typeof dbSettings?.recipient_email === 'string' && dbSettings.recipient_email.trim()) ||
      Deno.env.get('ADMIN_NOTIFICATION_EMAIL') ||
      ROOT_ADMIN_EMAIL;
    const replyTo =
      (typeof dbSettings?.reply_to === 'string' && dbSettings.reply_to.trim()) || '';

    const body = await req.json();
    let order: NormalizedOrderPayload | null = null;

    if (body?.orderId) {
      const { data: dbOrder } = await sb
        .from('package_orders')
        .select('*')
        .eq('id', String(body.orderId).trim())
        .maybeSingle();
      if (dbOrder) {
        order = normalizeOrderFromDbOrBody(dbOrder as Record<string, unknown>);
      }
    }

    if (!order || !order.orderNumber) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Order not found or missing orderNumber.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const recipientEmail = defaultRecipient.trim();

    if (!notificationsEnabled || !newOrderPref) {
      if (order.id) {
        await sb
          .from('package_orders')
          .update({ email_status: 'disabled', email_error: '' })
          .eq('id', order.id);
        await sb.from('email_notifications').insert({
          id: `eml-${crypto.randomUUID()}`,
          order_id: order.id,
          order_number: order.orderNumber,
          notification_type: 'new_order',
          recipient_email: recipientEmail,
          subject: SUBJECT,
          provider: 'resend-edge',
          status: 'disabled',
        });
      }
      return new Response(
        JSON.stringify({ ok: true, emailStatus: 'disabled', emailError: '' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const claimedLogId =
      callerIsServiceRole && typeof body?.claimedLogId === 'string' && body.claimedLogId.trim()
        ? body.claimedLogId.trim()
        : '';
    const retryLogId =
      typeof body?.retryLogId === 'string' && body.retryLogId.trim() ? body.retryLogId.trim() : '';

    // Idempotency guard against duplicate order notifications (unless using pre-claimed slot)
    let logId = claimedLogId || retryLogId || `eml-${crypto.randomUUID()}`;

    if (claimedLogId && order.id) {
      const { data: claimedRow, error: claimedErr } = await sb
        .from('email_notifications')
        .select('id, status')
        .eq('id', claimedLogId)
        .eq('order_id', order.id)
        .eq('notification_type', 'new_order')
        .maybeSingle();
      if (claimedErr || !claimedRow || claimedRow.status !== 'sending') {
        return new Response(
          JSON.stringify({
            ok: true,
            skippedDuplicate: true,
            emailStatus: 'sent',
            messageId: '',
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    } else if (retryLogId && order.id) {
      const { data: claimedRetry, error: claimRetryErr } = await sb
        .from('email_notifications')
        .update({ status: 'sending', error_message: '' })
        .eq('id', retryLogId)
        .eq('order_id', order.id)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();
      if (claimRetryErr?.code === '23505' || (!claimRetryErr && !claimedRetry)) {
        return new Response(
          JSON.stringify({
            ok: true,
            skippedDuplicate: true,
            emailStatus: 'sent',
            messageId: '',
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      if (claimRetryErr) {
        return new Response(
          JSON.stringify({ ok: false, emailStatus: 'failed', error: safePublicError(claimRetryErr, 'تعذر إتمام الطلب.') }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      logId = claimedRetry!.id;
    } else {
      if (order.id) {
        const { data: existingLog } = await sb
          .from('email_notifications')
          .select('id, provider_message_id')
          .eq('order_id', order.id)
          .eq('notification_type', 'new_order')
          .in('status', ['sending', 'accepted', 'delivered', 'sent'])
          .limit(1)
          .maybeSingle();

        if (existingLog) {
          return new Response(
            JSON.stringify({
              ok: true,
              skippedDuplicate: true,
              emailStatus: 'sent',
              messageId: existingLog.provider_message_id || '',
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
      }

      const senderCheck = formatFrom(rawFromEmail, rawFromName);
      if (!resendApiKey || !senderCheck) {
        const cfgErr = !resendApiKey
          ? 'RESEND_API_KEY secret is not configured in Supabase Edge Function Secrets.'
          : 'RESEND_FROM_EMAIL / sender_email is not configured.';
        if (order.id) {
          await sb
            .from('package_orders')
            .update({ email_status: 'failed', email_error: cfgErr })
            .eq('id', order.id);
        }
        return new Response(
          JSON.stringify({ ok: false, emailStatus: 'failed', error: cfgErr }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const { error: lockErr } = await sb.from('email_notifications').insert({
        id: logId,
        order_id: order.id,
        order_number: order.orderNumber,
        notification_type: 'new_order',
        recipient_email: recipientEmail,
        subject: SUBJECT,
        provider: 'resend-edge',
        status: 'sending',
        idempotency_key: order.id ? `new_order:${order.id}` : null,
      });
      if (lockErr) {
        if (lockErr.code === '23505') {
          return new Response(
            JSON.stringify({
              ok: true,
              skippedDuplicate: true,
              emailStatus: 'sent',
              messageId: '',
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({ ok: false, emailStatus: 'failed', error: safePublicError(lockErr, 'تعذر إتمام الطلب.') }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const senderEmail = formatFrom(rawFromEmail, rawFromName);
    if (!resendApiKey || !senderEmail) {
      const cfgErr = !resendApiKey
        ? 'RESEND_API_KEY secret is not configured in Supabase Edge Function Secrets.'
        : 'RESEND_FROM_EMAIL / sender_email is not configured.';
      await sb
        .from('email_notifications')
        .update({ status: 'failed', error_message: cfgErr })
        .eq('id', logId);
      if (order.id) {
        await sb
          .from('package_orders')
          .update({ email_status: 'failed', email_error: cfgErr })
          .eq('id', order.id);
      }
      return new Response(
        JSON.stringify({ ok: false, emailStatus: 'failed', error: cfgErr }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const cityLabel = order.city === 'makkah' ? 'مكة المكرمة' : 'جدة';
    const paymentLabel =
      order.paymentMethod === 'bank_transfer' ? 'التحويل البنكي' : 'الدفع النقدي (كاش)';
    const kindLabel =
      order.orderKind === 'pricing_request' ? 'طلب تسعير ومراجعة' : 'طلب باقة/خدمات مسعرة';
    const appUrlRaw = (Deno.env.get('APP_URL') || '').trim();
    let adminOrderUrl = '#';
    try {
      const appUrl = new URL(appUrlRaw);
      if (appUrl.protocol === 'https:' || appUrl.hostname === 'localhost') {
        adminOrderUrl = `${appUrl.origin}/admin/orders?order=${encodeURIComponent(order.orderNumber)}`;
      }
    } catch {
      adminOrderUrl = '#';
    }

    const html = `
      <div dir="rtl" style="font-family:'Tajawal','IBM Plex Sans Arabic',Arial,sans-serif;background:#F7F2FC;padding:24px;color:#1E162B;">
        <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #E5D7F4;overflow:hidden;">
          <div style="background:linear-gradient(135deg,#5B3A8C,#6D4C9E);padding:20px 24px;color:#ffffff;">
            <div style="font-size:12px;color:#E8CF96;font-weight:bold;">متجر ارتاح | ERTAH</div>
            <h1 style="margin:6px 0 0;font-size:20px;">${escapeHtml(SUBJECT)}</h1>
          </div>
          <div style="padding:22px 24px;line-height:1.8;font-size:14px;">
            <p style="margin-top:0;background:#FAF6EC;border:1px solid #DFC07A;padding:10px 14px;border-radius:12px;">
              <strong>رقم الطلب:</strong> <span dir="ltr">${escapeHtml(order.orderNumber)}</span><br/>
              <strong>نوع الطلب:</strong> ${escapeHtml(kindLabel)}
            </p>
            <table style="width:100%;border-collapse:collapse;">
              <tr><td style="padding:6px 0;color:#6E6282;width:150px;">اسم العميل:</td><td><strong>${escapeHtml(order.customerName)}</strong></td></tr>
              <tr><td style="padding:6px 0;color:#6E6282;">رقم الجوال:</td><td dir="ltr"><strong>${escapeHtml(order.customerPhone)}</strong></td></tr>
              <tr><td style="padding:6px 0;color:#6E6282;">المدينة:</td><td><strong>${escapeHtml(cityLabel)}</strong></td></tr>
              ${order.hallName || order.eventType ? `<tr><td style="padding:6px 0;color:#6E6282;">القاعة والمناسبة:</td><td><strong>${escapeHtml(order.hallName || '—')} ${order.eventType ? `(${escapeHtml(order.eventType)})` : ''}</strong></td></tr>` : ''}
              ${order.eventDate ? `<tr><td style="padding:6px 0;color:#6E6282;">تاريخ المناسبة:</td><td><strong>${escapeHtml(order.eventDate)} ${order.eventTime ? `(${escapeHtml(order.eventTime)})` : ''}</strong></td></tr>` : ''}
              <tr><td style="padding:6px 0;color:#6E6282;">الباقة المطلوبة:</td><td><strong>${escapeHtml(order.packageName || 'خدمات منفردة')}</strong></td></tr>
              <tr><td style="padding:6px 0;color:#6E6282;">السعر الأساسي:</td><td><strong>${order.packagePrice ? escapeHtml(order.packagePrice) + ' ر.س' : 'تواصل معنا لمعرفة التفاصيل'}</strong></td></tr>
              <tr><td style="padding:6px 0;color:#6E6282;">طريقة الدفع:</td><td><strong>${escapeHtml(paymentLabel)}</strong></td></tr>
              ${
                order.depositRequired > 0
                  ? `<tr><td style="padding:6px 0;color:#6E6282;">العربون / المتبقي:</td><td><strong>العربون: ${escapeHtml(order.depositRequired)} ر.س · المتبقي: ${escapeHtml(order.remainingAmount)} ر.س</strong></td></tr>`
                  : ''
              }
              ${
                order.paymentMethod === 'bank_transfer'
                  ? `<tr><td style="padding:6px 0;color:#6E6282;">إيصال التحويل:</td><td><strong>${order.receiptPath ? 'تم إرفاق صورة الإيصال (للمراجعة في لوحة التحكم)' : 'لم يُرفق إيصال بعد'}</strong></td></tr>`
                  : ''
              }
            </table>
            ${
              order.packageFeatures.length > 0
                ? `<div style="margin-top:12px;"><strong>الخدمات المشمولة بالباقة:</strong><ul>${order.packageFeatures
                    .map((f) => `<li>${escapeHtml(f)}</li>`)
                    .join('')}</ul></div>`
                : ''
            }
            ${
              order.servicesItems.length > 0
                ? `<div style="margin-top:12px;"><strong>الخدمات الإضافية:</strong><ul>${order.servicesItems
                    .map(
                      (s) =>
                        `<li>${escapeHtml(s.name)} &times; ${escapeHtml(s.quantity)} — <strong>${
                          s.lineTotal !== null ? escapeHtml(s.lineTotal) + ' ر.س' : 'يُحدد من الإدارة'
                        }</strong></li>`
                    )
                    .join('')}</ul></div>`
                : ''
            }
            <p style="margin-top:14px;font-size:16px;"><strong>الإجمالي النهائي:</strong> ${
              order.totalAmount ? escapeHtml(order.totalAmount) + ' ر.س' : 'يُحدد بعد مراجعة الإدارة'
            }</p>
            <p><strong>ملاحظات العميل:</strong> ${escapeHtml(order.notes || 'لا توجد ملاحظات')}</p>
            <div style="margin-top:20px;text-align:center;">
              <a href="${/^https?:\/\//i.test(adminOrderUrl) ? escapeHtml(adminOrderUrl) : '#'}" style="display:inline-block;padding:12px 24px;border-radius:999px;background:#6D4C9E;color:#fff;text-decoration:none;font-weight:bold;">
                فتح الطلب في لوحة تحكم المدير
              </a>
            </div>
          </div>
        </div>
      </div>
    `;

    const resendPayload: Record<string, unknown> = {
      from: senderEmail,
      to: [recipientEmail],
      subject: SUBJECT,
      html,
    };
    if (/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(replyTo)) resendPayload.reply_to = replyTo;

    const resendResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendApiKey}`,
        'Idempotency-Key': logId,
      },
      body: JSON.stringify(resendPayload),
      signal: AbortSignal.timeout(20000),
    });

    const resendData = await resendResp.json().catch(() => ({}));
    if (!resendResp.ok) {
      const errMsg = 'تعذر إرسال البريد الإلكتروني.';
      await sb
        .from('email_notifications')
        .update({ status: 'failed', error_message: errMsg })
        .eq('id', logId);
      if (order.id) {
        await sb
          .from('package_orders')
          .update({ email_status: 'failed', email_error: errMsg })
          .eq('id', order.id);
      }
      await sb
        .from('email_settings')
        .update({ last_error: errMsg, last_delivery_status: 'failed' })
        .eq('id', 'main');

      return new Response(
        JSON.stringify({ ok: false, emailStatus: 'failed', error: errMsg }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const nowIso = new Date().toISOString();
    const messageId = String(resendData?.id || '');

    await sb
      .from('email_notifications')
      .update({
        status: 'accepted',
        provider_message_id: messageId,
        error_message: '',
        sent_at: nowIso,
      })
      .eq('id', logId);

    if (order.id) {
      await sb
        .from('package_orders')
        .update({ email_status: 'sent', email_error: '', email_sent_at: nowIso })
        .eq('id', order.id);
    }

    await sb
      .from('email_settings')
      .update({
        connection_status: 'connected',
        last_sent_at: nowIso,
        last_sent_message_id: messageId,
        last_sent_subject: SUBJECT,
        last_sent_recipient: recipientEmail,
        last_delivery_status: 'accepted',
        last_error: '',
      })
      .eq('id', 'main');

    return new Response(
      JSON.stringify({ ok: true, emailStatus: 'sent', messageId }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        emailStatus: 'failed',
        error: safePublicError(err, 'Unexpected error'),
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

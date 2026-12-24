// Supabase Edge Function: retry-failed-email
// Retries failed or pending_retry notifications in email_notifications without duplicating active sends
// Reads RESEND_API_KEY strictly from Edge Function Secrets

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

function formatFrom(email: string, name: string): string {
  const cleanEmail = email.trim();
  if (!cleanEmail) return '';
  if (cleanEmail.includes('<') && cleanEmail.includes('>')) return cleanEmail;
  const cleanName = name.replace(/[<>"]/g, '').trim() || 'متجر ارتاح ERTAH';
  return `${cleanName} <${cleanEmail}>`;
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

    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    const sb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (!token) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Unauthorized.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (token !== serviceRoleKey) {
      const { data: u } = await sb.auth.getUser(token);
      if (!u?.user || !u.user.email_confirmed_at) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Unauthorized.' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const emailLower = (u.user.email || '').toLowerCase();
      const { data: roleRow } = await sb
        .from('admin_roles')
        .select('active, role')
        .eq('uid', u.user.id)
        .maybeSingle();
      const isSuperAdmin =
        (emailLower === ROOT_ADMIN_EMAIL && Boolean(u.user.email_confirmed_at)) ||
        Boolean(roleRow?.active && roleRow.role === 'super_admin' && u.user.email_confirmed_at);
      if (!isSuperAdmin) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Admin permission required.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const body = await req.json().catch(() => ({}));
    const { data: dbSettings } = await sb
      .from('email_settings')
      .select('*')
      .eq('id', 'main')
      .maybeSingle();

    const resendApiKey = (Deno.env.get('RESEND_API_KEY') || '').trim();
    const rawFromEmail =
      (typeof dbSettings?.sender_email === 'string' && dbSettings.sender_email.trim()) ||
      Deno.env.get('RESEND_FROM_EMAIL') ||
      Deno.env.get('EMAIL_FROM') ||
      '';
    const rawFromName =
      (typeof dbSettings?.from_name === 'string' && dbSettings.from_name.trim()) ||
      Deno.env.get('RESEND_FROM_NAME') ||
      'متجر ارتاح ERTAH';

    if (!resendApiKey || !rawFromEmail) {
      return new Response(
        JSON.stringify({ ok: false, error: 'RESEND_API_KEY or RESEND_FROM_EMAIL missing.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (body?.to && body?.subject && body?.html) {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: String(body.senderEmail || formatFrom(rawFromEmail, rawFromName)),
          to: [String(body.to)],
          subject: String(body.subject),
          html: String(body.html),
          text: String(body.text || ''),
        }),
      });
      const resJson = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return new Response(
          JSON.stringify({ ok: false, error: 'تعذر إرسال البريد الإلكتروني.' }),
          { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ ok: true, messageId: resJson?.id || '' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { data: failedRows } = await sb
      .from('email_notifications')
      .select('*')
      .in('status', ['failed', 'pending_retry'])
      .order('created_at', { ascending: false })
      .limit(20);

    let succeeded = 0;
    let failed = 0;
    let skipped = 0;
    const fromHeader = formatFrom(rawFromEmail, rawFromName);

    for (const row of failedRows || []) {
      const nextRetry = Number(row.retry_count || 0) + 1;

      if (row.order_id && row.notification_type === 'new_order') {
        const { data: existing } = await sb
          .from('email_notifications')
          .select('id')
          .eq('order_id', row.order_id)
          .eq('notification_type', 'new_order')
          .in('status', ['sending', 'accepted', 'delivered', 'sent'])
          .limit(1)
          .maybeSingle();
        if (existing) {
          await sb
            .from('email_notifications')
            .update({
              status: 'accepted',
              error_message: 'تم تخطي التكرار لوجود إرسال نشط أو مقبول مسبقاً للطلب',
            })
            .eq('id', row.id);
          skipped++;
          continue;
        }

        const { data: claimed, error: claimErr } = await sb
          .from('email_notifications')
          .update({ status: 'sending', retry_count: nextRetry, error_message: '' })
          .eq('id', row.id)
          .in('status', ['failed', 'pending_retry'])
          .select('id')
          .maybeSingle();

        if (claimErr?.code === '23505') {
          await sb
            .from('email_notifications')
            .update({
              status: 'accepted',
              error_message: 'تم تخطي التكرار لوجود إرسال نشط أو مقبول مسبقاً للطلب',
            })
            .eq('id', row.id);
          skipped++;
          continue;
        }
        if (claimErr || !claimed) {
          skipped++;
          continue;
        }

        const fnResp = await fetch(
          `${supabaseUrl.replace(/\/$/, '')}/functions/v1/send-new-order-email`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${serviceRoleKey}`,
            },
            body: JSON.stringify({
              orderId: row.order_id,
              claimedLogId: row.id,
            }),
          }
        );
        const fnJson = await fnResp.json().catch(() => ({}));
        if (fnJson?.skippedDuplicate) {
          skipped++;
        } else if (fnResp.ok && fnJson?.emailStatus === 'sent') {
          succeeded++;
        } else {
          failed++;
        }
        continue;
      }

      const { data: claimedNonOrder, error: nonOrderClaimErr } = await sb
        .from('email_notifications')
        .update({ status: 'sending', retry_count: nextRetry, error_message: '' })
        .eq('id', row.id)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (nonOrderClaimErr || !claimedNonOrder) {
        skipped++;
        continue;
      }

      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: fromHeader,
          to: [row.recipient_email],
          subject: row.subject,
          html: `<div dir="rtl" style="font-family:Arial,sans-serif;padding:20px;"><h3>${row.subject}</h3><p>إعادة إرسال الإشعار المرتبط بالمرجع: ${row.order_number}</p></div>`,
        }),
      });
      const resData = await resp.json().catch(() => ({}));
      if (resp.ok) {
        await sb
          .from('email_notifications')
          .update({
            status: 'accepted',
            provider_message_id: String(resData?.id || ''),
            retry_count: nextRetry,
            error_message: '',
            sent_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        succeeded++;
      } else {
        await sb
          .from('email_notifications')
          .update({
            status: 'failed',
            retry_count: nextRetry,
            error_message: 'تعذر إرسال البريد الإلكتروني.',
          })
          .eq('id', row.id);
        failed++;
      }
    }

    return new Response(
      JSON.stringify({ ok: true, succeeded, failed, skipped }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: safePublicError(err, 'Unexpected error') }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

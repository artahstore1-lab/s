// Supabase Edge Function: send-test-email
// Sends a real Resend test email using RESEND_API_KEY strictly from Edge Function Secrets

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';
const TEST_SUBJECT = 'اختبار البريد الإلكتروني – متجر ارتاح';
const TEST_BODY = 'مرحباً، هذه رسالة اختبار للتأكد من نجاح ربط Resend مع متجر ارتاح.';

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
        JSON.stringify({ ok: false, error: 'Missing Supabase credentials.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const sb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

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

    const { data: dbSettings } = await sb
      .from('email_settings')
      .select('*')
      .eq('id', 'main')
      .maybeSingle();

    // Secret strictly from Edge Function Secrets (NEVER DB)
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
    const defaultRecipient =
      (typeof dbSettings?.recipient_email === 'string' && dbSettings.recipient_email.trim()) ||
      Deno.env.get('ADMIN_NOTIFICATION_EMAIL') ||
      ROOT_ADMIN_EMAIL;

    if (!resendApiKey) {
      return new Response(
        JSON.stringify({ ok: false, error: 'RESEND_API_KEY secret is not configured.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const recipientEmail = String(body?.recipientEmail || defaultRecipient).trim();
    const fromHeader = formatFrom(String(body?.senderEmail || rawFromEmail), rawFromName);
    if (!fromHeader) {
      return new Response(
        JSON.stringify({ ok: false, error: 'RESEND_FROM_EMAIL / sender_email is not configured.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const html =
      typeof body?.html === 'string' && body.html
        ? body.html
        : `<div dir="rtl" style="font-family:Arial,sans-serif;padding:20px;background:#F7F2FC;color:#1E162B;"><div style="max-width:560px;margin:auto;background:#fff;padding:20px;border-radius:14px;border:1px solid #E5D7F4;"><h2 style="color:#5B3A8C;">${TEST_SUBJECT}</h2><p>${TEST_BODY}</p></div></div>`;

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendApiKey}`,
      },
      body: JSON.stringify({
        from: fromHeader,
        to: [recipientEmail],
        subject: TEST_SUBJECT,
        html,
        text: `${TEST_SUBJECT}\n\n${TEST_BODY}`,
      }),
    });

    const data = await resp.json().catch(() => ({}));
    const nowIso = new Date().toISOString();

    if (!resp.ok) {
      const errMsg = 'تعذر إرسال البريد الإلكتروني.';
      await sb.from('email_notifications').insert({
        id: `eml-${Date.now()}`,
        order_id: '',
        order_number: 'TEST-EMAIL',
        notification_type: 'test_email',
        recipient_email: recipientEmail,
        subject: TEST_SUBJECT,
        provider: 'resend-edge',
        status: 'failed',
        error_message: errMsg,
      });
      await sb
        .from('email_settings')
        .update({ last_error: errMsg, last_delivery_status: 'failed', last_tested_at: nowIso })
        .eq('id', 'main');
      return new Response(
        JSON.stringify({ ok: false, error: errMsg }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const messageId = String(data?.id || '');
    await sb.from('email_notifications').insert({
      id: `eml-${Date.now()}`,
      order_id: '',
      order_number: 'TEST-EMAIL',
      notification_type: 'test_email',
      recipient_email: recipientEmail,
      subject: TEST_SUBJECT,
      provider: 'resend-edge',
      status: 'accepted',
      provider_message_id: messageId,
      sent_at: nowIso,
    });
    await sb
      .from('email_settings')
      .update({
        connection_status: 'connected',
        last_sent_at: nowIso,
        last_sent_message_id: messageId,
        last_sent_subject: TEST_SUBJECT,
        last_sent_recipient: recipientEmail,
        last_delivery_status: 'accepted',
        last_error: '',
        last_tested_at: nowIso,
      })
      .eq('id', 'main');

    return new Response(
      JSON.stringify({ ok: true, messageId, recipientEmail }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: safePublicError(err, 'Unexpected error') }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

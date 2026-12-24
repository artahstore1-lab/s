// Supabase Edge Function: send-order-email (Legacy Alias)
// Designates `send-new-order-email` as the single primary order email function and forwards authenticated requests to it
// to eliminate duplicate or unguarded Resend calls.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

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
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();

    if (!token || !supabaseUrl || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Unauthorized caller.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (token !== serviceRoleKey) {
      const sbAuth = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: u } = await sbAuth.auth.getUser(token);
      if (!u?.user || !u.user.email_confirmed_at) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Unauthorized caller.' }),
          { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const { data: roleRow } = await sbAuth
        .from('admin_roles')
        .select('active, role')
        .eq('uid', u.user.id)
        .maybeSingle();
      const isManagerOrAbove =
        ((u.user.email || '').toLowerCase() === ROOT_ADMIN_EMAIL &&
          Boolean(u.user.email_confirmed_at)) ||
        Boolean(
          roleRow?.active &&
            (roleRow.role === 'manager' || roleRow.role === 'super_admin') &&
            u.user.email_confirmed_at
        );
      if (!isManagerOrAbove) {
        return new Response(
          JSON.stringify({ ok: false, error: 'Admin or service role required.' }),
          { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    const body = await req.json().catch(() => ({}));
    const orderId = String(body?.orderId || body?.order?.id || '').trim();
    const orderNumber = String(body?.order?.orderNumber || body?.orderNumber || '').trim();
    if (!orderId && !orderNumber) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Missing orderId or order payload.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const forwardResp = await fetch(
      `${supabaseUrl.replace(/\/$/, '')}/functions/v1/send-new-order-email`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({
          orderId: orderId || undefined,
          order: body?.order || undefined,
          orderNumber: orderNumber || undefined,
          recipientEmail: body?.recipientEmail,
          senderEmail: body?.senderEmail,
          adminOrderUrl: body?.adminOrderUrl,
        }),
      }
    );

    const forwardJson = await forwardResp.json().catch(() => ({}));
    return new Response(JSON.stringify(forwardJson), {
      status: forwardResp.status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: safePublicError(err, 'Unexpected error') }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

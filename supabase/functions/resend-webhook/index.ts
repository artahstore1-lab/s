// Supabase Edge Function: resend-webhook
// Verifies Resend Svix webhook signatures strictly against RESEND_WEBHOOK_SECRET in Edge Function Secrets
// Updates email_notifications & email_settings runtime delivery status

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { guardEdgeRequest, safePublicError } from '../_shared/security.ts';

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeBase64(bytes: ArrayBuffer): string {
  const arr = new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

async function verifySvixSignature(params: {
  rawBody: string;
  svixId: string;
  svixTimestamp: string;
  svixSignature: string;
  secret: string;
}): Promise<boolean> {
  const { rawBody, svixId, svixTimestamp, svixSignature, secret } = params;
  if (!secret || !svixId || !svixTimestamp || !svixSignature) return false;

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 300) return false;

  const keyBytes = secret.startsWith('whsec_')
    ? decodeBase64(secret.slice(6))
    : new TextEncoder().encode(secret);

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signedContent = `${svixId}.${svixTimestamp}.${rawBody}`;
  const sigBuf = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(signedContent));
  const expectedB64 = encodeBase64(sigBuf);
  const expectedBytes = new TextEncoder().encode(expectedB64);

  const candidates = svixSignature.split(' ').map((part) => {
    const [, sig] = part.split(',');
    return (sig || '').trim();
  });

  for (const candidate of candidates) {
    if (!candidate) continue;
    const candBytes = new TextEncoder().encode(candidate);
    if (timingSafeEqualBytes(candBytes, expectedBytes)) {
      return true;
    }
  }
  return false;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  const guard = guardEdgeRequest(req, 262_144);
  if (guard) return guard;
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const webhookSecret = (Deno.env.get('RESEND_WEBHOOK_SECRET') || '').trim();
    if (!webhookSecret) {
      return new Response(
        JSON.stringify({ error: 'RESEND_WEBHOOK_SECRET is not configured in Edge Function Secrets.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const rawBody = await req.text();
    const svixId = req.headers.get('svix-id') || '';
    const svixTimestamp = req.headers.get('svix-timestamp') || '';
    const svixSignature = req.headers.get('svix-signature') || '';

    const isValid = await verifySvixSignature({
      rawBody,
      svixId,
      svixTimestamp,
      svixSignature,
      secret: webhookSecret,
    });

    if (!isValid) {
      return new Response(
        JSON.stringify({ error: 'Invalid Resend webhook signature.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const payload = JSON.parse(rawBody || '{}') as {
      type?: string;
      data?: Record<string, unknown>;
    };
    const eventType = String(payload.type || '');
    const eventData = payload.data || {};
    const emailId = String(eventData.email_id || '').trim();

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (supabaseUrl && serviceRoleKey && emailId && eventType) {
      const sb = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });

      const logPatch: Record<string, unknown> = { webhook_event: eventType };
      if (eventType === 'email.sent') {
        logPatch.status = 'accepted';
      } else if (eventType === 'email.delivered') {
        logPatch.status = 'delivered';
        logPatch.delivered_at = new Date().toISOString();
      } else if (eventType === 'email.delivery_delayed') {
        logPatch.status = 'pending_retry';
        logPatch.error_message = 'تأخر التسليم مؤقتاً لدى خادم المستلم — قيد إعادة المحاولة';
      } else if (eventType === 'email.bounced' || eventType === 'email.complained') {
        const bounce = eventData.bounce as Record<string, unknown> | undefined;
        logPatch.status = 'failed';
        logPatch.error_message =
          (typeof bounce?.message === 'string' && bounce.message) ||
          'فشل تسليم الرسالة لدى المستلم (Bounce/Complaint).';
      }

      await sb.from('email_notifications').update(logPatch).eq('provider_message_id', emailId);

      if (logPatch.status === 'delivered') {
        await sb
          .from('email_settings')
          .update({ last_delivery_status: 'delivered', last_error: '' })
          .eq('id', 'main');
      } else if (logPatch.status === 'failed' && typeof logPatch.error_message === 'string') {
        await sb
          .from('email_settings')
          .update({
            last_delivery_status: 'failed',
            last_error: String(logPatch.error_message).slice(0, 600),
          })
          .eq('id', 'main');
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: safePublicError(err, 'Webhook processing failed') }),
      { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

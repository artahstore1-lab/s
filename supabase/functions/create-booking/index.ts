import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  const guard = guardEdgeRequest(req);
  if (guard) return guard;
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'يرجى تسجيل الدخول أولاً.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

    const supabaseUser = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const body = await req.json();
    const items = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
    const merged = new Map<string, Record<string, unknown>>();
    for (const item of items) {
      const itemType = String(item?.itemType || '');
      const refId = String(item?.refId || '').trim().slice(0, 80);
      const quantity = Number(item?.quantity ?? 1);
      if (
        !['package', 'service'].includes(itemType) ||
        !refId ||
        !Number.isFinite(quantity) ||
        quantity < 1 ||
        quantity > 100
      ) {
        return new Response(JSON.stringify({ error: 'بنود الحجز غير صالحة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const key = `${itemType}:${refId}`;
      const existing = merged.get(key);
      merged.set(key, {
        itemType,
        refId,
        name: String(item?.name || '').slice(0, 120),
        quantity: Number(existing?.quantity || 0) + Math.floor(quantity),
      });
    }
    const startTime = String(body.startTime || '').trim();
    const endTime = String(body.endTime || '').trim();
    const durationHours = Number(body.durationHours ?? 6);
    const guestCount =
      body.guestCount === null || body.guestCount === undefined || body.guestCount === ''
        ? null
        : Number(body.guestCount);
    if (
      (startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) ||
      (endTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)) ||
      !Number.isFinite(durationHours) ||
      durationHours < 1 ||
      durationHours > 24 ||
      (guestCount !== null &&
        (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 10000)) ||
      merged.size === 0
    ) {
      return new Response(JSON.stringify({ error: 'بيانات الحجز غير صالحة.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { data, error } = await supabaseUser.rpc('create_ertah_booking', {
      p_city: body.city,
      p_event_date: body.eventDate || null,
      p_start_time: startTime,
      p_end_time: endTime,
      p_duration_hours: Math.floor(durationHours),
      p_hall_name: String(body.hallName || '').slice(0, 160),
      p_hall_address: String(body.hallAddress || '').slice(0, 300),
      p_guest_count: guestCount === null ? null : Math.floor(guestCount),
      p_event_type: String(body.eventType || '').slice(0, 100),
      p_customer_name: String(body.customerName || '').slice(0, 120),
      p_customer_phone: String(body.customerPhone || '').slice(0, 30),
      p_customer_email: String(body.customerEmail || '').slice(0, 160),
      p_notes: String(body.notes || '').slice(0, 2000),
      p_payment_method: body.paymentMethod,
      p_items: [...merged.values()],
    });

    if (error) {
      return new Response(JSON.stringify({ error: safePublicError(error, 'تعذر إتمام الطلب.') }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: safePublicError(err, 'خطأ غير متوقع') }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});

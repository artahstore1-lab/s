import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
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
    const { data, error } = await supabaseUser.rpc('create_ertah_booking', {
      p_city: body.city,
      p_event_date: body.eventDate || null,
      p_start_time: body.startTime ?? '',
      p_end_time: body.endTime ?? '',
      p_duration_hours: body.durationHours ?? 6,
      p_hall_name: body.hallName ?? '',
      p_hall_address: body.hallAddress ?? '',
      p_guest_count:
        body.guestCount === null || body.guestCount === undefined || body.guestCount === ''
          ? null
          : Number(body.guestCount),
      p_event_type: body.eventType ?? '',
      p_customer_name: body.customerName,
      p_customer_phone: body.customerPhone,
      p_customer_email: body.customerEmail ?? '',
      p_notes: body.notes ?? '',
      p_payment_method: body.paymentMethod,
      p_items: body.items ?? [],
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

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.119.2';
import { getCorsHeaders, guardEdgeRequest, safePublicError } from '../_shared/security.ts';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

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
      return new Response(JSON.stringify({ error: 'غير مصرح' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey);

    const token = authHeader.replace(/^Bearer\s+/i, '');
    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'جلسة غير صالحة' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const caller = userData.user;
    const isRoot =
      (caller.email || '').toLowerCase() === ROOT_ADMIN_EMAIL &&
      Boolean(caller.email_confirmed_at);

    let isAllowed = isRoot;
    if (!isAllowed) {
      const { data: roleRow } = await supabaseAdmin
        .from('admin_roles')
        .select('active, role')
        .eq('uid', caller.id)
        .maybeSingle();
      isAllowed = Boolean(
        roleRow?.active &&
          (roleRow.role === 'manager' || roleRow.role === 'super_admin') &&
          caller.email_confirmed_at
      );
    }

    if (!isAllowed) {
      return new Response(JSON.stringify({ error: 'ممنوع: صلاحية مدير مطلوبة' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = await req.json();
    const { action } = payload;

    if (action === 'signed_receipt_url') {
      const path = String(payload.path || '').trim();
      if (
        !path ||
        path.length > 300 ||
        path.startsWith('/') ||
        path.includes('..') ||
        path.includes('\\') ||
        /^(data:|https?:)/i.test(path) ||
        !/\.(jpe?g|png|webp)$/i.test(path)
      ) {
        return new Response(JSON.stringify({ error: 'مسار الإيصال غير صالح.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const [paymentRef, orderRef, transferRef] = await Promise.all([
        supabaseAdmin.from('payments').select('id').eq('receipt_path', path).limit(1).maybeSingle(),
        supabaseAdmin.from('package_orders').select('id').eq('receipt_path', path).limit(1).maybeSingle(),
        supabaseAdmin.from('bank_transfers').select('id').eq('receipt_path', path).limit(1).maybeSingle(),
      ]);
      const referencedId = paymentRef.data?.id || orderRef.data?.id || transferRef.data?.id;
      if (!referencedId) {
        return new Response(JSON.stringify({ error: 'الإيصال غير مرتبط بسجل دفع معروف.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data, error } = await supabaseAdmin.storage
        .from('ertah-receipts')
        .createSignedUrl(path, 60 * 5);
      if (error) throw error;
      await supabaseAdmin.from('audit_logs').insert({
        id: `log-${crypto.randomUUID()}`,
        actor_uid: caller.id,
        actor_email: caller.email || '',
        action: 'view_receipt',
        entity_type: 'receipt',
        entity_id: String(referencedId),
        details: 'signed receipt URL issued',
      });
      return new Response(JSON.stringify({ url: data.signedUrl }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'review_transfer') {
      const transferId = String(payload.transferId || '').trim();
      const bookingId = String(payload.bookingId || '').trim();
      const paymentId = String(payload.paymentId || '').trim();
      const decision = String(payload.decision || '');
      if (decision !== 'approved' && decision !== 'rejected') {
        return new Response(JSON.stringify({ error: 'قرار مراجعة التحويل غير صالح.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const reviewNotes = String(payload.reviewNotes || '').slice(0, 600);

      if (!transferId || !bookingId || !paymentId) {
        return new Response(JSON.stringify({ error: 'بيانات مراجعة التحويل غير مكتملة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: bookingRow } = await supabaseAdmin
        .from('bookings')
        .select('id, total_amount, deposit_required, deposit_status, remaining_amount, user_id, reference_number')
        .eq('id', bookingId)
        .maybeSingle();

      if (!bookingRow) {
        return new Response(JSON.stringify({ error: 'الحجز غير موجود.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const [{ data: transferRow }, { data: paymentRow }] = await Promise.all([
        supabaseAdmin
          .from('bank_transfers')
          .select('id, booking_id, payment_id, user_id, status')
          .eq('id', transferId)
          .maybeSingle(),
        supabaseAdmin
          .from('payments')
          .select('id, booking_id, status')
          .eq('id', paymentId)
          .maybeSingle(),
      ]);
      if (
        !transferRow ||
        transferRow.booking_id !== bookingId ||
        transferRow.payment_id !== paymentId ||
        transferRow.status !== 'pending_verification' ||
        !paymentRow ||
        paymentRow.booking_id !== bookingId ||
        paymentRow.status !== 'pending_verification'
      ) {
        return new Response(
          JSON.stringify({ error: 'بيانات التحويل أو الدفعة غير مرتبطة أو ليست قيد التحقق.' }),
          {
            status: 409,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }

      const depositReq = Number(bookingRow.deposit_required || 0);
      const depositNotConfirmed =
        depositReq > 0 && bookingRow.deposit_status !== 'deposit_confirmed';

      const rpcAction =
        decision === 'rejected'
          ? 'reject_receipt'
          : depositNotConfirmed
            ? 'confirm_deposit'
            : 'record_payment';

      const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc(
        'admin_process_ertah_payment',
        {
          p_target_type: 'booking',
          p_target_id: bookingId,
          p_action: rpcAction,
          p_payment_id: paymentId,
          p_method: 'bank_transfer',
          p_amount:
            rpcAction === 'record_payment'
              ? Math.max(0, Number(bookingRow.remaining_amount ?? bookingRow.total_amount ?? 0))
              : null,
          p_notes: reviewNotes,
          p_actor_email: caller.email || caller.id,
        }
      );

      if (rpcErr) {
        return new Response(JSON.stringify({ error: safePublicError(rpcErr, 'تعذر إتمام الطلب.') }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      await supabaseAdmin
        .from('bank_transfers')
        .update({
          status: decision,
          review_notes: reviewNotes,
          reviewed_by: caller.email || caller.id,
        })
        .eq('id', transferId);

      const targetUserId = bookingRow.user_id;
      const refNum = bookingRow.reference_number || bookingId;

      if (targetUserId) {
        await supabaseAdmin.from('notifications').insert({
          id: `ntf-${crypto.randomUUID()}`,
          target_role: 'user',
          user_id: targetUserId,
          created_by: caller.id,
          title:
            decision === 'approved'
              ? depositNotConfirmed
                ? `تم تأكيد عربون الحجز (${refNum})`
                : `تم اعتماد التحويل البنكي (${refNum})`
              : `تم رفض إيصال التحويل البنكي (${refNum})`,
          message:
            decision === 'approved'
              ? depositNotConfirmed
                ? 'تمت مراجعة إيصال التحويل وتأكيد استلام العربون بنجاح.'
                : 'تمت مراجعة إيصال التحويل البنكي واعتماد الدفعة بنجاح.'
              : `تعذر اعتماد إيصال التحويل: ${reviewNotes || 'يرجى مراجعة الإدارة عبر واتساب.'}`,
          type: decision === 'approved' ? 'transfer_approved' : 'transfer_rejected',
          related_booking_id: bookingId,
          is_read: false,
        });
      }

      return new Response(JSON.stringify({ ok: true, result: rpcRes }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'list_package_orders') {
      const { data, error } = await supabaseAdmin
        .from('package_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return new Response(JSON.stringify({ orders: data || [] }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'update_package_order') {
      const id = String(payload.id || '').trim();
      if (!id) {
        return new Response(JSON.stringify({ error: 'معرف الطلب مفقود' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const allowedStatuses = [
        'new_pending_review',
        'approved',
        'in_progress',
        'completed',
        'rejected',
        'cancelled',
      ];
      if (payload.paymentStatus !== undefined) {
        return new Response(
          JSON.stringify({
            error:
              'لا يمكن تعديل حالة الدفع يدوياً؛ تُحدَّث تلقائياً عبر إجراءات العربون وسجل الدفعات.',
          }),
          {
            status: 400,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
          }
        );
      }
      if (payload.status !== undefined && !allowedStatuses.includes(String(payload.status))) {
        return new Response(JSON.stringify({ error: 'حالة الطلب غير صالحة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: currentOrder } = await supabaseAdmin
        .from('package_orders')
        .select('status, updated_at')
        .eq('id', id)
        .maybeSingle();
      if (!currentOrder) {
        return new Response(JSON.stringify({ error: 'الطلب غير موجود.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const transitions: Record<string, string[]> = {
        new_pending_review: ['approved', 'rejected', 'cancelled'],
        approved: ['in_progress', 'completed', 'cancelled'],
        in_progress: ['completed', 'cancelled'],
        completed: [],
        rejected: [],
        cancelled: [],
      };
      if (
        payload.status &&
        String(payload.status) !== currentOrder.status &&
        !(transitions[String(currentOrder.status)] || []).includes(String(payload.status))
      ) {
        return new Response(JSON.stringify({ error: 'انتقال حالة الطلب غير مسموح.' }), {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const patch: Record<string, unknown> = {};
      if (payload.status) {
        patch.status = String(payload.status);
      }
      if (payload.adminNotes !== undefined) {
        patch.admin_notes = String(payload.adminNotes || '').slice(0, 1500);
      }
      if (Object.keys(patch).length === 0) {
        return new Response(JSON.stringify({ error: 'لا توجد تعديلات صالحة' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: updated, error: updErr } = await supabaseAdmin
        .from('package_orders')
        .update(patch)
        .eq('id', id)
        .eq('updated_at', currentOrder.updated_at)
        .select('*')
        .maybeSingle();
      if (!updated) {
        return new Response(JSON.stringify({ error: 'تغيّرت حالة الطلب أثناء التحديث.' }), {
          status: 409,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (updErr) throw updErr;

      await supabaseAdmin.from('audit_logs').insert({
        id: `log-${crypto.randomUUID()}`,
        actor_uid: caller.id,
        actor_email: caller.email || '',
        action: 'update_package_order',
        entity_type: 'package_order',
        entity_id: id,
        details: JSON.stringify(patch),
      });

      return new Response(JSON.stringify({ order: updated }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'list_payments') {
      const targetType = payload.targetType === 'booking' ? 'booking' : 'package_order';
      const targetId = String(payload.targetId || '').trim();
      if (!targetId) {
        return new Response(JSON.stringify({ error: 'معرف السجل مفقود' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const { data, error } = await supabaseAdmin
        .from('payments')
        .select('*')
        .eq(col, targetId)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return new Response(JSON.stringify({ payments: data || [] }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'process_payment') {
      const targetType = payload.targetType === 'booking' ? 'booking' : 'package_order';
      const targetId = String(payload.targetId || '').trim();
      const payAction = String(payload.payAction || '').trim();
      const allowedPayActions = [
        'confirm_deposit',
        'reject_receipt',
        'record_payment',
        'refund_deposit',
      ];
      const payAmount =
        payload.amount !== undefined && payload.amount !== null && payload.amount !== ''
          ? Number(payload.amount)
          : null;
      if (
        !targetId ||
        !allowedPayActions.includes(payAction) ||
        (payAmount !== null &&
          (!Number.isFinite(payAmount) || payAmount <= 0 || payAmount > 1000000))
      ) {
        return new Response(JSON.stringify({ error: 'بيانات العملية المالية غير صالحة' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc(
        'admin_process_ertah_payment',
        {
          p_target_type: targetType,
          p_target_id: targetId,
          p_action: payAction,
          p_payment_id: payload.paymentId ? String(payload.paymentId) : null,
          p_method: payload.method === 'bank_transfer' ? 'bank_transfer' : 'cash',
          p_amount: payAmount,
          p_notes: String(payload.notes || '').slice(0, 600),
          p_actor_email: caller.email || caller.id,
        }
      );

      if (rpcErr) {
        return new Response(JSON.stringify({ error: safePublicError(rpcErr, 'تعذر إتمام الطلب.') }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const table = targetType === 'booking' ? 'bookings' : 'package_orders';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const [{ data: updatedParent }, { data: updatedPayments }] = await Promise.all([
        supabaseAdmin.from(table).select('*').eq('id', targetId).maybeSingle(),
        supabaseAdmin.from('payments').select('*').eq(col, targetId).order('created_at', { ascending: false }),
      ]);

      return new Response(
        JSON.stringify({
          ok: true,
          result: rpcRes,
          order: targetType === 'package_order' ? updatedParent : undefined,
          booking: targetType === 'booking' ? updatedParent : undefined,
          payments: updatedPayments || [],
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'إجراء غير معروف' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: safePublicError(err, 'خطأ في الخادم') }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});

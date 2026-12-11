// Supabase Edge Function: submit-package-order
// Secure server-authoritative package & service order submission (and guest/customer bank receipt upload)
// Enforces: honeypot, IP & phone DB rate-limit + duplicate guard, catalog-only pricing, pricing_request classification, private ertah-receipts upload.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function detectImageMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

function parseDataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('صيغة الملف غير مدعومة. يرجى رفع صورة PNG أو JPG أو WebP.');
  }
  const declaredMime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  if (bytes.byteLength > 5 * 1024 * 1024) {
    throw new Error('حجم الصورة يتجاوز الحد المسموح (5 ميجابايت).');
  }
  const detectedMime = detectImageMimeFromMagicBytes(bytes);
  if (!detectedMime || detectedMime !== declaredMime) {
    throw new Error('محتوى الملف لا يطابق صورة صالحة بصيغة PNG أو JPG أو WebP.');
  }
  return { mime: detectedMime, bytes };
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSecureToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const first = forwarded.split(',')[0]?.trim();
  return first || req.headers.get('x-real-ip') || 'unknown';
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    if (!supabaseUrl || !serviceKey) {
      return new Response(JSON.stringify({ error: 'إعدادات Supabase غير مكتملة.' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const authHeader = req.headers.get('Authorization') || '';
    const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
    let callerUid: string | null = null;
    let callerIsAdmin = false;
    if (bearer && bearer !== (Deno.env.get('SUPABASE_ANON_KEY') ?? '')) {
      const { data: userData } = await admin.auth.getUser(bearer);
      if (userData?.user) {
        callerUid = userData.user.id;
        const emailLower = (userData.user.email || '').toLowerCase();
        if (emailLower === 'artah.store1@gmail.com' && Boolean(userData.user.email_confirmed_at)) {
          callerIsAdmin = true;
        } else if (Boolean(userData.user.email_confirmed_at)) {
          const { data: roleRow } = await admin
            .from('admin_roles')
            .select('active')
            .eq('uid', callerUid)
            .maybeSingle();
          callerIsAdmin = Boolean(roleRow?.active);
        }
      }
    }

    const body = await req.json();

    // -----------------------------------------------------------------------
    // Action: upload_receipt (Post-submit receipt upload for guest w/ token OR authenticated owner)
    // -----------------------------------------------------------------------
    if (body?.action === 'upload_receipt') {
      const orderId = String(body.orderId || '').trim();
      const uploadToken = String(body.receiptUploadToken || '').trim();
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl.trim() : '';

      if (!orderId || !receiptDataUrl || bankName.length < 2 || accountHolder.length < 2) {
        return new Response(
          JSON.stringify({
            error: 'يرجى إدخال اسم البنك واسم صاحب الحساب وإرفاق صورة إيصال التحويل.',
          }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const parsedReceipt = parseDataUrl(receiptDataUrl);

      const { data: orderRow, error: orderErr } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (orderErr || !orderRow) {
        return new Response(JSON.stringify({ error: 'الطلب غير موجود.' }), {
          status: 404,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (orderRow.payment_method !== 'bank_transfer') {
        return new Response(JSON.stringify({ error: 'طريقة الدفع لهذا الطلب ليست تحويلاً بنكياً.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (orderRow.status === 'cancelled' || orderRow.status === 'rejected') {
        return new Response(JSON.stringify({ error: 'لا يمكن رفع إيصال لطلب ملغى أو مرفوض.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (orderRow.payment_status === 'paid') {
        return new Response(JSON.stringify({ error: 'تم سداد وإقفال المدفوعات لهذا الطلب مسبقاً.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }

      const isOwner = Boolean(callerUid && orderRow.user_id && orderRow.user_id === callerUid);
      let claimedToken: { id: string; claimIso: string } | null = null;

      if (!callerIsAdmin && !isOwner) {
        if (!uploadToken || uploadToken.length < 32) {
          return new Response(
            JSON.stringify({ error: 'رمز رفع الإيصال مفقود أو غير صالح.' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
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
          return new Response(
            JSON.stringify({ error: 'تعذر التحقق من رمز رفع الإيصال.' }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }

        if (!tokRow) {
          return new Response(
            JSON.stringify({ error: 'رمز رفع الإيصال منتهي الصلاحية أو مستخدم مسبقاً.' }),
            { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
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
        return new Response(
          JSON.stringify({ error: `تعذر رفع صورة الإيصال: ${uploadErr.message}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const hasDeposit = Number(orderRow.deposit_required || 0) > 0;
      const depositNotYetConfirmed = hasDeposit && orderRow.deposit_status !== 'deposit_confirmed';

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
        return new Response(
          JSON.stringify({ error: updErr?.message || 'تعذر تحديث بيانات الإيصال للطلب.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Sync with unified `public.payments` ledger (never confirms payment automatically)
      const targetKind = depositNotYetConfirmed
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
        return new Response(
          JSON.stringify({ error: `تعذر قراءة سجل الدفعات: ${openPayErr.message}` }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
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
          return new Response(
            JSON.stringify({ error: `تعذر تحديث سجل الدفعات: ${payUpdErr.message}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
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
          notes: targetKind === 'deposit' ? 'إيصال تحويل بنكي للعربون' : 'إيصال تحويل بنكي للدفعة',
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
          return new Response(
            JSON.stringify({ error: `تعذر حفظ سجل الدفع: ${payInsErr.message}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
      }

      return new Response(
        JSON.stringify({ ok: true, receiptPath: storagePath, order: updatedOrder }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // -----------------------------------------------------------------------
    // Default action: create new package/service order
    // -----------------------------------------------------------------------
    // 1. Honeypot check
    if (String(body.companyWebsite || '').trim() !== '') {
      return new Response(
        JSON.stringify({ error: 'تم رفض الطلب للاشتباه في إرسال آلي.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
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
      typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl.trim() : '';

    if (!customerName || customerName.length < 2) {
      return new Response(JSON.stringify({ error: 'يرجى إدخال الاسم الكامل.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const phoneDigits = customerPhone.replace(/\D/g, '');
    if (phoneDigits.length < 8 || phoneDigits.length > 15) {
      return new Response(JSON.stringify({ error: 'يرجى إدخال رقم جوال صحيح للتواصل.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      return new Response(JSON.stringify({ error: 'صيغة البريد الإلكتروني غير صحيحة.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (city !== 'makkah' && city !== 'jeddah') {
      return new Response(
        JSON.stringify({ error: 'الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    if (eventDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        return new Response(JSON.stringify({ error: 'صيغة تاريخ المناسبة غير صحيحة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (eventDate < todayIso) {
        return new Response(
          JSON.stringify({ error: 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }
    if (paymentMethod !== 'cash' && paymentMethod !== 'bank_transfer') {
      return new Response(
        JSON.stringify({ error: 'طريقة الدفع يجب أن تكون كاش أو تحويل بنكي فقط.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (!packageId && rawServices.length === 0) {
      return new Response(
        JSON.stringify({ error: 'يرجى اختيار باقة أو خدمة واحدة على الأقل.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let parsedReceipt: { mime: string; bytes: Uint8Array } | null = null;
    if (paymentMethod === 'bank_transfer' && receiptDataUrl) {
      parsedReceipt = parseDataUrl(receiptDataUrl);
    }

    // 2. Server-side authoritative catalog + deposit settings lookup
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
      return new Response(
        JSON.stringify({
          error: `تعذر قراءة بيانات الكتالوج أو إعدادات العربون من قاعدة البيانات: ${dbErrMsg}`,
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const roundMoney = (v: number) => Math.round((Number(v) || 0) * 100) / 100;

    let chosenPkgName = '';
    let chosenPkgPrice: number | null = null;
    let chosenPkgFeatures: string[] = [];
    let hasUnpricedItems = false;
    let totalSum = 0;

    interface LineEval {
      name: string;
      lineTotal: number | null;
      depositMode: string;
      depositValue: number | null;
      requiresSchedule: boolean;
      requiresHall: boolean;
      requiresGuestInfo: boolean;
    }
    const lineEvals: LineEval[] = [];

    if (packageId) {
      const pkgRow = (dbPackages || []).find((p) => p.id === packageId);
      if (!pkgRow || pkgRow.is_visible === false) {
        return new Response(JSON.stringify({ error: 'الباقة المختارة غير موجودة أو غير متاحة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (Array.isArray(pkgRow.cities) && pkgRow.cities.length > 0 && !pkgRow.cities.includes(city)) {
        return new Response(
          JSON.stringify({ error: `الباقة "${pkgRow.name}" غير متوفرة في المدينة المختارة.` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      chosenPkgName = pkgRow.name;
      const numericPkgPrice =
        pkgRow.price === null || pkgRow.price === undefined ? null : Number(pkgRow.price);
      chosenPkgPrice =
        numericPkgPrice !== null && Number.isFinite(numericPkgPrice) && numericPkgPrice > 0
          ? numericPkgPrice
          : null;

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

      const pkgLineTotal = chosenPkgPrice !== null ? roundMoney(chosenPkgPrice * packageQuantity) : null;
      if (pkgLineTotal !== null && pkgLineTotal > 0) {
        totalSum = roundMoney(totalSum + pkgLineTotal);
      } else {
        hasUnpricedItems = true;
      }

      lineEvals.push({
        name: pkgRow.name,
        lineTotal: pkgLineTotal,
        depositMode: String(pkgRow.deposit_mode || 'inherit'),
        depositValue:
          pkgRow.deposit_value === null || pkgRow.deposit_value === undefined
            ? null
            : Number(pkgRow.deposit_value),
        requiresSchedule: pkgRow.requires_schedule !== false,
        requiresHall: pkgRow.requires_hall !== false,
        requiresGuestInfo: Boolean(pkgRow.requires_guest_info),
      });
    }

    const serviceLines: Array<{
      id: string;
      name: string;
      quantity: number;
      unitPrice: number | null;
      lineTotal: number | null;
    }> = [];
    for (const item of rawServices) {
      const sId = String(item?.id || '').trim();
      if (!sId) continue;
      const svcRow = (dbServices || []).find((s) => s.id === sId);
      if (!svcRow) continue;
      if (Array.isArray(svcRow.cities) && svcRow.cities.length > 0 && !svcRow.cities.includes(city)) {
        return new Response(
          JSON.stringify({ error: `الخدمة "${svcRow.name}" غير متوفرة في المدينة المختارة.` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      const maxQty = svcRow.allow_quantity ? Math.max(1, Number(svcRow.max_quantity || 20)) : 1;
      const qty = Math.max(1, Math.min(maxQty, Math.floor(Number(item?.quantity || 1))));
      const numericUnit =
        svcRow.price === null || svcRow.price === undefined ? null : Number(svcRow.price);
      const unitPrice =
        numericUnit !== null && Number.isFinite(numericUnit) && numericUnit > 0
          ? numericUnit
          : null;
      const lineTotal = unitPrice !== null ? roundMoney(unitPrice * qty) : null;

      if (lineTotal !== null) totalSum = roundMoney(totalSum + lineTotal);
      else hasUnpricedItems = true;

      serviceLines.push({
        id: svcRow.id,
        name: svcRow.name,
        quantity: qty,
        unitPrice,
        lineTotal,
      });

      lineEvals.push({
        name: svcRow.name,
        lineTotal,
        depositMode: String(svcRow.deposit_mode || 'inherit'),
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
      return new Response(
        JSON.stringify({ error: 'لم يتم العثور على باقات أو خدمات صالحة في الطلب.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Evaluate conditional field flags & authoritative deposit (NEVER hardcoded default)
    const requiresSchedule = lineEvals.some((l) => l.requiresSchedule);
    const requiresHall = lineEvals.some((l) => l.requiresHall);
    const requiresGuestInfo = lineEvals.some((l) => l.requiresGuestInfo);

    if (requiresSchedule && (!eventDate || !eventTime)) {
      return new Response(JSON.stringify({ error: 'يرجى تحديد تاريخ ووقت المناسبة.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (requiresHall && !hallName) {
      return new Response(JSON.stringify({ error: 'يرجى إدخال اسم القاعة أو الموقع.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (requiresGuestInfo) {
      if (!eventType) {
        return new Response(JSON.stringify({ error: 'يرجى تحديد نوع المناسبة.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 10000) {
        return new Response(JSON.stringify({ error: 'يرجى إدخال عدد حضور تقريبي صحيح.' }), {
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    const storeDepEnabled = Boolean(storeRow?.deposit_enabled);
    const storeDepType = storeRow?.deposit_type === 'fixed' ? 'fixed' : 'percentage';
    const rawStoreVal =
      storeRow?.deposit_value === null || storeRow?.deposit_value === undefined
        ? null
        : roundMoney(Number(storeRow.deposit_value));

    let depositSum = 0;
    let inheritPricedSum = 0;
    for (const l of lineEvals) {
      if (!l.lineTotal || l.lineTotal <= 0) continue;
      if (l.depositMode === 'disabled') continue;
      if (l.depositMode === 'percentage') {
        if (!l.depositValue || l.depositValue <= 0 || l.depositValue > 100) {
          return new Response(
            JSON.stringify({
              error: `تم تفعيل العربون بنسبة مئوية للبند "${l.name}" دون تحديد نسبة صالحة من الإدارة.`,
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        depositSum = roundMoney(depositSum + roundMoney((l.lineTotal * l.depositValue) / 100));
        continue;
      }
      if (l.depositMode === 'fixed') {
        if (!l.depositValue || l.depositValue <= 0) {
          return new Response(
            JSON.stringify({
              error: `تم تفعيل العربون بمبلغ ثابت للبند "${l.name}" دون تحديد قيمة صالحة من الإدارة.`,
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        depositSum = roundMoney(depositSum + Math.min(l.lineTotal, roundMoney(l.depositValue)));
        continue;
      }
      if (storeDepEnabled) {
        if (!rawStoreVal || rawStoreVal <= 0) {
          return new Response(
            JSON.stringify({
              error: 'تم تفعيل نظام العربون العام في إعدادات المتجر دون تحديد نسبة أو مبلغ من الإدارة.',
            }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        if (storeDepType === 'percentage') {
          if (rawStoreVal > 100) {
            return new Response(JSON.stringify({ error: 'نسبة العربون المحددة غير صالحة.' }), {
              status: 400,
              headers: { ...corsHeaders, 'Content-Type': 'application/json' },
            });
          }
          depositSum = roundMoney(depositSum + roundMoney((l.lineTotal * rawStoreVal) / 100));
        } else {
          inheritPricedSum = roundMoney(inheritPricedSum + l.lineTotal);
        }
      }
    }
    if (inheritPricedSum > 0 && storeDepEnabled && storeDepType === 'fixed' && rawStoreVal) {
      depositSum = roundMoney(depositSum + Math.min(inheritPricedSum, rawStoreVal));
    }

    const totalAmount = totalSum > 0 ? totalSum : 0;
    const depositRequired =
      totalAmount > 0 ? Math.min(totalAmount, roundMoney(Math.max(0, depositSum))) : 0;

    // 3. DB Sliding-window rate limit + duplicate submission check (fail-closed)
    const ipHash = await sha256Hex(getClientIp(req));
    const { data: rlData, error: rlErr } = await admin.rpc('check_package_order_rate_limit', {
      p_ip_hash: ipHash,
      p_phone_digits: phoneDigits,
      p_package_id: packageId,
      p_event_date: eventDate || null,
    });
    if (rlErr || !rlData) {
      return new Response(
        JSON.stringify({
          error: 'تعذر التحقق من حد الطلبات المسموح حالياً. يرجى المحاولة بعد قليل.',
        }),
        { status: 503, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (rlData.allowed === false) {
      return new Response(
        JSON.stringify({ error: rlData.reason || 'تم تجاوز حد الإرسال المسموح حالياً.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const orderKind = hasUnpricedItems ? 'pricing_request' : 'priced_order';
    const now = new Date();
    const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(
      2,
      '0'
    )}${String(now.getDate()).padStart(2, '0')}`;
    const rand4 = Math.floor(1000 + Math.random() * 9000);
    const orderId = `ord-${Date.now()}-${rand4}`;
    const orderNumber = `ERT-ORD-${yymmdd}-${rand4}`;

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
        return new Response(
          JSON.stringify({ error: `تعذر رفع صورة إيصال التحويل: ${uploadErr.message}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      uploadedReceiptPath = storagePath;
    }

    let depositStatus = 'not_required';
    let initialPaymentStatus =
      paymentMethod === 'bank_transfer' ? 'pending_verification' : 'cash_on_agreement';
    if (depositRequired > 0) {
      if (paymentMethod === 'bank_transfer' && uploadedReceiptPath) {
        depositStatus = 'pending_verification';
        initialPaymentStatus = 'pending_verification';
      } else {
        depositStatus = 'awaiting_deposit';
        initialPaymentStatus = 'awaiting_deposit';
      }
    }

    const validGuestCount =
      Number.isFinite(guestCount) && guestCount > 0
        ? Math.min(10000, Math.floor(guestCount))
        : null;

    const { data: createdRow, error: insertErr } = await admin
      .from('package_orders')
      .insert({
        id: orderId,
        order_number: orderNumber,
        user_id: callerUid,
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
        total_amount: totalAmount > 0 ? totalAmount : hasUnpricedItems ? null : 0,
        deposit_required: depositRequired,
        paid_amount: 0,
        remaining_amount: totalAmount,
        deposit_status: depositStatus,
        has_unpriced_items: hasUnpricedItems,
        order_kind: orderKind,
        payment_method: paymentMethod,
        payment_status: initialPaymentStatus,
        bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
        account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
        transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
        receipt_path: uploadedReceiptPath,
        notes,
        status: 'new_pending_review',
        admin_notes: '',
        email_status: 'pending',
        email_error: '',
      })
      .select('*')
      .single();

    if (insertErr || !createdRow) {
      if (uploadedReceiptPath) {
        await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
      }
      return new Response(
        JSON.stringify({ error: insertErr?.message || 'تعذر حفظ الطلب في قاعدة البيانات.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Insert initial payment / deposit record in unified `public.payments` ledger (never paid upfront)
    if (totalAmount > 0) {
      const ledgerStatus =
        paymentMethod === 'bank_transfer' && uploadedReceiptPath ? 'pending_verification' : 'unpaid';
      const ledgerKind = depositRequired > 0 ? 'deposit' : 'full';
      const ledgerAmount = depositRequired > 0 ? depositRequired : totalAmount;
      const { error: payInsErr } = await admin.from('payments').insert({
        id: `pay-${Date.now()}-${rand4}`,
        booking_id: null,
        package_order_id: orderId,
        user_id: callerUid,
        method: paymentMethod,
        payment_kind: ledgerKind,
        amount: ledgerAmount,
        status: ledgerStatus,
        receipt_path: uploadedReceiptPath,
        bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
        account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
        transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
        notes: depositRequired > 0 ? 'دفعة العربون المطلوبة لتأكيد الطلب' : 'المبلغ الإجمالي للطلب',
      });
      if (payInsErr) {
        await admin.from('package_orders').delete().eq('id', orderId);
        if (uploadedReceiptPath) {
          await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
        }
        return new Response(
          JSON.stringify({ error: `تعذر حفظ سجل الدفع للطلب: ${payInsErr.message}` }),
          { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
    }

    // Bank details & one-time receipt upload token ONLY for this newly created bank_transfer order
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
        receiptUploadToken = generateSecureToken();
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
          return new Response(
            JSON.stringify({ error: `تعذر إصدار رمز رفع الإيصال للطلب: ${tokInsErr.message}` }),
            { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
      }
    }

    // Best-effort atomic customer CRM record sync
    try {
      await admin.rpc('upsert_ertah_customer', {
        p_user_id: callerUid,
        p_full_name: customerName,
        p_phone: customerPhone,
        p_email: customerEmail,
        p_city: city,
      });
    } catch {
      // Non-critical CRM sync
    }

    // Best-effort trigger of new-order email Edge Function (passes authoritative orderId)
    let emailStatus = 'pending';
    let emailError = '';
    try {
      const fnResp = await fetch(`${supabaseUrl}/functions/v1/send-new-order-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({
          orderId,
          adminOrderUrl: String(body.adminOrderUrl || ''),
        }),
      });
      const fnJson = await fnResp.json().catch(() => ({}));
      if (fnResp.ok) {
        emailStatus = fnJson?.emailStatus || 'sent';
        emailError = fnJson?.emailError || '';
      } else {
        emailStatus = 'failed';
        emailError = fnJson?.error || `Email dispatch returned ${fnResp.status}`;
      }
    } catch {
      emailStatus = 'pending';
    }

    return new Response(
      JSON.stringify({
        order: createdRow,
        bankDetails,
        receiptUploadToken,
        emailStatus,
        emailError,
      }),
      { status: 201, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'خطأ في الخادم' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

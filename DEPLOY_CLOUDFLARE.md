# دليل نشر متجر ارتاح (ERTAH) على Cloudflare Workers من مستودع GitHub (`artahstore1-lab/s`)

تم تجهيز المشروع ليعمل **تطبيقاً متكاملاً (Full-Stack)** على Cloudflare Workers عبر:
- `worker.ts`: نقطة الدخول لـ Cloudflare Workers (يوجه طلبات `/api/*` إلى الخادم وباقي الطلبات إلى واجهة React في `dist/` مع دعم SPA).
- `server/apiApp.ts`: جميع مسارات API (الطلبات، العربون، سجل الدفعات، رفع الإيصالات، الإدارة، Resend وWebhooks) بصيغة Web Standard تعمل على Cloudflare Workers وNode Express دون تكرار.
- `wrangler.jsonc`: إعدادات Cloudflare Workers وStatic Assets (`run_worker_first: ["/api/*"]`).

---

## 1. إعداد GitHub & Cloudflare Workers (ربط مستودع `artahstore1-lab/s`)

1. ادفع التعديلات الجديدة إلى الفرع الرئيسي (`main`) في مستودع GitHub: `artahstore1-lab/s`.
2. في لوحة **Cloudflare Dashboard**:
   - انتقل إلى **Workers & Pages** ← **Create** ← **Workers** ← **Import a repository**.
   - اربط حساب GitHub واختر المستودع: **`artahstore1-lab/s`**.
3. اضبط أوامر البناء والنشر في Cloudflare Workers Builds:
   - **Build command**: `npm run build`
   - **Deploy command**: `npx wrangler deploy`
   - **Root directory**: `/` (الافتراضي)

---

## 2. متغيرات البناء والأسرار (مهم جداً للأمان)

> **تحذير أمني:** لا تضع أبداً `SUPABASE_SERVICE_ROLE_KEY` أو `RESEND_API_KEY` أو `RESEND_WEBHOOK_SECRET` في ملف `wrangler.jsonc` أو GitHub أو في متغيرات `VITE_*`.

### أ) متغيرات وقت البناء (Build Variables — غير سرية للواجهة)
تُضاف في إعدادات **Build → Variables and secrets** على Cloudflare حتى تُدمج في `dist/`:
- `VITE_SUPABASE_URL` = رابط مشروع Supabase (مثال: `https://xxxx.supabase.co`)
- `VITE_SUPABASE_ANON_KEY` = مفتاح Supabase العام (`anon` / `publishable` key فقط)

### ب) متغيرات التشغيل غير السرية (Runtime Variables — Text)
تُضاف في **Settings → Variables and Secrets** على Worker (أو من CLI):
- `APP_URL` = رابط المتجر النهائي على Cloudflare أو النطاق المخصص (مثال: `https://ertah-store.<subdomain>.workers.dev` أو `https://ertah.sa`) — *مهم لروابط الطلبات داخل الإيميلات*.
- `SUPABASE_URL` = نفس رابط مشروع Supabase
- `SUPABASE_ANON_KEY` = نفس مفتاح `anon` العام
- `EMAIL_PROVIDER` = `resend` *(ملاحظة: خادم Cloudflare Workers يعتمد Resend HTTP API لأن اتصالات SMTP المباشرة غير مدعومة في Workers)*.
- `RESEND_FROM_EMAIL` = بريد الإرسال الموثق في Resend (أو `onboarding@resend.dev` للاختبار)
- `RESEND_FROM_NAME` = `متجر ارتاح ERTAH`
- `ADMIN_NOTIFICATION_EMAIL` = `artah.store1@gmail.com`

### ج) الأسرار المشفرة (Worker Secrets — Secret)
تُضاف حصراً عبر Cloudflare Dashboard (**Type: Secret**) أو عبر Wrangler CLI:

```bash
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_WEBHOOK_SECRET
```

---

## 3. إعدادات Resend و Supabase بعد النشر

1. **في Resend Webhook** (إن كنت تستخدم تتبع حالة تسليم الإيميلات):
   - حدّث رابط الـ Webhook إلى:
     `https://<your-worker-domain>/api/webhooks/resend`
   - تأكد من مطابقة `RESEND_WEBHOOK_SECRET` في أسرار Worker.
2. **في Supabase Authentication → URL Configuration**:
   - أضف رابط الموقع النهائي على Cloudflare ضمن **Site URL** و**Redirect URLs**:
     `https://<your-worker-domain>/**`
3. **قاعدة بيانات Supabase**:
   - لا يتم تعديل أو حذف أي جداول أو ملفات SQL أو Edge Functions؛ جميع بيانات Supabase الحالية (`001` إلى `004`) تعمل مباشرة مع Worker عبر `SUPABASE_URL` و`SUPABASE_SERVICE_ROLE_KEY`.

---

## 4. التشغيل والاختبار محلياً قبل النشر

- التشغيل التطويري العادي (Node + Vite على المنفذ 3000):
  ```bash
  npm run dev
  ```
- تجربة Cloudflare Worker محلياً:
  1. أنشئ ملف `.dev.vars` محلي (مُستثنى من Git تلقائياً عبر `.gitignore`) وضع فيه أسرار التجربة.
  2. نفّذ:
     ```bash
     npm run cf:dev
     ```
- التحقق من البناء وحزمة Worker بدون نشر فعلي:
  ```bash
  npm run cf:dry-run
  ```

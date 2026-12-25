import { Hono, type Context } from 'hono';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import {
  buildEventNotificationHtml,
  buildNewOrderEmailHtml,
  buildNewOrderEmailText,
  buildTestEmailHtml,
  DEFAULT_FROM_NAME,
  DEFAULT_RECIPIENT_EMAIL,
  extractDomainFromAddress,
  isConsumerEmailDomain,
  isValidDomainName,
  isValidEmailAddress,
  isResendTestAddress,
  mapWebhookEventToLogUpdate,
  NEW_ORDER_EMAIL_SUBJECT,
  normalizeNotificationPreferences,
  recordEmailNotification,
  resolveEmailConfig,
  sendEmailMessage,
  TEST_EMAIL_SUBJECT,
  TEST_EMAIL_TEXT,
  testEmailConnection,
  toPublicEmailSettingsView,
  updateEmailSettingsRuntimeStatus,
  verifyResendWebhookSignature,
  verifySendingDomainWithResend,
  type SmtpAdapter,
} from './emailService';
import type {
  DepositStatus,
  PackageOrderRecord,
  PackageOrderServiceLine,
  PackageOrderStatus,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
} from '../src/types/ertah';
import {
  calculateServerOrderFinancials,
  normalizeDepositConfig,
  type AdminLedgerAction,
  type PricedOrderLineInput,
} from './depositCalculator';
import {
  parseDataUrl,
  randomHex,
  readRuntimeEnv,
  sha256Hex,
  type RuntimeEnv,
} from './runtimeEnv';
import {
  canAssignAdminRole,
  hasAdminRole,
  normalizeAdminRole,
  type AdminRole,
} from './adminRoles';
import {
  apiSecurityHeaders,
  isAllowedRequestOrigin,
  MAX_API_BODY_BYTES,
  MAX_JSON_BODY_BYTES,
  MAX_UPLOAD_JSON_BODY_BYTES,
  readLimitedRequestText,
  safePublicError,
} from './security';
import { calculateBundlePricing } from '../shared/packagePricing';
import { applyQuoteAdjustments } from './quoteAdjustments';

const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

export interface ApiAppOptions {
  smtpAdapter?: SmtpAdapter;
  defaultPort?: number;
}

function getEnv(c: Context): RuntimeEnv {
  return readRuntimeEnv(c.env as Record<string, unknown> | undefined);
}

function getSupabaseCredentials(env: RuntimeEnv): {
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
} {
  return {
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim(),
    supabaseAnonKey: (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim(),
    supabaseServiceRoleKey: (env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  };
}

function getSupabaseAdmin(env: RuntimeEnv): SupabaseClient | null {
  const { supabaseUrl, supabaseServiceRoleKey } = getSupabaseCredentials(env);
  if (!supabaseUrl || !supabaseServiceRoleKey) return null;
  return createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getSupabaseUserClient(env: RuntimeEnv, token: string): SupabaseClient | null {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseCredentials(env);
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authenticateRequest(
  c: Context,
  env: RuntimeEnv
): Promise<{ user: User; token: string } | null> {
  const authHeader = c.req.header('authorization') || '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;

  const client = getSupabaseAdmin(env) || getSupabaseUserClient(env, token);
  if (!client) return null;

  const { data, error } = await client.auth.getUser(token);
  if (error || !data?.user) return null;
  return { user: data.user, token };
}

interface AdminCaller {
  role: AdminRole;
  isRoot: boolean;
}

async function resolveAdminCaller(
  env: RuntimeEnv,
  user: User
): Promise<AdminCaller | null> {
  if (!user.email_confirmed_at) return null;
  const email = (user.email || '').toLowerCase();
  if (email === ROOT_ADMIN_EMAIL) {
    return { role: 'super_admin', isRoot: true };
  }
  const admin = getSupabaseAdmin(env);
  if (!admin) return null;
  const { data } = await admin
    .from('admin_roles')
    .select('active, role')
    .eq('uid', user.id)
    .maybeSingle();
  if (!data?.active) return null;
  const role = normalizeAdminRole(data.role);
  return role ? { role, isRoot: false } : null;
}

async function verifyAdminCaller(
  env: RuntimeEnv,
  user: User,
  minimumRole: AdminRole = 'staff'
): Promise<boolean> {
  const caller = await resolveAdminCaller(env, user);
  return hasAdminRole(caller?.role, minimumRole);
}

function isCloudflareWorkersRuntime(): boolean {
  return (
    typeof (globalThis as Record<string, unknown>).WebSocketPair !== 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers')
  );
}

function getClientIp(c: Context): string {
  // Forwarding headers are attacker-controlled unless a trusted edge sets
  // them. Cloudflare sets cf-connecting-ip; the Node bridge overwrites the
  // internal header from the socket address before calling this app.
  if (isCloudflareWorkersRuntime()) {
    return (c.req.header('cf-connecting-ip') || '').trim() || 'unknown';
  }
  return (c.req.header('x-ertah-client-ip') || '').trim() || 'unknown';
}

function getAppOrigin(c: Context, env: RuntimeEnv, defaultPort = 3000): string {
  if (env.APP_URL) {
    try {
      const configured = new URL(env.APP_URL);
      if (
        configured.protocol === 'https:' ||
        configured.hostname === 'localhost' ||
        configured.hostname === '127.0.0.1'
      ) {
        return configured.origin;
      }
    } catch {
      // Fall through to the request origin rather than trusting raw config.
    }
  }
  try {
    const requestUrl = new URL(c.req.url);
    if (
      requestUrl.hostname === 'localhost' ||
      requestUrl.hostname === '127.0.0.1'
    ) {
      return requestUrl.origin;
    }
    // Do not build admin links from an untrusted Host header in production.
    // APP_URL must be configured; '#' keeps the email usable without a
    // potentially misleading link.
    return '#';
  } catch {
    return `http://localhost:${defaultPort}`;
  }
}

async function readJsonBody(
  c: Context,
  maxBytes = MAX_JSON_BODY_BYTES
): Promise<Record<string, unknown>> {
  const text = await readLimitedRequestText(c.req.raw, maxBytes);
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function parsePagination(c: Context): { limit: number; offset: number } {
  const rawLimit = Number(c.req.query('limit') || 100);
  const rawOffset = Number(c.req.query('offset') || 0);
  return {
    limit: Number.isFinite(rawLimit)
      ? Math.min(200, Math.max(1, Math.floor(rawLimit)))
      : 100,
    offset: Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function mapPackageOrderRow(row: any): PackageOrderRecord {
  const totalAmt =
    row.total_amount === null || row.total_amount === undefined
      ? null
      : Number(row.total_amount);
  const depositRequired = Number(row.deposit_required || 0);
  const paidAmount = Number(row.paid_amount || 0);
  const remainingAmount =
    row.remaining_amount !== undefined && row.remaining_amount !== null
      ? Number(row.remaining_amount)
      : totalAmt !== null
        ? Math.max(0, totalAmt - paidAmount)
        : 0;
  const depositStatus: DepositStatus =
    row.deposit_status || (depositRequired > 0 ? 'awaiting_deposit' : 'not_required');

  return {
    id: row.id,
    orderNumber: row.order_number,
    userId: row.user_id || null,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email || '',
    city: row.city,
    eventType: row.event_type || '',
    eventDate: row.event_date || '',
    eventTime: row.event_time || '',
    hallName: row.hall_name || '',
    guestCount:
      row.guest_count === null || row.guest_count === undefined
        ? null
        : Number(row.guest_count),
    packageId: row.package_id || '',
    packageName: row.package_name || '',
    packagePrice:
      row.package_price === null || row.package_price === undefined
        ? null
        : Number(row.package_price),
    packageQuantity: Number(row.package_quantity || 1),
    packageFeatures: Array.isArray(row.package_features) ? row.package_features : [],
    packageItems: Array.isArray(row.package_items) ? row.package_items : [],
    servicesItems: Array.isArray(row.services_items) ? row.services_items : [],
    totalAmount: totalAmt,
    depositRequired,
    paidAmount,
    remainingAmount,
    depositStatus,
    hasUnpricedItems: Boolean(row.has_unpriced_items),
    orderKind:
      row.order_kind === 'pricing_request'
        ? 'pricing_request'
        : Boolean(row.has_unpriced_items) && (totalAmt === null || totalAmt <= 0)
          ? 'pricing_request'
          : 'priced_order',
    paymentMethod: row.payment_method,
    paymentStatus:
      row.payment_status ||
      (depositRequired > 0
        ? 'awaiting_deposit'
        : row.payment_method === 'bank_transfer'
          ? 'pending_verification'
          : 'cash_on_agreement'),
    bankName: row.bank_name || '',
    accountHolder: row.account_holder || '',
    transferRef: row.transfer_ref || '',
    receiptPath: row.receipt_path || '',
    notes: row.notes || '',
    status: row.status,
    adminNotes: row.admin_notes || '',
    emailStatus: row.email_status || 'pending',
    emailError: row.email_error || '',
    emailSentAt: row.email_sent_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPaymentRow(row: any): PaymentRecord {
  return {
    id: row.id,
    bookingId: row.booking_id ?? null,
    packageOrderId: row.package_order_id ?? null,
    userId: row.user_id ?? null,
    method: (row.method === 'bank_transfer' ? 'bank_transfer' : 'cash') as PaymentMethod,
    paymentKind: (row.payment_kind || 'full') as PaymentKind,
    amount: Number(row.amount || 0),
    status: (row.status || 'unpaid') as PaymentStatus,
    receiptPath: row.receipt_path || '',
    bankName: row.bank_name || '',
    accountHolder: row.account_holder || '',
    transferRef: row.transfer_ref || '',
    notes: row.notes || '',
    reviewNotes: row.review_notes || '',
    verifiedBy: row.verified_by || '',
    paidAt: row.paid_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---------------------------------------------------------------------------
// SEO feeds (sitemap / product feed), privacy-preserving analytics, reviews
// ---------------------------------------------------------------------------

export const SITE_ORIGIN = 'https://artah.store';

export const STATIC_SITEMAP_PATHS = [
  '/',
  '/packages',
  '/services',
  '/events-hospitality',
  '/about',
  '/faq',
  '/contact',
  '/order',
  '/privacy-policy',
  '/terms',
  '/cancellation-policy',
  '/makkah-no-photography-weddings',
  '/jeddah-no-photography-weddings',
  '/makkah-hall-phone-inspectors',
  '/jeddah-hall-phone-inspectors',
  '/makkah-privacy-pouches',
  '/jeddah-privacy-pouches',
] as const;

export interface CatalogFeedItem {
  id: string;
  title: string;
  description: string;
  link: string;
  path: string;
  priceSar: number | null;
  imageUrl: string | null;
  updatedAt: string | null;
}

export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sitemapLastmod(updatedAt: string | null | undefined): string | null {
  if (!updatedAt) return null;
  const parsed = new Date(updatedAt);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

export function buildSitemapXml(
  entries: Array<{ path: string; updatedAt?: string | null }>
): string {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const entry of entries) {
    if (!entry.path.startsWith('/') || entry.path.startsWith('//')) continue;
    if (seen.has(entry.path)) continue;
    seen.add(entry.path);
    const lastmod = sitemapLastmod(entry.updatedAt);
    urls.push(
      `  <url><loc>${escapeXml(`${SITE_ORIGIN}${entry.path}`)}</loc>${
        lastmod ? `<lastmod>${lastmod}</lastmod>` : ''
      }</url>`
    );
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');
}

export function buildFeedXml(items: CatalogFeedItem[]): string {
  const rendered = items.map((item) => {
    const lines = [
      '    <item>',
      `      <g:id>${escapeXml(item.id)}</g:id>`,
      `      <title>${escapeXml(item.title)}</title>`,
      `      <description>${escapeXml(item.description)}</description>`,
      `      <link>${escapeXml(item.link)}</link>`,
      `      <guid isPermaLink="false">${escapeXml(item.id)}</guid>`,
    ];
    if (item.priceSar !== null && item.priceSar > 0) {
      lines.push(`      <g:price>${item.priceSar.toFixed(2)} SAR</g:price>`);
    }
    if (item.imageUrl) {
      lines.push(`      <g:image_link>${escapeXml(item.imageUrl)}</g:image_link>`);
    }
    lines.push('      <g:availability>in_stock</g:availability>');
    lines.push('    </item>');
    return lines.join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">',
    '  <channel>',
    '    <title>ارتاح ERTAH</title>',
    `    <link>${SITE_ORIGIN}/</link>`,
    '    <description>خدمات وباقات الخصوصية ومنع التصوير وتنظيم المناسبات في مكة وجدة</description>',
    '    <language>ar-SA</language>',
    ...rendered,
    '  </channel>',
    '</rss>',
    '',
  ].join('\n');
}

function sanitizeCatalogImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 1000 || /[\s\u0000-\u001F]/.test(raw)) return null;
  if (raw.startsWith('/') && !raw.startsWith('//')) return `${SITE_ORIGIN}${raw}`;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function catalogPrice(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0
    ? Math.round(parsed * 100) / 100
    : null;
}

function getSupabasePublicClient(env: RuntimeEnv): SupabaseClient | null {
  const { supabaseUrl, supabaseAnonKey } = getSupabaseCredentials(env);
  if (!supabaseUrl || !supabaseAnonKey) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Active + visible catalog for sitemap/feed. Package prices follow the same
 * bundle-pricing rule as orders (sum of discounted service lines); the raw
 * packages.price column is only used for packages without linked services.
 * Any database failure yields `fromDb: false` so callers can serve the
 * static fallback instead of an error page to crawlers.
 */
async function fetchCatalogFeedItems(
  env: RuntimeEnv
): Promise<{ items: CatalogFeedItem[]; fromDb: boolean }> {
  const client = getSupabaseAdmin(env) || getSupabasePublicClient(env);
  if (!client) return { items: [], fromDb: false };
  try {
    const [packagesRes, servicesRes, linksRes] = await Promise.all([
      client
        .from('packages')
        .select('*')
        .eq('is_active', true)
        .eq('is_visible', true)
        .order('sort_order', { ascending: true })
        .limit(1000),
      client
        .from('services')
        .select('*')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .limit(1000),
      client
        .from('package_services')
        .select('*')
        .order('sort_order', { ascending: true })
        .limit(5000),
    ]);
    if (packagesRes.error || servicesRes.error) {
      return { items: [], fromDb: false };
    }
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const services: any[] = servicesRes.data || [];
    const packages: any[] = packagesRes.data || [];
    // A failed links read must not resurrect stale raw package prices.
    const links: any[] | null = linksRes.error ? null : linksRes.data || [];
    const serviceById = new Map(services.map((svc) => [String(svc.id), svc]));

    const packageItems: CatalogFeedItem[] = packages
      .filter((pkg) => String(pkg.id || '').trim() && String(pkg.name || '').trim())
      .map((pkg) => {
        const id = String(pkg.id).trim().slice(0, 100);
        const pkgLinks =
          links === null ? null : links.filter((ps) => ps.package_id === pkg.id);
        let priceSar: number | null = null;
        if (pkgLinks === null) {
          priceSar = null;
        } else if (pkgLinks.length === 0) {
          priceSar = catalogPrice(pkg.price);
        } else {
          const bundle = calculateBundlePricing(
            pkgLinks.map((ps) => {
              const svc = serviceById.get(String(ps.service_id));
              return {
                serviceId: String(ps.service_id),
                name: svc?.name || String(ps.service_id),
                quantity: Number(ps.quantity || 1),
                standaloneUnitPrice: svc ? catalogPrice(svc.price) : null,
                bundleUnitPriceOverride:
                  ps.bundle_unit_price === null || ps.bundle_unit_price === undefined
                    ? null
                    : Number(ps.bundle_unit_price),
                note: ps.note || '',
              };
            }),
            pkg.bundle_discount_percent || 0
          );
          priceSar =
            bundle.isPriced && bundle.bundleTotal !== null
              ? catalogPrice(bundle.bundleTotal)
              : null;
        }
        const title = String(pkg.name).trim().slice(0, 200);
        const path = `/packages/${encodeURIComponent(id)}`;
        return {
          id: `package-${id}`,
          title,
          description:
            String(pkg.description || '').trim().slice(0, 1000) || title,
          link: `${SITE_ORIGIN}${path}`,
          path,
          priceSar,
          imageUrl: sanitizeCatalogImageUrl(pkg.image_url),
          updatedAt: typeof pkg.updated_at === 'string' ? pkg.updated_at : null,
        };
      });

    const serviceItems: CatalogFeedItem[] = services
      .filter((svc) => String(svc.id || '').trim() && String(svc.name || '').trim())
      .map((svc) => {
        const id = String(svc.id).trim().slice(0, 100);
        const title = String(svc.name).trim().slice(0, 200);
        const path = `/services/${encodeURIComponent(id)}`;
        return {
          id: `service-${id}`,
          title,
          description:
            String(svc.description || '').trim().slice(0, 1000) || title,
          link: `${SITE_ORIGIN}${path}`,
          path,
          priceSar: catalogPrice(svc.price),
          imageUrl: sanitizeCatalogImageUrl(svc.image_url),
          updatedAt: typeof svc.updated_at === 'string' ? svc.updated_at : null,
        };
      });
    /* eslint-enable @typescript-eslint/no-explicit-any */
    return { items: [...packageItems, ...serviceItems], fromDb: true };
  } catch {
    return { items: [], fromDb: false };
  }
}

/**
 * Strict internal-path validation for page views: path only, never a query
 * string, fragment, absolute/protocol-relative URL, or traversal segment.
 */
export function normalizePageViewPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 512) return null;
  if (!raw.startsWith('/') || raw.startsWith('//')) return null;
  if (/[?#\\\s\u0000-\u001F\u007F]/.test(raw)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (
    decoded.startsWith('//') ||
    /[?#\\\u0000-\u001F\u007F]/.test(decoded) ||
    decoded.split('/').some((segment) => segment === '..' || segment === '.')
  ) {
    return null;
  }
  return raw.length > 1 ? raw.replace(/\/+$/, '') || '/' : raw;
}

const UNTRACKED_PATH_PREFIXES = [
  '/admin',
  '/account',
  '/checkout',
  '/api',
  '/login',
  '/register',
] as const;

export function isTrackablePageViewPath(path: string): boolean {
  return !UNTRACKED_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`)
  );
}

/** Host only — never the full referrer URL, path, or query. */
export function extractReferrerHost(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 2048) return null;
  let host = '';
  try {
    host = new URL(raw).hostname;
  } catch {
    host = raw.split(/[/?#]/)[0].split(':')[0];
  }
  host = host.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > 253) return null;
  if (host === 'artah.store' || host === 'www.artah.store') return null;
  if (/^\d+(\.\d+){3}$/.test(host)) return null;
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) {
    return null;
  }
  return host;
}

export interface ValidReviewInput {
  customerName: string;
  city: 'makkah' | 'jeddah';
  eventType: string;
  rating: number;
  comment: string;
}

export function validateReviewInput(
  body: Record<string, unknown>
): { ok: true; value: ValidReviewInput } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  if (String(body.companyWebsite || '').trim() !== '') {
    return fail('تم رفض الطلب للاشتباه في إرسال آلي.');
  }
  const rawName = body.customerName ?? body.customer_name ?? body.name;
  const rawEventType = body.eventType ?? body.event_type;
  const rawComment = body.comment;
  if (
    typeof rawName !== 'string' ||
    typeof rawEventType !== 'string' ||
    typeof rawComment !== 'string' ||
    typeof body.city !== 'string'
  ) {
    return fail('بيانات التقييم غير مكتملة.');
  }
  const customerName = rawName.replace(/\s+/g, ' ').trim();
  const eventType = rawEventType.replace(/\s+/g, ' ').trim();
  const comment = rawComment.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const city = body.city.trim();

  const rawRating = body.rating;
  const rating =
    typeof rawRating === 'number'
      ? rawRating
      : typeof rawRating === 'string' && /^\d+$/.test(rawRating.trim())
        ? Number(rawRating.trim())
        : NaN;

  if (
    customerName.length < 2 ||
    customerName.length > 80 ||
    !/\p{L}/u.test(customerName) ||
    /[<>\u0000-\u001F\u007F]/.test(customerName)
  ) {
    return fail('يرجى إدخال اسم صحيح.');
  }
  if (city !== 'makkah' && city !== 'jeddah') {
    return fail('المدينة يجب أن تكون مكة أو جدة.');
  }
  if (
    eventType.length < 2 ||
    eventType.length > 60 ||
    /[<>\u0000-\u001F\u007F]/.test(eventType)
  ) {
    return fail('يرجى إدخال نوع مناسبة صحيح.');
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return fail('التقييم يجب أن يكون رقماً صحيحاً من 1 إلى 5.');
  }
  if (
    comment.length < 3 ||
    comment.length > 1000 ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(comment)
  ) {
    return fail('يرجى كتابة تعليق بين 3 و1000 حرف.');
  }
  if (/(https?:\/\/|www\.)/i.test(`${customerName} ${eventType} ${comment}`)) {
    return fail('لا يُسمح بإضافة روابط في التقييم.');
  }
  return { ok: true, value: { customerName, city, eventType, rating, comment } };
}

/** Start of the Asia/Riyadh calendar day (UTC+3, no DST), `daysAgo` back. */
export function startOfRiyadhDay(now: Date, daysAgo = 0): Date {
  const shifted = new Date(now.getTime() + 3 * 60 * 60 * 1000);
  const startUtcMs =
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate() - daysAgo
    ) -
    3 * 60 * 60 * 1000;
  return new Date(startUtcMs);
}

export function aggregateTopPages(
  rows: Array<{ path?: unknown }>,
  limit = 10
): Array<{ path: string; views: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (typeof row.path !== 'string' || !row.path) continue;
    counts.set(row.path, (counts.get(row.path) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([path, views]) => ({ path, views }))
    .sort((a, b) => b.views - a.views || a.path.localeCompare(b.path))
    .slice(0, Math.max(1, limit));
}

export function createApiApp(options: ApiAppOptions = {}) {
  const app = new Hono();
  const { smtpAdapter, defaultPort = 3000 } = options;
  app.onError((_err, c) => {
    for (const [name, value] of Object.entries(apiSecurityHeaders())) {
      c.header(name, value);
    }
    return c.json({ error: 'حدث خطأ داخلي. حاول مرة أخرى لاحقاً.' }, 500);
  });

  app.use('/api/*', async (c, next) => {
    const env = getEnv(c);
    const method = c.req.method.toUpperCase();
    const path = new URL(c.req.url).pathname;
    const declaredHeader = c.req.header('content-length');
    const declaredLength = Number(declaredHeader || 0);
    const earlyError = (message: string, status: 403 | 413) => {
      for (const [name, value] of Object.entries(apiSecurityHeaders())) {
        c.header(name, value);
      }
      return c.json({ error: message }, status);
    };
    if (
      declaredHeader !== undefined &&
      (!/^\d+$/.test(declaredHeader.trim()) || declaredLength > MAX_API_BODY_BYTES)
    ) {
      return earlyError('حجم الطلب أكبر من الحد المسموح.', 413);
    }
    if (
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) &&
      path !== '/api/webhooks/resend' &&
      !isAllowedRequestOrigin({
        origin: c.req.header('origin'),
        requestUrl: c.req.url,
        appUrl: env.APP_URL,
      })
    ) {
      return earlyError('مصدر الطلب غير مصرح به.', 403);
    }
    await next();
    for (const [name, value] of Object.entries(apiSecurityHeaders())) {
      c.header(name, value);
    }
    if (new URL(c.req.url).protocol === 'https:') {
      c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
  });

  async function enforceRateLimit(
    c: Context,
    admin: SupabaseClient | null,
    bucket: string,
    key: string,
    limit: number,
    windowSeconds = 3600
  ): Promise<Response | null> {
    if (!admin) {
      return c.json({ error: 'إعدادات الخادم غير مكتملة.' }, 503);
    }
    const keyHash = await sha256Hex(`${bucket}:${key}`);
    const { data, error } = await admin.rpc('check_security_rate_limit', {
      p_bucket: bucket,
      p_key_hash: keyHash,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error || !data) {
      return c.json(
        { error: 'تعذر التحقق من حد الطلبات حالياً. حاول بعد قليل.' },
        503
      );
    }
    if (data.allowed === false) {
      c.header('Retry-After', String(windowSeconds));
      return c.json(
        { error: 'تم تجاوز الحد المسموح للطلبات. حاول لاحقاً.' },
        429
      );
    }
    return null;
  }

  async function dispatchOrderEmail(
    admin: SupabaseClient,
    order: PackageOrderRecord,
    appOrigin: string,
    env: RuntimeEnv,
    dispatchOptions?: { allowDuplicate?: boolean; existingLogId?: string; retryCount?: number }
  ): Promise<{
    emailStatus: 'sent' | 'failed' | 'disabled';
    emailError: string;
    messageId?: string;
    skippedDuplicate?: boolean;
  }> {
    const cfg = await resolveEmailConfig(admin, env);
    if (!cfg.notificationsEnabled || !cfg.notificationPreferences.newOrder) {
      await admin
        .from('package_orders')
        .update({ email_status: 'disabled', email_error: '' })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'disabled',
        errorMessage: '',
      });
      return { emailStatus: 'disabled', emailError: '' };
    }

    // Idempotency guard: prevent duplicate emails for the same order if already sending/accepted/delivered
    if (!dispatchOptions?.allowDuplicate && !dispatchOptions?.existingLogId) {
      const { data: existingDelivered } = await admin
        .from('email_notifications')
        .select('id, status, provider_message_id, updated_at, created_at')
        .eq('order_id', order.id)
        .eq('notification_type', 'new_order')
        .in('status', ['sending', 'accepted', 'delivered', 'sent'])
        .limit(1)
        .maybeSingle();

      if (existingDelivered) {
        const lastTouched = Date.parse(
          String(existingDelivered.updated_at || existingDelivered.created_at || '')
        );
        const staleSending =
          existingDelivered.status === 'sending' &&
          Number.isFinite(lastTouched) &&
          Date.now() - lastTouched > 10 * 60 * 1000;
        if (!staleSending) {
          return {
            emailStatus: 'sent',
            emailError: '',
            messageId: String(existingDelivered.provider_message_id || ''),
            skippedDuplicate: true,
          };
        }
        // Recover a crashed claim through the normal retry claim path.
        dispatchOptions = {
          ...dispatchOptions,
          existingLogId: String(existingDelivered.id),
          retryCount: 1,
        };
      }
    }

    const adminUrl = `${appOrigin}/admin/orders?order=${encodeURIComponent(order.orderNumber)}`;
    const logId =
      dispatchOptions?.existingLogId ||
      `eml-${crypto.randomUUID()}`;

    if (dispatchOptions?.existingLogId) {
      const { data: claimedRetry, error: claimErr } = await admin
        .from('email_notifications')
        .update({
          status: 'sending',
          retry_count: dispatchOptions?.retryCount || 0,
          error_message: '',
          provider: cfg.provider,
          recipient_email: cfg.recipientEmail,
        })
        .eq('id', dispatchOptions.existingLogId)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (claimErr?.code === '23505' || (!claimErr && !claimedRetry)) {
        return {
          emailStatus: 'sent',
          emailError: '',
          skippedDuplicate: true,
        };
      }
      if (claimErr) {
        return {
          emailStatus: 'failed',
          emailError: safePublicError(claimErr, 'تعذر إرسال البريد الإلكتروني'),
        };
      }
    } else {
      const { error: lockErr } = await admin.from('email_notifications').insert({
        id: logId,
        order_id: order.id,
        order_number: order.orderNumber,
        notification_type: 'new_order',
        recipient_email: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'sending',
        retry_count: dispatchOptions?.retryCount || 0,
        error_message: '',
        idempotency_key: dispatchOptions?.allowDuplicate
          ? `new_order:${order.id}:${logId}`
          : `new_order:${order.id}`,
      });
      if (lockErr) {
        if (lockErr.code === '23505') {
          return {
            emailStatus: 'sent',
            emailError: '',
            skippedDuplicate: true,
          };
        }
        return {
          emailStatus: 'failed',
          emailError: safePublicError(lockErr, 'تعذر إرسال البريد الإلكتروني'),
        };
      }
    }

    try {
      const sendRes = await sendEmailMessage(
        cfg,
        {
          to: cfg.recipientEmail,
          subject: NEW_ORDER_EMAIL_SUBJECT,
          html: buildNewOrderEmailHtml(order, adminUrl),
          text: buildNewOrderEmailText(order, adminUrl),
          order,
          claimedLogId: logId,
          adminUrl,
          edgeFunctionName: 'send-new-order-email',
        },
        env,
        smtpAdapter
      );
      const sentAt = new Date().toISOString();
      await admin
        .from('package_orders')
        .update({
          email_status: 'sent',
          email_error: '',
          email_sent_at: sentAt,
        })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        id: logId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'accepted',
        providerMessageId: sendRes.messageId || '',
        retryCount: dispatchOptions?.retryCount || 0,
        errorMessage: '',
        sentAt,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'connected',
        lastSentAt: sentAt,
        lastSentMessageId: sendRes.messageId || '',
        lastSentSubject: NEW_ORDER_EMAIL_SUBJECT,
        lastSentRecipient: cfg.recipientEmail,
        lastDeliveryStatus: 'accepted',
        lastError: '',
      });
      return { emailStatus: 'sent', emailError: '', messageId: sendRes.messageId || '' };
    } catch (err) {
      const errMsg = safePublicError(err, 'تعذر إرسال البريد الإلكتروني');
      await admin
        .from('package_orders')
        .update({ email_status: 'failed', email_error: errMsg.slice(0, 500) })
        .eq('id', order.id);
      await recordEmailNotification(admin, {
        id: logId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        notificationType: 'new_order',
        recipientEmail: cfg.recipientEmail,
        subject: NEW_ORDER_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'failed',
        retryCount: dispatchOptions?.retryCount || 0,
        errorMessage: errMsg,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        lastError: errMsg,
        lastDeliveryStatus: 'failed',
      });
      if (cfg.notificationPreferences.emailFailed) {
        try {
          const { data: adminRoleRow } = await admin
            .from('admin_roles')
            .select('uid')
            .eq('active', true)
            .limit(1)
            .maybeSingle();
          if (adminRoleRow?.uid) {
            await admin.from('notifications').insert({
              id: `ntf-${randomHex(16)}`,
              target_role: 'admin',
              user_id: adminRoleRow.uid,
              created_by: 'system',
              title: `فشل إرسال إشعار الطلب (${order.orderNumber})`,
              message: errMsg.slice(0, 400),
              type: 'email_failed',
              related_booking_id: order.id,
              is_read: false,
            });
          }
        } catch {
          // Non-critical alert
        }
      }
      return { emailStatus: 'failed', emailError: errMsg };
    }
  }

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.get('/api/public-config', (c) => {
    const env = getEnv(c);
    const { supabaseUrl, supabaseAnonKey } = getSupabaseCredentials(env);
    return c.json({
      configured: Boolean(supabaseUrl && supabaseAnonKey),
      supabaseUrl,
      supabaseAnonKey,
    });
  });

  // Dynamic sitemap: static pages + active/visible catalog. Falls back to
  // the static list (shorter cache) when the database is unavailable.
  app.get('/sitemap.xml', async (c) => {
    const env = getEnv(c);
    const { items, fromDb } = await fetchCatalogFeedItems(env);
    const xml = buildSitemapXml([
      ...STATIC_SITEMAP_PATHS.map((path) => ({ path })),
      ...items.map((item) => ({ path: item.path, updatedAt: item.updatedAt })),
    ]);
    return c.body(xml, 200, {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': `public, max-age=${fromDb ? 3600 : 300}`,
      'X-Content-Type-Options': 'nosniff',
    });
  });

  // Simplified RSS / Google Merchant style feed of services and packages.
  app.get('/feed.xml', async (c) => {
    const env = getEnv(c);
    const { items, fromDb } = await fetchCatalogFeedItems(env);
    return c.body(buildFeedXml(items), 200, {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': `public, max-age=${fromDb ? 3600 : 300}`,
      'X-Content-Type-Options': 'nosniff',
    });
  });

  // Privacy-preserving page view: internal path + referrer host only.
  // No IP, user agent, user id, or query string is ever stored.
  app.post('/api/analytics/pageview', async (c) => {
    try {
      const body = await readJsonBody(c, 16_384);
      const path = normalizePageViewPath(body.path);
      if (!path) {
        return c.json({ error: 'مسار الصفحة غير صالح.' }, 400);
      }
      // Private/auth areas are silently not tracked.
      if (!isTrackablePageViewPath(path)) {
        return c.body(null, 204);
      }
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      const limited = await enforceRateLimit(
        c,
        admin,
        'analytics_pageview_ip',
        getClientIp(c),
        300
      );
      if (limited) return limited;
      if (!admin) {
        return c.json({ error: 'إعدادات الخادم غير مكتملة.' }, 503);
      }
      const { error } = await admin.from('page_views').insert({
        path,
        referrer_host: extractReferrerHost(body.referrer ?? body.referrerHost),
      });
      if (error) {
        return c.json({ error: 'تعذر تسجيل المشاهدة حالياً.' }, 503);
      }
      return c.body(null, 204);
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر تسجيل المشاهدة حالياً.') },
        400
      );
    }
  });

  // Privacy-preserving conversion funnel event: name + internal path only.
  app.post('/api/analytics/event', async (c) => {
    try {
      const body = await readJsonBody(c, 16_384);
      const event = String(body.event || '');
      if (!['package_view', 'order_start', 'order_complete'].includes(event)) {
        return c.json({ error: 'حدث غير صالح.' }, 400);
      }
      const path = normalizePageViewPath(body.path);
      if (!path || !isTrackablePageViewPath(path)) return c.body(null, 204);
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      const limited = await enforceRateLimit(c, admin, 'analytics_event_ip', getClientIp(c), 300);
      if (limited) return limited;
      if (!admin) return c.json({ error: 'إعدادات الخادم غير مكتملة.' }, 503);
      const { error } = await admin.from('conversion_events').insert({ event, path });
      if (error) return c.json({ error: 'تعذر تسجيل الحدث حالياً.' }, 503);
      return c.body(null, 204);
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تسجيل الحدث حالياً.') }, 400);
    }
  });

  // Admin analytics summary (staff and above), Asia/Riyadh calendar days.
  app.get('/api/admin/analytics', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'staff'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const now = new Date();
      const todayStart = startOfRiyadhDay(now);
      const weekStart = startOfRiyadhDay(now, 6);
      const TOP_PAGES_ROW_CAP = 20_000;
      const [todayRes, weekRes, rowsRes, funnelRes] = await Promise.all([
        admin
          .from('page_views')
          .select('*', { count: 'exact', head: true })
          .gte('created_at', todayStart.toISOString()),
        admin
          .from('page_views')
          .select('*', { count: 'exact', head: true })
          .gte('created_at', weekStart.toISOString()),
        admin
          .from('page_views')
          .select('path')
          .gte('created_at', weekStart.toISOString())
          .order('created_at', { ascending: false })
          .limit(TOP_PAGES_ROW_CAP),
        admin
          .from('conversion_events')
          .select('event')
          .gte('created_at', weekStart.toISOString())
          .limit(TOP_PAGES_ROW_CAP),
      ]);
      if (todayRes.error || weekRes.error || rowsRes.error) {
        return c.json({ error: 'تعذر تحميل إحصائيات الزيارات حالياً.' }, 503);
      }
      const rows = rowsRes.data || [];
      return c.json({
        viewsToday: todayRes.count ?? 0,
        viewsLast7Days: weekRes.count ?? 0,
        topPages: aggregateTopPages(rows, 10),
        topPagesTruncated: rows.length >= TOP_PAGES_ROW_CAP,
        funnelLast7Days: {
          packageView: (funnelRes.data || []).filter((r: { event: string }) => r.event === 'package_view').length,
          orderStart: (funnelRes.data || []).filter((r: { event: string }) => r.event === 'order_start').length,
          orderComplete: (funnelRes.data || []).filter((r: { event: string }) => r.event === 'order_complete').length,
        },
        timezone: 'Asia/Riyadh',
        generatedAt: now.toISOString(),
      });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر تحميل إحصائيات الزيارات') },
        500
      );
    }
  });

  // Public review submission. Always stored unapproved for moderation;
  // there is no public insert policy on reviews, only this server path.
  app.post('/api/reviews', async (c) => {
    try {
      const body = await readJsonBody(c, 16_384);
      const validated = validateReviewInput(body);
      if (validated.ok === false) {
        return c.json({ error: validated.error }, 400);
      }
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      const limited = await enforceRateLimit(
        c,
        admin,
        'reviews_submit_ip',
        getClientIp(c),
        5
      );
      if (limited) return limited;
      if (!admin) {
        return c.json({ error: 'إعدادات الخادم غير مكتملة.' }, 503);
      }
      const reviewId = `rev_${randomHex(16)}`;
      const { error } = await admin.from('reviews').insert({
        id: reviewId,
        customer_name: validated.value.customerName,
        city: validated.value.city,
        event_type: validated.value.eventType,
        rating: validated.value.rating,
        comment: validated.value.comment,
        is_approved: false,
      });
      if (error) {
        return c.json({ error: 'تعذر إرسال التقييم حالياً. حاول لاحقاً.' }, 503);
      }
      return c.json(
        {
          ok: true,
          id: reviewId,
          isApproved: false,
          message: 'شكراً لك، سيظهر تقييمك بعد مراجعته.',
        },
        201
      );
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر إرسال التقييم حالياً.') },
        400
      );
    }
  });

  // Server-backed receipt upload to private Supabase Storage bucket
  app.post('/api/upload-receipt', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لرفع إيصال التحويل.' }, 401);
      }

      const body = await readJsonBody(c, MAX_UPLOAD_JSON_BODY_BYTES);
      const { bookingId, paymentId, bankName, accountHolder, transferRef, receiptDataUrl } = body;

      if (!bookingId || !paymentId || !receiptDataUrl) {
        return c.json({ error: 'بيانات إيصال التحويل غير مكتملة.' }, 400);
      }

      const cleanBookingId = String(bookingId).trim();
      const cleanPaymentId = String(paymentId).trim();
      if (
        cleanBookingId.length > 100 ||
        cleanPaymentId.length > 100 ||
        String(bankName || '').trim().length < 2 ||
        String(accountHolder || '').trim().length < 2 ||
        String(bankName || '').length > 120 ||
        String(accountHolder || '').length > 120 ||
        String(transferRef || '').length > 120
      ) {
        return c.json({ error: 'بيانات إيصال التحويل غير صالحة.' }, 400);
      }

      const admin = getSupabaseAdmin(env);
      const userClient = getSupabaseUserClient(env, auth.token);
      if (!admin || !userClient) {
        return c.json({ error: 'لم تكتمل إعدادات Supabase في الخادم بعد.' }, 503);
      }
      const limited = await enforceRateLimit(
        c,
        admin,
        'upload_receipt_user',
        auth.user.id,
        10
      );
      if (limited) return limited;
      const ipLimited = await enforceRateLimit(
        c,
        admin,
        'upload_receipt_ip',
        getClientIp(c),
        30
      );
      if (ipLimited) return ipLimited;

      const [{ data: bookingRow }, { data: paymentRow }] = await Promise.all([
        admin
          .from('bookings')
          .select('id,user_id,status,payment_method,payment_status')
          .eq('id', cleanBookingId)
          .maybeSingle(),
        admin
          .from('payments')
          .select('id,booking_id,user_id,method,status')
          .eq('id', cleanPaymentId)
          .maybeSingle(),
      ]);
      if (
        !bookingRow ||
        bookingRow.user_id !== auth.user.id ||
        bookingRow.status === 'cancelled' ||
        bookingRow.payment_method !== 'bank_transfer' ||
        !['unpaid', 'awaiting_deposit', 'rejected'].includes(bookingRow.payment_status) ||
        !paymentRow ||
        paymentRow.booking_id !== cleanBookingId ||
        paymentRow.user_id !== auth.user.id ||
        paymentRow.method !== 'bank_transfer' ||
        !['unpaid', 'rejected'].includes(paymentRow.status)
      ) {
        return c.json({ error: 'الحجز أو سجل الدفع لا يسمح برفع إيصال جديد.' }, 403);
      }

      const { mime, bytes } = parseDataUrl(String(receiptDataUrl));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${auth.user.id}/${cleanBookingId}-${Date.now()}.${ext}`;
      const storageClient = admin;

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-receipts')
        .upload(storagePath, bytes, { contentType: mime, upsert: false });

      if (uploadErr) {
        return c.json({ error: safePublicError(uploadErr, 'تعذر إتمام الطلب.') }, 400);
      }

      const { data: transferId, error: rpcErr } = await userClient.rpc('submit_ertah_transfer', {
        p_booking_id: cleanBookingId,
        p_payment_id: cleanPaymentId,
        p_bank_name: String(bankName || '').trim(),
        p_account_holder: String(accountHolder || '').trim(),
        p_transfer_ref: String(transferRef || '').trim(),
        p_receipt_path: storagePath,
      });

      if (rpcErr) {
        await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
        return c.json({ error: safePublicError(rpcErr, 'تعذر إتمام الطلب.') }, 400);
      }

      return c.json({ transferId, storagePath });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر رفع الإيصال') }, 400);
    }
  });

  // Admin-only public media upload (packages, services, hero)
  app.post('/api/upload-media', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة لرفع الصور.' }, 403);
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const limited = await enforceRateLimit(c, admin, 'upload_media', auth.user.id, 60);
      if (limited) return limited;

      const body = await readJsonBody(c, MAX_UPLOAD_JSON_BODY_BYTES);
      const { folder, dataUrl } = body;
      const allowedFolders = new Set(['catalog', 'packages', 'services', 'hero', 'banners', 'logo']);
      const safeFolder = allowedFolders.has(String(folder || 'catalog'))
        ? String(folder || 'catalog')
        : 'catalog';
      const { mime, bytes } = parseDataUrl(String(dataUrl || ''));
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const storagePath = `${safeFolder}/${Date.now()}-${crypto.randomUUID()}.${ext}`;
      const storageClient = admin;

      const { error: uploadErr } = await storageClient.storage
        .from('ertah-media')
        .upload(storagePath, bytes, { contentType: mime, upsert: false });

      if (uploadErr) {
        return c.json({ error: safePublicError(uploadErr, 'تعذر إتمام الطلب.') }, 400);
      }

      const { data: urlData } = storageClient.storage
        .from('ertah-media')
        .getPublicUrl(storagePath);

      return c.json({ publicUrl: urlData.publicUrl, path: storagePath });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'فشل رفع الصورة') }, 400);
    }
  });

  // Admin-only signed URL for private bank transfer receipts
  app.post('/api/admin/signed-receipt-url', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const limited = await enforceRateLimit(
        c,
        admin,
        'signed_receipt_url',
        auth.user.id,
        120
      );
      if (limited) return limited;

      const body = await readJsonBody(c);
      const receiptPath = String(body.path || '').trim();
      if (
        !receiptPath ||
        receiptPath.length > 300 ||
        receiptPath.startsWith('/') ||
        receiptPath.includes('..') ||
        receiptPath.includes('\\') ||
        /^(data:|https?:)/i.test(receiptPath) ||
        !/\.(jpe?g|png|webp)$/i.test(receiptPath)
      ) {
        return c.json({ error: 'مسار الإيصال غير صالح.' }, 400);
      }
      const [paymentRef, orderRef, transferRef] = await Promise.all([
        admin.from('payments').select('id').eq('receipt_path', receiptPath).limit(1).maybeSingle(),
        admin
          .from('package_orders')
          .select('id')
          .eq('receipt_path', receiptPath)
          .limit(1)
          .maybeSingle(),
        admin
          .from('bank_transfers')
          .select('id')
          .eq('receipt_path', receiptPath)
          .limit(1)
          .maybeSingle(),
      ]);
      const referencedId =
        paymentRef.data?.id || orderRef.data?.id || transferRef.data?.id || '';
      if (!referencedId) {
        return c.json({ error: 'الإيصال غير مرتبط بسجل دفع معروف.' }, 404);
      }
      const client = admin;

      const { data, error } = await client.storage
        .from('ertah-receipts')
        .createSignedUrl(receiptPath, 60 * 5);
      if (!error) {
        await admin.from('audit_logs').insert({
          id: `log-${randomHex(16)}`,
          actor_uid: auth.user.id,
          actor_email: auth.user.email || 'admin',
          action: 'view_receipt',
          entity_type: 'receipt',
          entity_id: String(referencedId),
          details: 'signed receipt URL issued',
        });
      }

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      return c.json({ url: data.signedUrl });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر إنشاء رابط المعاينة') },
        500
      );
    }
  });

  // Admin-only role assignment
  app.post('/api/admin/assign-role', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      const caller = auth ? await resolveAdminCaller(env, auth.user) : null;
      if (!auth || !hasAdminRole(caller?.role, 'super_admin')) {
        return c.json({ error: 'إدارة صلاحيات المشرفين متاحة للمدير الأعلى فقط.' }, 403);
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات الخادم غير مكتملة.' }, 503);
      }
      const limited = await enforceRateLimit(c, admin, 'assign_role', auth.user.id, 20);
      if (limited) return limited;

      const body = await readJsonBody(c);
      const { uid, email, role } = body;
      const cleanRole = normalizeAdminRole(role);
      if (!cleanRole) {
        return c.json({ error: 'دور الإدارة غير صالح.' }, 400);
      }
      const targetActive = body.active !== undefined ? Boolean(body.active) : true;
      let targetUid = String(uid || '').trim();
      const targetEmail = String(email || '').trim().toLowerCase();

      if (!targetUid && targetEmail) {
        let found: { id: string; email?: string } | undefined;
        for (let page = 1; page <= 20 && !found; page++) {
          const { data: usersList, error: listErr } = await admin.auth.admin.listUsers({
            page,
            perPage: 1000,
          });
          if (listErr) {
            return c.json({ error: 'تعذر البحث عن المستخدم.' }, 500);
          }
          found = (usersList?.users || []).find(
            (u: { id: string; email?: string }) =>
              (u.email || '').toLowerCase() === targetEmail
          );
          if (!usersList?.users?.length || usersList.users.length < 1000) break;
        }
        if (!found) {
          return c.json({ error: 'لم يتم العثور على مستخدم مسجل بهذا البريد الإلكتروني.' }, 404);
        }
        targetUid = found.id;
      }

      if (!targetUid) {
        return c.json({ error: 'يرجى تحديد UID المستخدم أو بريده الإلكتروني.' }, 400);
      }

      const { data: targetUserData, error: targetUserErr } =
        await admin.auth.admin.getUserById(targetUid);
      if (targetUserErr || !targetUserData?.user) {
        return c.json({ error: 'المستخدم المستهدف غير موجود.' }, 404);
      }
      if (!targetUserData.user.email || !targetUserData.user.email_confirmed_at) {
        return c.json(
          { error: 'يجب أن يؤكد المستخدم بريده الإلكتروني قبل منحه صلاحية إدارة.' },
          409
        );
      }
      const resolvedTargetEmail = targetUserData.user.email.toLowerCase();
      if (resolvedTargetEmail === ROOT_ADMIN_EMAIL && !caller?.isRoot) {
        return c.json({ error: 'لا يمكن تعديل صلاحية حساب المالك.' }, 403);
      }

      const assignment = canAssignAdminRole({
        actorRole: caller?.role ?? null,
        actorIsRoot: Boolean(caller?.isRoot),
        actorUid: auth.user.id,
        targetUid,
        targetRole: cleanRole,
        targetActive,
      });
      if (assignment.allowed === false) {
        return c.json({ error: assignment.reason }, 403);
      }

      const { data: existingRole } = await admin
        .from('admin_roles')
        .select('role, active, email')
        .eq('uid', targetUid)
        .maybeSingle();

      if (
        existingRole?.active &&
        existingRole.role === 'super_admin' &&
        (!targetActive || cleanRole !== 'super_admin')
      ) {
        const { count: activeSuperAdmins, error: countError } = await admin
          .from('admin_roles')
          .select('uid', { count: 'exact', head: true })
          .eq('role', 'super_admin')
          .eq('active', true);
        if (countError) {
          return c.json({ error: 'تعذر التحقق من عدد المديرين الأعلى.' }, 500);
        }
        if ((activeSuperAdmins ?? 0) <= 1 && !caller?.isRoot) {
          return c.json(
            { error: 'لا يمكن إزالة آخر مدير أعلى نشط.' },
            409
          );
        }
      }

      const { error } = await admin.from('admin_roles').upsert({
        uid: targetUid,
        email: resolvedTargetEmail,
        name: String(body.name || '').trim().slice(0, 120),
        role: cleanRole,
        active: targetActive,
      });

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${crypto.randomUUID()}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'assign_admin_role',
        entity_type: 'admin_role',
        entity_id: targetUid,
        details: `${existingRole?.role || 'none'} -> ${cleanRole}; active=${targetActive} (${resolvedTargetEmail || existingRole?.email || ''})`,
      });

      return c.json({ ok: true, uid: targetUid });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر منح الصلاحية') }, 500);
    }
  });

  // Create new package/service order in Supabase & trigger email notification on server
  app.post('/api/orders', async (c) => {
    try {
      const env = getEnv(c);
      const body = await readJsonBody(c, MAX_UPLOAD_JSON_BODY_BYTES);
      if (String(body.companyWebsite || '').trim() !== '') {
        return c.json({ error: 'تم رفض الطلب للاشتباه في إرسال آلي.' }, 400);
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
      const durationHours = Math.max(1, Math.min(24, Number(body.durationHours) || 6));
      const paymentMethod = String(body.paymentMethod || '').trim();
      const notes = String(body.notes || '').trim().slice(0, 2000);
      const packageId = String(body.packageId || '').trim().slice(0, 80);
      const rawPackageQuantity = Number(body.packageQuantity ?? 1);
      if (!Number.isFinite(rawPackageQuantity) || rawPackageQuantity < 1 || rawPackageQuantity > 20) {
        return c.json({ error: 'كمية الباقة غير صحيحة.' }, 400);
      }
      const packageQuantity = Math.floor(rawPackageQuantity);
      const rawServices = Array.isArray(body.services) ? body.services.slice(0, 30) : [];
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' && body.receiptDataUrl.trim()
          ? body.receiptDataUrl.trim()
          : '';

      if (!customerName || customerName.length < 2) {
        return c.json({ error: 'يرجى إدخال الاسم الكامل.' }, 400);
      }
      const phoneDigits = customerPhone.replace(/\D/g, '');
      if (phoneDigits.length < 8 || phoneDigits.length > 15) {
        return c.json({ error: 'يرجى إدخال رقم جوال صحيح للتواصل.' }, 400);
      }
      if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
        return c.json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' }, 400);
      }
      if (city !== 'makkah' && city !== 'jeddah') {
        return c.json({ error: 'الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.' }, 400);
      }
      if (paymentMethod !== 'cash' && paymentMethod !== 'bank_transfer') {
        return c.json({ error: 'طريقة الدفع يجب أن تكون كاش أو تحويل بنكي فقط.' }, 400);
      }
      if (!packageId && rawServices.length === 0) {
        return c.json({ error: 'يرجى اختيار باقة أو خدمة واحدة على الأقل.' }, 400);
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      if (eventDate) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
          return c.json({ error: 'صيغة تاريخ المناسبة غير صحيحة.' }, 400);
        }
        const parsedDate = new Date(`${eventDate}T00:00:00Z`);
        if (
          Number.isNaN(parsedDate.getTime()) ||
          parsedDate.toISOString().slice(0, 10) !== eventDate
        ) {
          return c.json({ error: 'تاريخ المناسبة غير صحيح.' }, 400);
        }
        if (eventDate < todayIso) {
          return c.json({ error: 'لا يمكن اختيار تاريخ سابق لتاريخ اليوم.' }, 400);
        }
      }
      if (eventTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(eventTime)) {
        return c.json({ error: 'صيغة وقت المناسبة غير صحيحة.' }, 400);
      }

      // Validate optional receipt image BEFORE calling Supabase
      let parsedReceipt: { mime: string; bytes: Uint8Array } | null = null;
      if (paymentMethod === 'bank_transfer' && receiptDataUrl) {
        try {
          parsedReceipt = parseDataUrl(receiptDataUrl);
        } catch (err) {
          return c.json(
            {
              error: safePublicError(err, 'صيغة إيصال التحويل غير صالحة.'),
            },
            400
          );
        }
      }

      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json(
          {
            error:
              'قاعدة بيانات Supabase غير مهيأة على الخادم بعد (SUPABASE_URL و SUPABASE_SERVICE_ROLE_KEY).',
          },
          503
        );
      }

      // Lookup canonical prices, deposit config & checkout requirements from Supabase catalog ONLY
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
          .select('deposit_enabled, deposit_type, deposit_value, seasonal_offer, deposit_reminder_days, tax_percent, transport_fee_makkah, transport_fee_jeddah, quote_validity_days, custom_bundle_discount_percent, pricing_adjustments')
          .eq('id', 'main')
          .maybeSingle(),
      ]);

      if (packagesErr || servicesErr || pkgServicesErr || storeErr) {
        return c.json(
          { error: 'تعذر قراءة بيانات الكتالوج أو إعدادات العربون حالياً.' },
          503
        );
      }

      let chosenPkgName = '';
      let chosenPkgPrice: number | null = null;
      let chosenPkgFeatures: string[] = [];
      let chosenPkgItems: PackageOrderRecord['packageItems'] = [];
      const pricedLines: PricedOrderLineInput[] = [];

      if (packageId) {
        const pkgRow = (dbPackages || []).find((p) => p.id === packageId);
        if (!pkgRow || pkgRow.is_visible === false || pkgRow.is_active === false) {
          return c.json({ error: 'الباقة المختارة غير موجودة أو غير متاحة.' }, 400);
        }
        if (
          Array.isArray(pkgRow.cities) &&
          pkgRow.cities.length > 0 &&
          !pkgRow.cities.includes(city)
        ) {
          return c.json(
            { error: `الباقة "${pkgRow.name}" غير متوفرة في المدينة المختارة.` },
            400
          );
        }
        chosenPkgName = pkgRow.name;
        const bundleLinks = (dbPkgServices || []).filter(
          (ps) => ps.package_id === packageId
        );
        const bundlePricing = calculateBundlePricing(
          bundleLinks.map((ps) => {
            const svc = (dbServices || []).find((item) => item.id === ps.service_id);
            return {
              serviceId: ps.service_id,
              name: svc?.name || ps.service_id,
              quantity: Number(ps.quantity || 1),
              standaloneUnitPrice:
                svc?.is_active === false || svc?.price === null || svc?.price === undefined
                  ? null
                  : Number(svc.price),
              bundleUnitPriceOverride:
                ps.bundle_unit_price === null || ps.bundle_unit_price === undefined
                  ? null
                  : Number(ps.bundle_unit_price),
              note: ps.note || '',
            };
          }),
          pkgRow.bundle_discount_percent || 0
        );
        if (bundleLinks.length > 0 && bundlePricing.isPriced && !bundlePricing.isDiscounted) {
          return c.json(
            { error: 'هذه الباقة غير مهيأة بسعر مخفض صحيح حالياً.' },
            409
          );
        }
        chosenPkgPrice = bundlePricing.isPriced ? bundlePricing.bundleTotal : null;
        chosenPkgItems = bundlePricing.lines.map((line) => ({
          serviceId: line.serviceId,
          name: line.name,
          quantity: line.quantity,
          standaloneUnitPrice: line.standaloneUnitPrice,
          bundleUnitPrice: line.bundleUnitPrice,
          standaloneLineTotal: line.standaloneLineTotal,
          bundleLineTotal: line.bundleLineTotal,
          savings: line.savings,
          note: line.note || '',
        }));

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

        pricedLines.push({
          itemType: 'package',
          id: pkgRow.id,
          name: pkgRow.name,
          quantity: packageQuantity,
          unitPrice: chosenPkgPrice,
          lineTotal: chosenPkgPrice !== null ? chosenPkgPrice * packageQuantity : null,
          depositMode: pkgRow.deposit_mode || 'inherit',
          depositValue:
            pkgRow.deposit_value === null || pkgRow.deposit_value === undefined
              ? null
              : Number(pkgRow.deposit_value),
          requiresSchedule: pkgRow.requires_schedule !== false,
          requiresHall: pkgRow.requires_hall !== false,
          requiresGuestInfo: Boolean(pkgRow.requires_guest_info),
        });
      }

      const serviceLines: PackageOrderServiceLine[] = [];
      const mergedServices = new Map<string, number>();
      for (const item of rawServices) {
        const sId = String((item as Record<string, unknown>)?.id || '').trim().slice(0, 80);
        if (!sId) continue;
        const rawQty = Number((item as Record<string, unknown>)?.quantity ?? 1);
        if (!Number.isFinite(rawQty) || rawQty < 1 || rawQty > 100) {
          return c.json({ error: 'كمية إحدى الخدمات غير صحيحة.' }, 400);
        }
        mergedServices.set(sId, (mergedServices.get(sId) || 0) + Math.floor(rawQty));
      }
      for (const [sId, mergedQty] of mergedServices) {
        const svcRow = (dbServices || []).find((s) => s.id === sId);
        if (!svcRow || svcRow.is_active === false) {
          return c.json({ error: 'إحدى الخدمات المختارة غير متاحة.' }, 400);
        }
        if (
          Array.isArray(svcRow.cities) &&
          svcRow.cities.length > 0 &&
          !svcRow.cities.includes(city)
        ) {
          return c.json(
            { error: `الخدمة "${svcRow.name}" غير متوفرة في المدينة المختارة.` },
            400
          );
        }
        const maxQty = svcRow.allow_quantity ? Math.max(1, Number(svcRow.max_quantity || 20)) : 1;
        if (mergedQty > maxQty) {
          return c.json(
            { error: `الكمية القصوى لخدمة "${svcRow.name}" هي ${maxQty}.` },
            400
          );
        }
        const qty = mergedQty;
        const rawUnit =
          svcRow.price === null || svcRow.price === undefined ? null : Number(svcRow.price);
        const unitPrice = rawUnit !== null && Number.isFinite(rawUnit) && rawUnit > 0 ? rawUnit : null;
        const lineTotal = unitPrice !== null ? unitPrice * qty : null;

        serviceLines.push({
          id: svcRow.id,
          name: svcRow.name,
          quantity: qty,
          unitPrice,
          lineTotal,
        });
        pricedLines.push({
          itemType: 'service',
          id: svcRow.id,
          name: svcRow.name,
          quantity: qty,
          unitPrice,
          lineTotal,
          depositMode: svcRow.deposit_mode || 'inherit',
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
        return c.json({ error: 'لم يتم العثور على باقات أو خدمات صالحة في الطلب.' }, 400);
      }

      // Compute server-only deposit, remaining & conditional checkout requirements
      let financials;
      try {
        financials = calculateServerOrderFinancials({
          lines: pricedLines,
          storeDeposit: normalizeDepositConfig(storeRow),
          paymentMethod: paymentMethod as PaymentMethod,
          hasReceiptAttached: Boolean(parsedReceipt),
        });
      } catch (calcErr) {
        return c.json(
          {
            error:
              safePublicError(calcErr, 'تعذر حساب العربون من إعدادات المتجر.'),
          },
          400
        );
      }

      const quote = applyQuoteAdjustments({
        subtotal: financials.totalAmount,
        servicesSubtotal: serviceLines.reduce((sum, l) => sum + (l.lineTotal || 0), 0),
        hasPackage: Boolean(packageId),
        serviceLineCount: serviceLines.length,
        city, guestCount: Number.isFinite(guestCount) ? guestCount : 0, durationHours,
        settings: storeRow as Record<string, unknown> | null,
      });
      if (financials.totalAmount > 0 && quote.total !== financials.totalAmount) {
        const ratio = financials.depositRequired / financials.totalAmount;
        const isFixedDeposit = storeRow?.deposit_type === 'fixed';
        financials = {
          ...financials,
          totalAmount: quote.total,
          depositRequired: Math.min(quote.total, isFixedDeposit ? financials.depositRequired : Math.round(quote.total * ratio * 100) / 100),
        };
        financials.remainingAmount = Math.max(0, financials.totalAmount - financials.depositRequired);
        financials.initialPaymentAmount = financials.depositRequired > 0 ? financials.depositRequired : financials.totalAmount;
      }

      if (financials.requiresSchedule && (!eventDate || !eventTime)) {
        return c.json({ error: 'يرجى تحديد تاريخ ووقت المناسبة.' }, 400);
      }
      if (financials.requiresHall && !hallName) {
        return c.json({ error: 'يرجى إدخال اسم القاعة أو الموقع.' }, 400);
      }
      if (financials.requiresGuestInfo) {
        if (!eventType) {
          return c.json({ error: 'يرجى تحديد نوع المناسبة.' }, 400);
        }
        if (!Number.isFinite(guestCount) || guestCount < 1 || guestCount > 10000) {
          return c.json({ error: 'يرجى إدخال عدد حضور تقريبي صحيح.' }, 400);
        }
      }

      // Sliding-window rate limit + duplicate submission check (fail-closed)
      const ipHash = await sha256Hex(getClientIp(c));
      const { data: rlData, error: rlErr } = await admin.rpc('check_package_order_rate_limit', {
        p_ip_hash: ipHash,
        p_phone_digits: phoneDigits,
        p_package_id: packageId,
        p_event_date: eventDate || null,
      });
      if (rlErr || !rlData) {
        return c.json(
          {
            error: 'تعذر التحقق من حد الطلبات المسموح حالياً. يرجى المحاولة بعد قليل.',
          },
          503
        );
      }
      if (rlData.allowed === false) {
        return c.json(
          {
            error: rlData.reason || 'تم تجاوز الحد المسموح للإرسال حالياً، يرجى المحاولة لاحقاً.',
          },
          429
        );
      }

      let slotReserved = false;
      if (financials.requiresSchedule && eventDate && eventTime) {
        const { error: reserveErr } = await admin.rpc('reserve_package_order_slot', {
          p_city: city,
          p_event_date: eventDate,
          p_event_time: eventTime,
          p_order_id: '',
        });
        if (reserveErr) {
          return c.json(
            { error: safePublicError(reserveErr, 'هذا الموعد غير متاح.') },
            409
          );
        }
        slotReserved = true;
      }
      const releaseSlot = async () => {
        if (!slotReserved) return;
        slotReserved = false;
        await admin.rpc('release_package_order_slot', {
          p_city: city,
          p_event_date: eventDate,
          p_event_time: eventTime,
        });
      };

      // Optional caller authentication so order links to customer account if signed in
      const callerAuth = await authenticateRequest(c, env);

      const now = new Date();
      const yymmdd = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(
        2,
        '0'
      )}${String(now.getDate()).padStart(2, '0')}`;
      const orderId = `ord-${randomHex(16)}`;
      const orderNumber = `ERT-ORD-${yymmdd}-${randomHex(4).toUpperCase()}`;

      // Upload optional bank transfer receipt to private bucket `ertah-receipts`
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
          await releaseSlot();
          return c.json({ error: `تعذر رفع صورة إيصال التحويل.` }, 400);
        }
        uploadedReceiptPath = storagePath;
      }

      const validGuestCount =
        Number.isFinite(guestCount) && guestCount > 0
          ? Math.min(10000, Math.floor(guestCount))
          : null;

      const insertPayload = {
        id: orderId,
        order_number: orderNumber,
        user_id: callerAuth?.user.id || null,
        customer_name: customerName,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        city,
        event_type: eventType,
        event_date: eventDate || null,
        event_time: eventTime,
        hall_name: hallName,
        guest_count: validGuestCount,
        duration_hours: durationHours,
        quote_breakdown: quote,
        quote_valid_until: quote.validUntil,
        package_id: packageId,
        package_name: chosenPkgName,
        package_price: chosenPkgPrice,
        package_quantity: packageQuantity,
        package_features: chosenPkgFeatures,
        package_items: chosenPkgItems,
        services_items: serviceLines,
        total_amount:
          financials.totalAmount > 0 ? financials.totalAmount : financials.hasUnpricedItems ? null : 0,
        deposit_required: financials.depositRequired,
        paid_amount: 0,
        remaining_amount: financials.remainingAmount,
        deposit_status: financials.depositStatus,
        deposit_snapshot: {
          enabled: Boolean(storeRow?.deposit_enabled),
          type: storeRow?.deposit_type === 'fixed' ? 'fixed' : 'percentage',
          value: storeRow?.deposit_value ?? null,
          depositRequired: financials.depositRequired,
          remainingAmount: Math.max(0, financials.totalAmount - financials.depositRequired),
          totalAmount: financials.totalAmount,
          seasonalDiscount: quote.seasonalDiscount,
          capturedAt: new Date().toISOString(),
        },
        has_unpriced_items: financials.hasUnpricedItems,
        order_kind: financials.orderKind,
        payment_method: paymentMethod,
        payment_status: financials.initialPaymentStatus,
        bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
        account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
        transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
        receipt_path: uploadedReceiptPath,
        notes,
        status: 'new_pending_review',
        admin_notes: '',
        email_status: 'pending',
        email_error: '',
      };

      const { data: createdRow, error: insertErr } = await admin
        .from('package_orders')
        .insert(insertPayload)
        .select('*')
        .single();

      if (insertErr || !createdRow) {
        if (uploadedReceiptPath) {
          await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
        }
        await releaseSlot();
        return c.json({ error: 'تعذر حفظ الطلب. تحقق من البيانات وحاول مرة أخرى.' }, 400);
      }

      const orderRecord = mapPackageOrderRow(createdRow);
      // Durable notification outbox (migration 008); best-effort so a missing
      // table pre-migration never blocks order creation.
      await admin.from('notification_outbox').insert([
        {
          id: `ntf-${randomHex(16)}`, channel: 'in_app', template_key: 'order_created_admin',
          recipient: 'admin', payload: { orderId, orderNumber },
          dedupe_key: `order_created_admin:${orderId}`,
        },
        {
          id: `ntf-${randomHex(16)}`, channel: 'whatsapp', template_key: 'order_created_customer',
          recipient: customerPhone, payload: { orderId, orderNumber },
          dedupe_key: `order_created_customer:${orderId}`,
        },
        ...(eventDate && financials.depositRequired > 0 && financials.totalAmount > financials.depositRequired && Number(storeRow?.deposit_reminder_days ?? 3) > 0 ? [{
          id: `ntf-${randomHex(16)}`, channel: customerEmail ? 'email' : 'whatsapp', template_key: 'remaining_balance_reminder',
          recipient: customerEmail || customerPhone,
          payload: { orderId, orderNumber, eventDate, remainingAmount: Math.max(0, financials.totalAmount - financials.depositRequired) },
          dedupe_key: `remaining_reminder:${orderId}`,
          scheduled_at: new Date(new Date(`${eventDate}T00:00:00Z`).getTime() - Number(storeRow?.deposit_reminder_days ?? 3) * 86400000).toISOString(),
        }] : []),
        ...(eventDate ? [{
          id: `ntf-${randomHex(16)}`, channel: 'whatsapp', template_key: 'event_reminder_customer',
          recipient: customerPhone, payload: { orderId, orderNumber, eventDate, eventTime },
          dedupe_key: `event_reminder:${orderId}`,
          scheduled_at: new Date(`${eventDate}T00:00:00Z`).toISOString(),
        }] : []),
      ]).then(() => undefined, () => undefined);

      // Record initial payment / deposit entry in unified `public.payments` ledger (NEVER marked paid)
      if (financials.totalAmount > 0) {
        const ledgerStatus: PaymentStatus =
          paymentMethod === 'bank_transfer' && uploadedReceiptPath ? 'pending_verification' : 'unpaid';
        const { error: payInsErr } = await admin.from('payments').insert({
          id: `pay-${randomHex(16)}`,
          booking_id: null,
          package_order_id: orderId,
          user_id: callerAuth?.user.id || null,
          method: paymentMethod,
          payment_kind: financials.initialPaymentKind,
          amount: financials.initialPaymentAmount,
          status: ledgerStatus,
          receipt_path: uploadedReceiptPath,
          bank_name: paymentMethod === 'bank_transfer' ? bankName : '',
          account_holder: paymentMethod === 'bank_transfer' ? accountHolder : '',
          transfer_ref: paymentMethod === 'bank_transfer' ? transferRef : '',
          notes:
            financials.depositRequired > 0
              ? 'دفعة العربون المطلوبة لتأكيد الطلب'
              : 'المبلغ الإجمالي للطلب',
        });
        if (payInsErr) {
          await admin.from('package_orders').delete().eq('id', orderId);
          if (uploadedReceiptPath) {
            await admin.storage.from('ertah-receipts').remove([uploadedReceiptPath]).catch(() => undefined);
          }
          await releaseSlot();
          return c.json({ error: `تعذر حفظ سجل الدفع للطلب.` }, 500);
        }
      }

      // Bank details & one-time receipt upload token ONLY for this bank_transfer order
      let bankDetails: Record<string, string> | null = null;
      let receiptUploadToken: string | null = null;
      if (paymentMethod === 'bank_transfer') {
        const { data: bankRow, error: bankErr } = await admin
          .from('store_bank_settings')
          .select('bank_name, bank_account_name, bank_account_number, bank_iban')
          .eq('id', 'main')
          .maybeSingle();

        if (bankErr) {
          console.error('Bank details read error:', bankErr.code || 'unknown');
        }

        bankDetails = {
          bankName: String(bankRow?.bank_name || ''),
          bankAccountName: String(bankRow?.bank_account_name || ''),
          bankAccountNumber: String(bankRow?.bank_account_number || ''),
          bankIban: String(bankRow?.bank_iban || ''),
        };

        if (!uploadedReceiptPath) {
          receiptUploadToken = randomHex(32);
          const tokenHash = await sha256Hex(receiptUploadToken);
          const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
          const { error: tokInsErr } = await admin.from('package_order_tokens').insert({
            id: `pot-${randomHex(16)}`,
            order_id: orderId,
            token_hash: tokenHash,
            expires_at: expiresAt,
          });
          if (tokInsErr) {
            await admin.from('payments').delete().eq('package_order_id', orderId);
            await admin.from('package_orders').delete().eq('id', orderId);
            await releaseSlot();
            return c.json(
              {
                error: `تعذر إصدار رمز رفع الإيصال للطلب.`,
              },
              500
            );
          }
        }
      }

      // Best-effort atomic customer CRM record upsert (increments orders_count)
      try {
        await admin.rpc('upsert_ertah_customer', {
          p_user_id: callerAuth?.user.id || null,
          p_full_name: customerName,
          p_phone: customerPhone,
          p_email: customerEmail,
          p_city: city,
        });
      } catch {
        // Non-critical CRM sync
      }

      // Dispatch email on server (never fails or duplicates order if email fails)
      const emailOutcome = await dispatchOrderEmail(
        admin,
        orderRecord,
        getAppOrigin(c, env, defaultPort),
        env
      );
      orderRecord.emailStatus = emailOutcome.emailStatus;
      orderRecord.emailError = emailOutcome.emailError;

      // Best-effort in-app admin notification if root admin or active admin row exists
      try {
        const { data: adminRoleRows } = await admin
          .from('admin_roles')
          .select('uid')
          .eq('active', true)
          .limit(3);
        const targetUid = adminRoleRows?.[0]?.uid || callerAuth?.user.id;
        if (targetUid) {
          await admin.from('notifications').insert({
            id: `ntf-${randomHex(16)}`,
            target_role: 'admin',
            user_id: targetUid,
            created_by: callerAuth?.user.id || 'guest',
            title: `طلب جديد (${orderNumber})`,
            message: `طلب من ${customerName} — ${chosenPkgName || serviceLines.map((s) => s.name).join('، ')}`,
            type: 'new_package_order',
            related_booking_id: orderId,
            is_read: false,
          });
        }
      } catch {
        // Non-critical notification insert
      }

      return c.json(
        {
          order: orderRecord,
          bankDetails,
          receiptUploadToken,
          emailStatus: emailOutcome.emailStatus,
          emailError: emailOutcome.emailError,
        },
        201
      );
    } catch (err) {
      return c.json(
        {
          error: safePublicError(err, 'حدث خطأ غير متوقع أثناء إنشاء الطلب.'),
        },
        500
      );
    }
  });

  // Upload bank transfer receipt for an existing package_order (guest via one-time token OR authenticated owner/admin)
  app.post('/api/orders/upload-receipt', async (c) => {
    try {
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const body = await readJsonBody(c, MAX_UPLOAD_JSON_BODY_BYTES);
      const orderId = String(body.orderId || '').trim();
      const uploadToken = String(body.receiptUploadToken || '').trim();
      const bankName = String(body.bankName || '').trim().slice(0, 120);
      const accountHolder = String(body.accountHolder || '').trim().slice(0, 120);
      const transferRef = String(body.transferRef || '').trim().slice(0, 120);
      const receiptDataUrl =
        typeof body.receiptDataUrl === 'string' ? body.receiptDataUrl.trim() : '';

      if (!orderId || !receiptDataUrl || bankName.length < 2 || accountHolder.length < 2) {
        return c.json(
          {
            error: 'يرجى إدخال اسم البنك واسم صاحب الحساب وإرفاق صورة إيصال التحويل.',
          },
          400
        );
      }

      if (orderId.length > 100 || uploadToken.length > 200) {
        return c.json({ error: 'بيانات رفع الإيصال غير صالحة.' }, 400);
      }
      const ipLimited = await enforceRateLimit(
        c,
        admin,
        'order_receipt_ip',
        getClientIp(c),
        20
      );
      if (ipLimited) return ipLimited;
      const orderLimited = await enforceRateLimit(
        c,
        admin,
        'order_receipt_order',
        orderId,
        10
      );
      if (orderLimited) return orderLimited;

      const callerAuthEarly = await authenticateRequest(c, env);
      const parsedReceipt = parseDataUrl(receiptDataUrl);
      const { data: orderRow, error: orderErr } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', orderId)
        .maybeSingle();

      if (orderErr || !orderRow) {
        return c.json({ error: 'بيانات رفع الإيصال غير صالحة.' }, 403);
      }

      const callerAuth = callerAuthEarly;
      const isAdminCaller = callerAuth ? await verifyAdminCaller(env, callerAuth.user, 'manager') : false;
      const isOwner = Boolean(
        callerAuth && orderRow.user_id && orderRow.user_id === callerAuth.user.id
      );

      let claimedToken: { id: string; claimIso: string } | null = null;
      if (!isAdminCaller && !isOwner) {
        if (!uploadToken || uploadToken.length < 32) {
          return c.json({ error: 'رمز رفع الإيصال مفقود أو غير صالح.' }, 403);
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
          return c.json({ error: 'تعذر التحقق من رمز رفع الإيصال.' }, 500);
        }
        if (!tokRow) {
          return c.json({ error: 'رمز رفع الإيصال منتهي الصلاحية أو مستخدم مسبقاً.' }, 403);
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

      if (orderRow.payment_method !== 'bank_transfer') {
        await releaseClaimedToken();
        return c.json({ error: 'طريقة الدفع لهذا الطلب ليست تحويلاً بنكياً.' }, 400);
      }
      if (
        orderRow.status === 'cancelled' ||
        orderRow.status === 'rejected' ||
        orderRow.status === 'completed'
      ) {
        await releaseClaimedToken();
        return c.json({ error: 'لا يمكن رفع إيصال لهذا الطلب في حالته الحالية.' }, 400);
      }
      if (orderRow.payment_status === 'paid') {
        await releaseClaimedToken();
        return c.json({ error: 'تم سداد وإقفال المدفوعات لهذا الطلب مسبقاً.' }, 400);
      }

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
        return c.json({ error: `تعذر رفع صورة الإيصال.` }, 400);
      }

      const hasDeposit = Number(orderRow.deposit_required || 0) > 0;
      const depositNotYetConfirmed =
        hasDeposit && orderRow.deposit_status !== 'deposit_confirmed';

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
        .eq('status', orderRow.status)
        .eq('payment_status', orderRow.payment_status)
        .eq('updated_at', orderRow.updated_at)
        .select('*')
        .maybeSingle();

      if (updErr || !updatedOrder) {
        await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
        await releaseClaimedToken();
        return c.json(
          { error: 'تغيّرت حالة الطلب أثناء الرفع. حدّث الصفحة وحاول مرة أخرى.' },
          409
        );
      }

      const targetKind: PaymentKind = depositNotYetConfirmed
        ? 'deposit'
        : Number(orderRow.paid_amount || 0) > 0
          ? 'remaining'
          : 'full';
      const dueAmount = depositNotYetConfirmed
        ? Number(orderRow.deposit_required || 0)
        : Math.max(0, Number(orderRow.remaining_amount ?? orderRow.total_amount ?? 0));

      const { data: existingOpenPay, error: openPayErr } = await admin
        .from('payments')
        .select('id, status, receipt_path')
        .eq('package_order_id', orderId)
        .eq('payment_kind', targetKind)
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
          .eq('id', orderId)
          .eq('receipt_path', storagePath);
        await admin.storage.from('ertah-receipts').remove([storagePath]).catch(() => undefined);
        await releaseClaimedToken();
        return c.json({ error: `تعذر قراءة سجل الدفعات.` }, 500);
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
          .eq('id', existingOpenPay.id)
          .in('status', ['unpaid', 'pending_verification']);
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
          return c.json({ error: `تعذر تحديث سجل الدفعات.` }, 500);
        }
      } else {
        const { error: payInsErr } = await admin.from('payments').insert({
          id: `pay-${randomHex(16)}`,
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
          notes:
            targetKind === 'deposit'
              ? 'إيصال تحويل بنكي للعربون'
              : 'إيصال تحويل بنكي للدفعة',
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
          return c.json({ error: `تعذر حفظ سجل الدفع.` }, 500);
        }
      }

      const oldReceiptPath = String(orderRow.receipt_path || '');
      if (oldReceiptPath && oldReceiptPath !== storagePath) {
        await admin.storage
          .from('ertah-receipts')
          .remove([oldReceiptPath])
          .catch(() => undefined);
      }
      return c.json({
        ok: true,
        receiptPath: storagePath,
        order: mapPackageOrderRow(updatedOrder),
      });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر رفع الإيصال') }, 400);
    }
  });

  // Customer's own package_orders
  app.get('/api/orders/my', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لعرض طلباتك.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const { limit, offset } = parsePagination(c);
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('user_id', auth.user.id)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }
      return c.json({ orders: (data || []).map(mapPackageOrderRow) });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحميل الطلبات') }, 500);
    }
  });

  // Admin: List all new/history package orders
  app.get('/api/admin/orders', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      const caller = auth ? await resolveAdminCaller(env, auth.user) : null;
      if (!auth || !hasAdminRole(caller?.role, 'staff')) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const { limit, offset } = parsePagination(c);
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }
      const isManager = hasAdminRole(caller?.role, 'manager');
      return c.json({
        orders: (data || []).map((row) => {
          const order = mapPackageOrderRow(row);
          if (!isManager) {
            order.receiptPath = '';
            order.adminNotes = '';
            order.emailError = '';
            order.bankName = '';
            order.accountHolder = '';
            order.transferRef = '';
          }
          return order;
        }),
      });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحميل الطلبات') }, 500);
    }
  });

  // Admin: Approve / Reject / Update status & adminNotes of an order
  app.patch('/api/admin/orders/:id', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const body = await readJsonBody(c);
      const allowedStatuses: PackageOrderStatus[] = [
        'new_pending_review',
        'approved',
        'in_progress',
        'completed',
        'rejected',
        'cancelled',
      ];
      if (body.paymentStatus !== undefined) {
        return c.json(
          {
            error:
              'لا يمكن تعديل حالة الدفع يدوياً؛ تُحدَّث تلقائياً عبر إجراءات العربون وسجل الدفعات.',
          },
          400
        );
      }
      if (
        body.status !== undefined &&
        (typeof body.status !== 'string' ||
          !allowedStatuses.includes(body.status as PackageOrderStatus))
      ) {
        return c.json({ error: 'حالة الطلب غير صالحة.' }, 400);
      }
      const { data: currentOrder } = await admin
        .from('package_orders')
        .select('status, updated_at')
        .eq('id', id)
        .maybeSingle();
      if (!currentOrder) {
        return c.json({ error: 'الطلب غير موجود.' }, 404);
      }
      const transitions: Record<string, PackageOrderStatus[]> = {
        new_pending_review: ['approved', 'rejected', 'cancelled'],
        approved: ['in_progress', 'completed', 'cancelled'],
        in_progress: ['completed', 'cancelled'],
        completed: [],
        rejected: [],
        cancelled: [],
      };
      if (
        typeof body.status === 'string' &&
        body.status !== currentOrder.status &&
        !(transitions[String(currentOrder.status)] || []).includes(
          body.status as PackageOrderStatus
        )
      ) {
        return c.json({ error: 'انتقال حالة الطلب غير مسموح.' }, 409);
      }
      const patch: Record<string, unknown> = {};
      if (typeof body.status === 'string') {
        patch.status = body.status;
      }
      if (body.adminNotes !== undefined) {
        patch.admin_notes = String(body.adminNotes || '').slice(0, 1500);
      }

      if (Object.keys(patch).length === 0) {
        return c.json({ error: 'لا توجد تعديلات صالحة.' }, 400);
      }

      const { data, error } = await admin
        .from('package_orders')
        .update(patch)
        .eq('id', id)
        .eq('updated_at', currentOrder.updated_at)
        .select('*')
        .maybeSingle();

      if (error || !data) {
        return c.json({ error: 'تعذر تحديث الطلب.' }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${randomHex(16)}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'update_package_order',
        entity_type: 'package_order',
        entity_id: id,
        details: JSON.stringify(patch),
      });

      return c.json({ order: mapPackageOrderRow(data) });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحديث الطلب') }, 500);
    }
  });

  // Customer (owner) or Admin: Read payment ledger for an order or booking
  app.get('/api/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول لعرض سجل الدفعات.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const targetType = c.req.query('targetType') === 'booking' ? 'booking' : 'package_order';
      const isAdmin = await verifyAdminCaller(env, auth.user, 'manager');

      if (!isAdmin) {
        const table = targetType === 'booking' ? 'bookings' : 'package_orders';
        const { data: parentRow } = await admin
          .from(table)
          .select('user_id')
          .eq('id', id)
          .maybeSingle();
        if (!parentRow || parentRow.user_id !== auth.user.id) {
          return c.json({ error: 'غير مصرح بالوصول إلى سجل دفعات هذا الطلب.' }, 403);
        }
      }

      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const { limit, offset } = parsePagination(c);
      const { data: payRows, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      return c.json({ payments: (payRows || []).map(mapPaymentRow) });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحميل سجل الدفعات') }, 500);
    }
  });

  // Admin: Read payment ledger for an order or booking
  app.get('/api/admin/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const targetType = c.req.query('targetType') === 'booking' ? 'booking' : 'package_order';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';

      const { limit, offset } = parsePagination(c);
      const { data, error } = await admin
        .from('payments')
        .select('*')
        .eq(col, id)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      return c.json({ payments: (data || []).map(mapPaymentRow) });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحميل سجل الدفعات') }, 500);
    }
  });

  // Admin: Confirm deposit, reject receipt, record remaining/additional payment, or refund deposit
  app.post('/api/admin/orders/:id/payments', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const body = await readJsonBody(c);
      const targetType = body.targetType === 'booking' ? 'booking' : 'package_order';
      const action = String(body.action || '').trim() as AdminLedgerAction;
      const allowedActions: AdminLedgerAction[] = [
        'confirm_deposit',
        'reject_receipt',
        'record_payment',
        'refund_deposit',
      ];
      if (!allowedActions.includes(action)) {
        return c.json({ error: 'الإجراء المالي المطلوب غير مدعوم.' }, 400);
      }

      const paymentId = body.paymentId ? String(body.paymentId).trim() : null;
      const method: PaymentMethod = body.method === 'bank_transfer' ? 'bank_transfer' : 'cash';
      const amount =
        body.amount !== undefined && body.amount !== null && body.amount !== ''
          ? Number(body.amount)
          : null;
      const notes = String(body.notes || '').slice(0, 600);
      const actorEmail = auth.user.email || auth.user.id;
      if (
        amount !== null &&
        (!Number.isFinite(amount) || amount <= 0 || amount > 1000000)
      ) {
        return c.json({ error: 'مبلغ الدفعة غير صحيح.' }, 400);
      }
      const idempotencyKey = String(
        body.idempotencyKey || c.req.header('idempotency-key') || ''
      )
        .trim()
        .slice(0, 160);
      if (idempotencyKey) {
        const { error: claimErr } = await admin
          .from('financial_action_idempotency')
          .insert({
            idempotency_key: `${auth.user.id}:${idempotencyKey}`,
            actor_uid: auth.user.id,
            target_type: targetType,
            target_id: id,
            action,
          });
        if (claimErr?.code === '23505') {
          return c.json({ ok: true, skippedDuplicate: true });
        }
        if (claimErr) {
          return c.json({ error: 'تعذر التحقق من تكرار العملية المالية.' }, 503);
        }
      }

      // Primary atomic execution via PostgreSQL RPC `admin_process_ertah_payment`
      const { data: rpcRes, error: rpcErr } = await admin.rpc('admin_process_ertah_payment', {
        p_target_type: targetType,
        p_target_id: id,
        p_action: action,
        p_payment_id: paymentId,
        p_method: method,
        p_amount: amount,
        p_notes: notes,
        p_actor_email: actorEmail,
      });

      if (rpcErr) {
        if (idempotencyKey) {
          await admin
            .from('financial_action_idempotency')
            .delete()
            .eq('idempotency_key', `${auth.user.id}:${idempotencyKey}`);
        }
        return c.json(
          { error: safePublicError(rpcErr, 'تعذر تنفيذ العملية المالية.') },
          400
        );
      }

      const table = targetType === 'booking' ? 'bookings' : 'package_orders';
      const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
      const [{ data: updatedParent }, { data: updatedPayments }] = await Promise.all([
        admin.from(table).select('*').eq('id', id).maybeSingle(),
        admin.from('payments').select('*').eq(col, id).order('created_at', { ascending: false }),
      ]);

      if (updatedParent?.user_id) {
        const refLabel = updatedParent.order_number || updatedParent.reference_number || id;
        const notifCopy: Record<AdminLedgerAction, { title: string; message: string }> = {
          confirm_deposit: {
            title: `تم تأكيد العربون (${refLabel})`,
            message: `تم تأكيد استلام العربون بقيمة ${updatedParent.deposit_required} ر.س، والمتبقي ${updatedParent.remaining_amount} ر.س.`,
          },
          reject_receipt: {
            title: `تم رفض إيصال التحويل (${refLabel})`,
            message: notes
              ? `السبب: ${notes}`
              : 'تعذر قبول الإيصال المرفق، يمكنك إعادة رفعه أو التواصل معنا.',
          },
          record_payment: {
            title: `تم تسجيل دفعة جديدة (${refLabel})`,
            message: `إجمالي المدفوع الآن ${updatedParent.paid_amount} ر.س، والمتبقي ${updatedParent.remaining_amount} ر.س.`,
          },
          refund_deposit: {
            title: `تم استرداد العربون (${refLabel})`,
            message: notes || 'تم تسجيل عملية استرداد العربون من الإدارة.',
          },
        };
        try {
          await admin.from('notifications').insert({
            id: `ntf-${crypto.randomUUID()}`,
            target_role: 'user',
            user_id: updatedParent.user_id,
            created_by: auth.user.id,
            title: notifCopy[action].title,
            message: notifCopy[action].message,
            type: `payment_${action}`,
            related_booking_id: id,
            is_read: false,
          });
        } catch {
          // Non-critical notification
        }
      }

      return c.json({
        ok: true,
        result: rpcRes || null,
        order:
          targetType === 'package_order' && updatedParent
            ? mapPackageOrderRow(updatedParent)
            : undefined,
        booking: targetType === 'booking' ? updatedParent : undefined,
        payments: (updatedPayments || []).map(mapPaymentRow),
      });
    } catch (err) {
      return c.json(
        {
          error: safePublicError(err, 'تعذر تنفيذ العملية المالية.'),
        },
        400
      );
    }
  });

  // Admin: Retry sending new-order email without duplicating order
  app.post('/api/admin/orders/:id/resend-email', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'manager'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const id = String(c.req.param('id') || '').trim();
      const limited = await enforceRateLimit(
        c,
        admin,
        'resend_order_email',
        `${auth.user.id}:${id}`,
        5
      );
      if (limited) return limited;
      const { data, error } = await admin
        .from('package_orders')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (error || !data) {
        return c.json({ error: 'الطلب غير موجود.' }, 404);
      }

      const order = mapPackageOrderRow(data);
      const outcome = await dispatchOrderEmail(
        admin,
        order,
        getAppOrigin(c, env, defaultPort),
        env
      );
      return c.json({
        ok: outcome.emailStatus === 'sent',
        emailStatus: outcome.emailStatus,
        emailError: outcome.emailError,
        messageId: outcome.messageId || '',
        skippedDuplicate: Boolean(outcome.skippedDuplicate),
      });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر إعادة الإرسال') }, 500);
    }
  });

  // Event-driven booking notifications (newBooking, newBankTransfer, bookingConfirmed, bookingCancelled)
  app.post('/api/notifications/event', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth) {
        return c.json({ error: 'يجب تسجيل الدخول.' }, 401);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ ok: false, error: 'إعدادات الخادم غير مكتملة.' }, 503);
      }
      const limited = await enforceRateLimit(
        c,
        admin,
        'booking_notification_event',
        auth.user.id,
        20
      );
      if (limited) return limited;
      const body = await readJsonBody(c);
      const eventType = String(body.eventType || '').trim();
      const bookingId = String(body.bookingId || '').trim();
      if (!bookingId || bookingId.length > 100) {
        return c.json({ error: 'معرف الحجز مفقود أو غير صالح.' }, 400);
      }

      const isAdminCaller = await verifyAdminCaller(env, auth.user, 'staff');
      const { data: booking } = await admin
        .from('bookings')
        .select('*')
        .eq('id', bookingId)
        .maybeSingle();

      if (!booking) {
        return c.json({ error: 'الحجز غير موجود.' }, 404);
      }
      if (!isAdminCaller && booking.user_id !== auth.user.id) {
        return c.json({ error: 'غير مصرح.' }, 403);
      }

      const cfg = await resolveEmailConfig(admin, env);
      if (!cfg.notificationsEnabled) {
        return c.json({ ok: false, disabled: true });
      }

      const prefMap: Record<string, boolean> = {
        new_booking: cfg.notificationPreferences.newBooking,
        new_bank_transfer: cfg.notificationPreferences.newBankTransfer,
        booking_confirmed: cfg.notificationPreferences.bookingConfirmed,
        booking_cancelled: cfg.notificationPreferences.bookingCancelled,
      };
      if (prefMap[eventType] === false) {
        return c.json({ ok: false, disabled: true });
      }

      const titleMap: Record<string, string> = {
        new_booking: `حجز جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        new_bank_transfer: `إيصال تحويل بنكي جديد (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_confirmed: `تأكيد الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
        booking_cancelled: `إلغاء الحجز (${booking.reference_number}) – متجر ارتاح ERTAH`,
      };
      const subject = titleMap[eventType];
      if (!subject) {
        return c.json({ error: 'نوع الإشعار غير مدعوم.' }, 400);
      }
      const eventMatchesState =
        (eventType === 'new_booking' &&
          ['new', 'pending_review', 'pending_confirmation'].includes(booking.status)) ||
        (eventType === 'new_bank_transfer' &&
          booking.payment_status === 'pending_verification') ||
        (eventType === 'booking_confirmed' && booking.status === 'confirmed') ||
        (eventType === 'booking_cancelled' && booking.status === 'cancelled');
      if (!eventMatchesState) {
        return c.json({ error: 'حالة الحجز لا تطابق نوع الإشعار.' }, 409);
      }

      const idempotencyKey = await sha256Hex(
        [
          booking.id,
          eventType,
          booking.status,
          booking.payment_status,
          booking.updated_at || booking.created_at || '',
        ].join(':')
      );
      const claimId = `eml-event-${idempotencyKey.slice(0, 32)}`;
      const { error: claimErr } = await admin.from('email_notifications').insert({
        id: claimId,
        idempotency_key: idempotencyKey,
        order_id: String(booking.id),
        order_number: String(booking.reference_number),
        notification_type: eventType,
        recipient_email: cfg.recipientEmail,
        subject,
        provider: cfg.provider,
        status: 'sending',
      });
      if (claimErr) {
        if (claimErr.code === '23505') {
          return c.json({ ok: true, skippedDuplicate: true });
        }
        return c.json({ ok: false, error: 'تعذر تسجيل إشعار البريد.' }, 503);
      }

      const adminUrl = `${getAppOrigin(c, env, defaultPort)}/admin/bookings`;
      const cityName = booking.city === 'makkah' ? 'مكة المكرمة' : 'جدة';
      const html = buildEventNotificationHtml({
        title: subject,
        referenceNumber: String(booking.reference_number),
        lines: [
          { label: 'العميل', value: String(booking.customer_name) },
          { label: 'رقم الجوال', value: String(booking.customer_phone) },
          { label: 'المدينة', value: cityName },
          ...(booking.hall_name ? [{ label: 'القاعة', value: String(booking.hall_name) }] : []),
          ...(booking.event_date
            ? [
                {
                  label: 'تاريخ المناسبة',
                  value: `${booking.event_date}${booking.start_time ? ` (${booking.start_time})` : ''}`,
                },
              ]
            : []),
          { label: 'الإجمالي', value: `${booking.total_amount} ر.س` },
        ],
        adminUrl,
      });

      let result;
      try {
        result = await sendEmailMessage(
          cfg,
          {
            to: cfg.recipientEmail,
            subject,
            html,
            text: `${subject}\nالمرجع: ${booking.reference_number}\nالعميل: ${booking.customer_name}\nالجوال: ${booking.customer_phone}\nالقاعة: ${booking.hall_name}`,
            adminUrl,
          },
          env,
          smtpAdapter
        );
      } catch (sendErr) {
        await admin
          .from('email_notifications')
          .update({
            status: 'failed',
            error_message: safePublicError(sendErr, 'تعذر إرسال البريد الإلكتروني'),
          })
          .eq('id', claimId);
        throw sendErr;
      }

      const sentAt = new Date().toISOString();
      await admin
        .from('email_notifications')
        .update({
          status: 'accepted',
          provider_message_id: result.messageId || '',
          sent_at: sentAt,
          error_message: '',
        })
        .eq('id', claimId);
      await updateEmailSettingsRuntimeStatus(admin, {
        lastSentAt: sentAt,
        lastSentMessageId: result.messageId || '',
        lastSentSubject: subject,
        lastSentRecipient: cfg.recipientEmail,
        lastDeliveryStatus: 'accepted',
      });

      return c.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      return c.json({ ok: false, error: safePublicError(err, 'تعذر الإرسال') }, 400);
    }
  });

  // Admin: Read Email Settings (NEVER returns secret keys or passwords)
  app.get('/api/admin/email-settings', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(cfg) });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر قراءة إعدادات البريد') },
        500
      );
    }
  });

  // Admin: Save Email Settings safely on server
  app.put('/api/admin/email-settings', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }

      const b = await readJsonBody(c);
      const provider = b.provider === 'smtp' ? 'smtp' : 'resend';
      const recipientEmail = String(b.recipientEmail || DEFAULT_RECIPIENT_EMAIL).trim();
      if (!isValidEmailAddress(recipientEmail)) {
        return c.json({ error: 'يرجى إدخال بريد إلكتروني مستلم صحيح.' }, 400);
      }

      const senderEmail = String(b.senderEmail || '').trim().slice(0, 254);
      if (senderEmail && !isValidEmailAddress(senderEmail)) {
        return c.json({ error: 'بريد المرسل غير صالح.' }, 400);
      }
      const fromName =
        String(b.fromName || DEFAULT_FROM_NAME)
          .replace(/[\r\n<>"]/g, '')
          .trim()
          .slice(0, 80) || DEFAULT_FROM_NAME;
      const replyTo = String(b.replyTo || '').trim().slice(0, 254);
      if (replyTo && !isValidEmailAddress(replyTo)) {
        return c.json({ error: 'بريد الرد (Reply-To) غير صالح.' }, 400);
      }

      const derivedDomain = isResendTestAddress(senderEmail)
        ? ''
        : extractDomainFromAddress(senderEmail);
      const sendingDomain = String(b.sendingDomain || derivedDomain || '')
        .trim()
        .toLowerCase()
        .slice(0, 253);
      if (sendingDomain && !isValidDomainName(sendingDomain)) {
        return c.json({ error: 'نطاق الإرسال غير صالح.' }, 400);
      }

      if (provider === 'resend' && senderEmail) {
        const senderDom = extractDomainFromAddress(senderEmail);
        if (isConsumerEmailDomain(senderDom)) {
          return c.json(
            {
              error: `لا يمكن استخدام (${senderDom}) كنطاق إرسال في Resend؛ يجب توثيق نطاق خاص أو استخدام عنوان اختبار Resend (onboarding@resend.dev).`,
            },
            400
          );
        }
      }

      const currentCfg = await resolveEmailConfig(admin, env);
      const prefs = normalizeNotificationPreferences(b.notificationPreferences);
      const payload = {
        id: 'main',
        service_name: 'Resend',
        provider,
        recipient_email: recipientEmail,
        sender_email: senderEmail,
        from_name: fromName,
        reply_to: replyTo,
        sending_domain: sendingDomain,
        domain_status: isResendTestAddress(senderEmail)
          ? 'test_mode'
          : !sendingDomain
            ? 'needs_setup'
            : undefined,
        connection_status:
          !currentCfg.resendApiKey && provider === 'resend' ? 'needs_setup' : undefined,
        webhooks_enabled: Boolean(b.webhooksEnabled),
        // SMTP host/port/user are environment-only; clear legacy DB values.
        smtp_host: '',
        smtp_port: 587,
        smtp_secure: false,
        smtp_user: '',
        notifications_enabled: b.notificationsEnabled !== false,
        notification_preferences: prefs,
      };

      const cleanPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(payload).filter(([, v]) => v !== undefined)
      );

      const { error } = await admin.from('email_settings').upsert(cleanPayload, { onConflict: 'id' });
      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      await admin.from('audit_logs').insert({
        id: `log-${crypto.randomUUID()}`,
        actor_uid: auth.user.id,
        actor_email: auth.user.email || 'admin',
        action: 'update_email_settings',
        entity_type: 'email_settings',
        entity_id: 'main',
        details: `provider=${payload.provider}, recipient=${payload.recipient_email}, domain=${sendingDomain}, enabled=${payload.notifications_enabled}`,
      });

      const resolved = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر حفظ إعدادات البريد') },
        500
      );
    }
  });

  // Admin: Enable / Disable Order Email Notifications explicitly
  app.patch('/api/admin/email-settings/toggle', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const body = await readJsonBody(c);
      const enabled = Boolean(body.notificationsEnabled);
      const { error } = await admin
        .from('email_settings')
        .upsert({ id: 'main', notifications_enabled: enabled }, { onConflict: 'id' });
      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }
      const resolved = await resolveEmailConfig(admin, env);
      return c.json({ settings: toPublicEmailSettingsView(resolved) });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'تعذر تحديث حالة الإشعارات') },
        500
      );
    }
  });

  // Admin: Test Email Provider Connection (REAL check against Resend API)
  app.post('/api/admin/email-test', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      const limited = await enforceRateLimit(c, admin, 'email_test', auth.user.id, 20);
      if (limited) return limited;
      const cfg = await resolveEmailConfig(admin, env);
      const result = await testEmailConnection(cfg, admin, smtpAdapter);
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      if (!result.ok) {
        return c.json({ ...result, settings: updated }, 400);
      }
      return c.json({ ...result, settings: updated });
    } catch (err) {
      return c.json(
        {
          ok: false,
          details: safePublicError(err, 'فشل اختبار اتصال البريد'),
        },
        400
      );
    }
  });

  // Admin: Verify Sending Domain & Fetch Live DNS Records from Resend
  app.post('/api/admin/email-verify-domain', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      const limited = await enforceRateLimit(c, admin, 'email_verify_domain', auth.user.id, 20);
      if (limited) return limited;
      const cfg = await resolveEmailConfig(admin, env);
      const body = await readJsonBody(c);
      const explicitDomain = typeof body.domain === 'string' ? body.domain.trim() : undefined;
      const result = await verifySendingDomainWithResend(cfg, admin, explicitDomain);
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      return c.json({ ...result, settings: updated }, result.ok ? 200 : 400);
    } catch (err) {
      return c.json(
        {
          ok: false,
          details: safePublicError(err, 'تعذر التحقق من نطاق الإرسال'),
        },
        500
      );
    }
  });

  // Admin: Read Email Notification Logs
  app.get('/api/admin/email-logs', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const { data, error } = await admin
        .from('email_notifications')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }
      /* eslint-disable @typescript-eslint/no-explicit-any */
      const logs = (data || []).map((r: any) => ({
        id: r.id,
        orderId: r.order_id || '',
        orderNumber: r.order_number || '',
        notificationType: r.notification_type || 'new_order',
        recipientEmail: r.recipient_email,
        subject: r.subject,
        provider: r.provider,
        status: r.status,
        providerMessageId: r.provider_message_id || '',
        errorMessage: r.error_message || '',
        retryCount: Number(r.retry_count || 0),
        webhookEvent: r.webhook_event || '',
        sentAt: r.sent_at || null,
        deliveredAt: r.delivered_at || null,
        createdAt: r.created_at,
      }));
      /* eslint-enable @typescript-eslint/no-explicit-any */
      return c.json({ logs });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر تحميل سجل الإشعارات') }, 500);
    }
  });

  // Admin: Send Test Notification Email
  app.post('/api/admin/email-send-test', async (c) => {
    const env = getEnv(c);
    try {
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      const limited = await enforceRateLimit(c, admin, 'email_send_test', auth.user.id, 10);
      if (limited) return limited;
      const cfg = await resolveEmailConfig(admin, env);
      const targetEmail = cfg.recipientEmail || DEFAULT_RECIPIENT_EMAIL;
      const adminUrl = `${getAppOrigin(c, env, defaultPort)}/admin/email-settings`;
      const result = await sendEmailMessage(
        cfg,
        {
          to: targetEmail,
          subject: TEST_EMAIL_SUBJECT,
          html: buildTestEmailHtml(cfg, adminUrl),
          text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
          adminUrl,
          edgeFunctionName: 'send-test-email',
        },
        env,
        smtpAdapter
      );
      const sentAt = new Date().toISOString();
      await recordEmailNotification(admin, {
        orderId: '',
        orderNumber: 'TEST-EMAIL',
        notificationType: 'test_email',
        recipientEmail: targetEmail,
        subject: TEST_EMAIL_SUBJECT,
        provider: result.via || cfg.provider,
        status: 'accepted',
        providerMessageId: result.messageId || '',
        errorMessage: '',
        sentAt,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        connectionStatus: 'connected',
        lastSentAt: sentAt,
        lastSentMessageId: result.messageId || '',
        lastSentSubject: TEST_EMAIL_SUBJECT,
        lastSentRecipient: targetEmail,
        lastDeliveryStatus: 'accepted',
        lastError: '',
      });
      const updated = admin
        ? toPublicEmailSettingsView(await resolveEmailConfig(admin, env))
        : undefined;
      return c.json({
        ok: true,
        messageId: result.messageId || '',
        recipientEmail: targetEmail,
        deliveryNote:
          'تم قبول الرسالة للإرسال لدى Resend بنجاح. يتم تأكيد وصولها لصندوق البريد عبر Webhooks أو بمراجعة البريد الوارد.',
        settings: updated,
      });
    } catch (err) {
      const admin = getSupabaseAdmin(env);
      const cfg = await resolveEmailConfig(admin, env);
      const errMsg = safePublicError(err, 'فشل إرسال الرسالة التجريبية');
      await recordEmailNotification(admin, {
        orderId: '',
        orderNumber: 'TEST-EMAIL',
        notificationType: 'test_email',
        recipientEmail: cfg.recipientEmail || DEFAULT_RECIPIENT_EMAIL,
        subject: TEST_EMAIL_SUBJECT,
        provider: cfg.provider,
        status: 'failed',
        errorMessage: errMsg,
      });
      await updateEmailSettingsRuntimeStatus(admin, {
        lastError: errMsg,
        lastDeliveryStatus: 'failed',
      });
      return c.json(
        {
          ok: false,
          error: errMsg,
        },
        400
      );
    }
  });

  // Admin: Retry ALL Failed / Pending-Retry Emails
  app.post('/api/admin/email-retry-failed', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const limited = await enforceRateLimit(c, admin, 'email_retry_failed', auth.user.id, 5);
      if (limited) return limited;

      const { data: failedLogs, error } = await admin
        .from('email_notifications')
        .select('*')
        .in('status', ['failed', 'pending_retry'])
        .order('created_at', { ascending: false })
        .limit(20);

      if (error) {
        return c.json({ error: safePublicError(error, 'تعذر إتمام الطلب.') }, 400);
      }

      const items = failedLogs || [];
      let succeeded = 0;
      let failed = 0;
      let skipped = 0;
      const appOrigin = getAppOrigin(c, env, defaultPort);

      for (const row of items) {
        if (Number(row.retry_count || 0) >= 5) {
          skipped++;
          continue;
        }
        const nextRetryCount = Number(row.retry_count || 0) + 1;
        if (row.order_id && row.notification_type === 'new_order') {
          const { data: ordRow } = await admin
            .from('package_orders')
            .select('*')
            .eq('id', row.order_id)
            .maybeSingle();

          if (!ordRow) {
            skipped++;
            continue;
          }
          const order = mapPackageOrderRow(ordRow);
          const outcome = await dispatchOrderEmail(admin, order, appOrigin, env, {
            existingLogId: row.id,
            retryCount: nextRetryCount,
          });
          if (outcome.skippedDuplicate) {
            await admin
              .from('email_notifications')
              .update({
                status: 'accepted',
                error_message: 'تم تخطي التكرار لوجود إرسال مقبول مسبقاً للطلب',
              })
              .eq('id', row.id);
            skipped++;
          } else if (outcome.emailStatus === 'sent') {
            succeeded++;
          } else {
            failed++;
          }
        } else if (row.notification_type === 'test_email') {
          const { data: claimedTest, error: claimTestErr } = await admin
            .from('email_notifications')
            .update({ status: 'sending', retry_count: nextRetryCount, error_message: '' })
            .eq('id', row.id)
            .in('status', ['failed', 'pending_retry'])
            .select('id')
            .maybeSingle();
          if (claimTestErr || !claimedTest) {
            skipped++;
            continue;
          }
          try {
            const cfg = await resolveEmailConfig(admin, env);
            const targetEmail = cfg.recipientEmail;
            const adminUrl = `${appOrigin}/admin/email-settings`;
            const resSend = await sendEmailMessage(
              cfg,
              {
                to: targetEmail,
                subject: TEST_EMAIL_SUBJECT,
                html: buildTestEmailHtml(cfg, adminUrl),
                text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
                adminUrl,
                edgeFunctionName: 'retry-failed-email',
              },
              env,
              smtpAdapter
            );
            await recordEmailNotification(admin, {
              id: row.id,
              orderId: '',
              orderNumber: String(row.order_number || 'TEST-EMAIL'),
              notificationType: 'test_email',
              recipientEmail: targetEmail,
              subject: TEST_EMAIL_SUBJECT,
              provider: resSend.via || cfg.provider,
              status: 'accepted',
              providerMessageId: resSend.messageId || '',
              retryCount: nextRetryCount,
              errorMessage: '',
              sentAt: new Date().toISOString(),
            });
            succeeded++;
          } catch (retryErr) {
            await admin
              .from('email_notifications')
              .update({
                status: 'failed',
                retry_count: nextRetryCount,
                error_message:
                  safePublicError(retryErr, 'فشلت إعادة المحاولة'),
              })
              .eq('id', row.id);
            failed++;
          }
        } else {
          skipped++;
        }
      }

      return c.json({
        ok: true,
        total: items.length,
        succeeded,
        failed,
        skipped,
      });
    } catch (err) {
      return c.json({ error: safePublicError(err, 'تعذر إعادة المحاولة') }, 500);
    }
  });

  // Admin: Retry single log entry
  app.post('/api/admin/email-logs/:logId/retry', async (c) => {
    try {
      const env = getEnv(c);
      const auth = await authenticateRequest(c, env);
      if (!auth || !(await verifyAdminCaller(env, auth.user, 'super_admin'))) {
        return c.json({ error: 'صلاحية الإدارة مطلوبة.' }, 403);
      }
      const admin = getSupabaseAdmin(env);
      if (!admin) {
        return c.json({ error: 'إعدادات Supabase غير مكتملة.' }, 503);
      }
      const logId = String(c.req.param('logId') || '').trim();
      const limited = await enforceRateLimit(
        c,
        admin,
        'email_retry_log',
        `${auth.user.id}:${logId}`,
        5
      );
      if (limited) return limited;
      const { data: row } = await admin
        .from('email_notifications')
        .select('*')
        .eq('id', logId)
        .maybeSingle();

      if (!row) {
        return c.json({ error: 'سجل الرسالة غير موجود.' }, 404);
      }

      if (Number(row.retry_count || 0) >= 5) {
        return c.json({ error: 'تم بلوغ الحد الأقصى لمحاولات إعادة الإرسال.' }, 409);
      }
      const appOrigin = getAppOrigin(c, env, defaultPort);
      const nextRetryCount = Number(row.retry_count || 0) + 1;
      if (row.order_id && row.notification_type === 'new_order') {
        const { data: ordRow } = await admin
          .from('package_orders')
          .select('*')
          .eq('id', row.order_id)
          .maybeSingle();
        if (!ordRow) {
          return c.json({ error: 'الطلب المرتبط غير موجود.' }, 404);
        }
        const outcome = await dispatchOrderEmail(
          admin,
          mapPackageOrderRow(ordRow),
          appOrigin,
          env,
          { existingLogId: logId, retryCount: nextRetryCount }
        );
        return c.json({ ok: outcome.emailStatus === 'sent', ...outcome });
      }

      const { data: claimedNonOrder, error: claimNonOrderErr } = await admin
        .from('email_notifications')
        .update({ status: 'sending', retry_count: nextRetryCount, error_message: '' })
        .eq('id', logId)
        .in('status', ['failed', 'pending_retry'])
        .select('id')
        .maybeSingle();

      if (claimNonOrderErr || !claimedNonOrder) {
        return c.json({ ok: true, skippedDuplicate: true });
      }

      const cfg = await resolveEmailConfig(admin, env);
      const targetEmail = cfg.recipientEmail;
      const adminUrl = `${appOrigin}/admin/email-settings`;
      let result;
      try {
        result = await sendEmailMessage(
          cfg,
          {
            to: targetEmail,
            subject: TEST_EMAIL_SUBJECT,
            html: buildTestEmailHtml(cfg, adminUrl),
            text: `${TEST_EMAIL_SUBJECT}\n\n${TEST_EMAIL_TEXT}`,
          adminUrl,
            edgeFunctionName: 'retry-failed-email',
          },
          env,
          smtpAdapter
        );
      } catch (retryErr) {
        await admin
          .from('email_notifications')
          .update({
            status: 'failed',
            retry_count: nextRetryCount,
            error_message: safePublicError(retryErr, 'فشلت إعادة الإرسال'),
          })
          .eq('id', logId);
        throw retryErr;
      }
      const sentAt = new Date().toISOString();
      await recordEmailNotification(admin, {
        id: logId,
        orderId: String(row.order_id || ''),
        orderNumber: String(row.order_number || ''),
        notificationType: String(row.notification_type || 'test_email'),
        recipientEmail: targetEmail,
        subject: TEST_EMAIL_SUBJECT,
        provider: result.via || cfg.provider,
        status: 'accepted',
        providerMessageId: result.messageId || '',
        retryCount: nextRetryCount,
        errorMessage: '',
        sentAt,
      });
      return c.json({ ok: true, messageId: result.messageId || '' });
    } catch (err) {
      return c.json({ ok: false, error: safePublicError(err, 'فشلت إعادة الإرسال') }, 400);
    }
  });

  // Resend Webhooks Receiver (Verifies Svix Signature — REJECTS unverified requests)
  app.post('/api/webhooks/resend', async (c) => {
    try {
      const env = getEnv(c);
      const admin = getSupabaseAdmin(env);
      const secret = env.RESEND_WEBHOOK_SECRET || '';
      if (!secret) {
        return c.json({ error: 'Webhook secret not configured.' }, 401);
      }

      const rawBody = await readLimitedRequestText(c.req.raw, MAX_JSON_BODY_BYTES);
      const svixId = String(c.req.header('svix-id') || '');
      const svixTimestamp = String(c.req.header('svix-timestamp') || '');
      const svixSignature = String(c.req.header('svix-signature') || '');

      const isValid = await verifyResendWebhookSignature({
        rawBody,
        svixId,
        svixTimestamp,
        svixSignature,
        secret,
      });

      if (!isValid) {
        return c.json({ error: 'Invalid webhook signature.' }, 401);
      }

      const parsed = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const eventType = String(parsed.type || '').slice(0, 80);
      const eventData = (parsed.data || {}) as Record<string, unknown>;
      const emailId = String(eventData?.email_id || '').trim().slice(0, 160);

      if (admin && svixId) {
        const { error: dedupeErr } = await admin.from('webhook_events').insert({
          provider: 'resend',
          event_id: svixId.slice(0, 160),
          event_type: eventType,
        });
        if (dedupeErr?.code === '23505') {
          return c.json({ received: true, duplicate: true });
        }
        if (dedupeErr) {
          return c.json({ error: 'Webhook processing failed' }, 500);
        }
      }

      if (admin && emailId && eventType) {
        const updateInfo = mapWebhookEventToLogUpdate(eventType, eventData);
        const logPatch: Record<string, unknown> = { webhook_event: eventType };
        if (updateInfo.status) logPatch.status = updateInfo.status;
        if (updateInfo.errorMessage !== undefined) logPatch.error_message = updateInfo.errorMessage;
        if (updateInfo.deliveredAt) logPatch.delivered_at = updateInfo.deliveredAt;

        let updateQuery = admin
          .from('email_notifications')
          .update(logPatch)
          .eq('provider_message_id', emailId);
        if (updateInfo.status === 'delivered') {
          updateQuery = updateQuery.in('status', [
            'sending',
            'accepted',
            'sent',
            'pending_retry',
            'failed',
          ]);
        } else if (updateInfo.status === 'failed') {
          updateQuery = updateQuery.in('status', [
            'sending',
            'accepted',
            'sent',
            'pending_retry',
          ]);
        } else if (updateInfo.status === 'accepted') {
          updateQuery = updateQuery.in('status', ['sending', 'pending_retry']);
        } else {
          updateQuery = updateQuery.in('status', ['sending', 'accepted', 'sent']);
        }
        const { error: updateErr } = await updateQuery;
        if (updateErr) {
          return c.json({ error: 'Webhook processing failed' }, 500);
        }

        if (updateInfo.status === 'delivered') {
          await updateEmailSettingsRuntimeStatus(admin, {
            lastDeliveryStatus: 'delivered',
            lastError: '',
          });
        } else if (updateInfo.status === 'failed' && updateInfo.errorMessage) {
          await updateEmailSettingsRuntimeStatus(admin, {
            lastDeliveryStatus: 'failed',
            lastError: updateInfo.errorMessage,
          });
        }
      }

      return c.json({ received: true });
    } catch (err) {
      return c.json(
        { error: safePublicError(err, 'Webhook processing failed') },
        400
      );
    }
  });

  app.all('/api/*', (c) => c.json({ error: 'المسار غير موجود.' }, 404));

  return app;
}

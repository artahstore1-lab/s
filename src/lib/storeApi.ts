import {
  DEFAULT_HERO_BANNERS,
  DEFAULT_PROMO_BANNER,
  DEFAULT_STORE_SETTINGS,
  INITIAL_FAQS,
  INITIAL_PACKAGES,
  INITIAL_REVIEWS,
  INITIAL_SERVICES,
  INITIAL_STAFF,
} from '../data/seedCatalog';
import { getAccessToken, getSupabaseClient, initSupabaseClient } from './supabase';
import type {
  AdminRole,
  AppNotification,
  AuditLog,
  AvailabilityDay,
  BankTransferRecord,
  Booking,
  BookingStatus,
  CartItem,
  CityCode,
  CustomerProfile,
  DepositMode,
  DepositStatus,
  DepositType,
  EmailNotificationLog,
  EmailNotificationPreferences,
  EmailProvider,
  EmailSettingsView,
  FaqItem,
  OrderPaymentStatus,
  PackageItem,
  PackageOrderRecord,
  PackageOrderStatus,
  PackageServiceLink,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
  ResendDnsRecord,
  ResendDomainStatus,
  ReviewItem,
  ServiceItem,
  StaffMember,
  StoreBankDetails,
  StoreSettings,
} from '../types/ertah';

// ---------------------------------------------------------------------------
// Formatting & Link Builders
// ---------------------------------------------------------------------------
export function buildWhatsappLink(phone: string, message?: string): string {
  const digits = phone.replace(/\D/g, '');
  const intl = digits.startsWith('0')
    ? `966${digits.slice(1)}`
    : digits.startsWith('966')
      ? digits
      : `966${digits}`;
  const base = `https://wa.me/${intl}`;
  return message ? `${base}?text=${encodeURIComponent(message)}` : base;
}

export function buildSnapchatLink(username: string): string {
  return `https://www.snapchat.com/add/${encodeURIComponent(username.replace(/^@/, ''))}`;
}

export function buildTiktokLink(username: string): string {
  return `https://www.tiktok.com/@${encodeURIComponent(username.replace(/^@/, ''))}`;
}

export function formatPrice(price: number | null | undefined): string {
  if (price === null || price === undefined || Number.isNaN(price)) {
    return 'السعر يُحدَّد من الإدارة';
  }
  return `${new Intl.NumberFormat('ar-SA').format(price)} ر.س`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${rand}`;
}

export function formatTimestamp(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    return ((value as { seconds?: number }).seconds || 0) * 1000;
  }
  return 0;
}

export async function compressImageToDataUrl(
  file: File,
  maxDim = 1100,
  quality = 0.8
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('ملف الصورة غير صالح'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('تعذر معالجة الصورة'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve(dataUrl.length > 650000 ? canvas.toDataURL('image/jpeg', 0.62) : dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

// ---------------------------------------------------------------------------
// PostgreSQL Row Mappers (snake_case <-> camelCase)
// ---------------------------------------------------------------------------
/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapPackageRow(row: any): PackageItem {
  const rawDepVal = row.deposit_value;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    subtitle: row.subtitle || '',
    description: row.description,
    tier: row.tier,
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    isActive: Boolean(row.is_active),
    isVisible: row.is_visible === undefined || row.is_visible === null ? true : Boolean(row.is_visible),
    isMostPopular: Boolean(row.is_most_popular),
    duration: row.duration || '',
    cities: Array.isArray(row.cities) && row.cities.length > 0 ? row.cities : ['makkah', 'jeddah'],
    imageUrl: row.image_url || '',
    features: Array.isArray(row.features) ? row.features : [],
    deliverables: Array.isArray(row.deliverables) ? row.deliverables : [],
    serviceIds: Array.isArray(row.service_ids) ? row.service_ids : [],
    depositMode: (row.deposit_mode || 'inherit') as DepositMode,
    depositValue:
      rawDepVal === null || rawDepVal === undefined ? null : Number(rawDepVal),
    requiresSchedule: row.requires_schedule === undefined || row.requires_schedule === null ? true : Boolean(row.requires_schedule),
    requiresHall: row.requires_hall === undefined || row.requires_hall === null ? true : Boolean(row.requires_hall),
    requiresGuestInfo: Boolean(row.requires_guest_info),
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPackageServiceRow(row: any): PackageServiceLink {
  return {
    id: row.id,
    packageId: row.package_id,
    serviceId: row.service_id,
    quantity: Number(row.quantity || 1),
    note: row.note || '',
    sortOrder: Number(row.sort_order || 0),
  };
}

export function mapServiceRow(row: any): ServiceItem {
  const rawDepVal = row.deposit_value;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category,
    description: row.description,
    details: Array.isArray(row.details) ? row.details : [],
    pricingType: row.pricing_type,
    unitLabel: row.unit_label || 'للمناسبة',
    price: row.price === null || row.price === undefined ? null : Number(row.price),
    allowQuantity: Boolean(row.allow_quantity),
    maxQuantity: row.max_quantity ? Number(row.max_quantity) : 20,
    cities: Array.isArray(row.cities) ? row.cities : ['makkah', 'jeddah'],
    isActive: Boolean(row.is_active),
    imageUrl: row.image_url || '',
    depositMode: (row.deposit_mode || 'inherit') as DepositMode,
    depositValue:
      rawDepVal === null || rawDepVal === undefined ? null : Number(rawDepVal),
    requiresSchedule: row.requires_schedule === undefined || row.requires_schedule === null ? true : Boolean(row.requires_schedule),
    requiresHall: row.requires_hall === undefined || row.requires_hall === null ? true : Boolean(row.requires_hall),
    requiresGuestInfo: Boolean(row.requires_guest_info),
    sortOrder: Number(row.sort_order || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapFaqRow(row: any): FaqItem {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    category: row.category || '',
    sortOrder: Number(row.sort_order || 0),
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
}

export function mapReviewRow(row: any): ReviewItem {
  return {
    id: row.id,
    customerName: row.customer_name,
    city: row.city,
    eventType: row.event_type,
    rating: Number(row.rating || 5),
    comment: row.comment,
    isApproved: Boolean(row.is_approved),
    createdAt: row.created_at,
  };
}

export function mapAvailabilityRow(row: any): AvailabilityDay {
  return {
    id: row.id,
    date: row.date,
    city: row.city,
    isBlocked: Boolean(row.is_blocked),
    blockedSlots: Array.isArray(row.blocked_slots) ? row.blocked_slots : [],
    bookedSlots: Array.isArray(row.booked_slots) ? row.booked_slots : [],
    maxBookingsPerSlot: Number(row.max_bookings_per_slot || 1),
    note: row.note || '',
    updatedAt: row.updated_at,
  };
}

export function mapSettingsRow(row: any): StoreSettings {
  const rawBanners = Array.isArray(row.hero_banners) && row.hero_banners.length > 0
    ? row.hero_banners
    : DEFAULT_HERO_BANNERS;
  const rawPromo =
    row.promo_banner && typeof row.promo_banner === 'object' && row.promo_banner.title
      ? row.promo_banner
      : DEFAULT_PROMO_BANNER;
  const rawDepVal = row.deposit_value;

  return {
    id: row.id || 'main',
    storeNameAr: row.store_name_ar || 'ارتاح',
    storeNameEn: row.store_name_en || 'ERTAH',
    whatsapp: row.whatsapp || '0569035974',
    snapchat: row.snapchat || 'mmnw_an',
    tiktok: row.tiktok || 'zsmnw2',
    cities: Array.isArray(row.cities) ? row.cities : ['makkah', 'jeddah'],
    workingHours: row.working_hours || '',
    bankName: row.bank_name || '',
    bankAccountName: row.bank_account_name || '',
    bankAccountNumber: row.bank_account_number || '',
    bankIban: row.bank_iban || '',
    cashPaymentPolicy:
      row.cash_payment_policy ||
      'الدفع نقداً عند الاتفاق أو وقت تنفيذ المناسبة دون أي رسوم إضافية.',
    depositEnabled: Boolean(row.deposit_enabled),
    depositType: (row.deposit_type === 'fixed' ? 'fixed' : 'percentage') as DepositType,
    depositValue:
      rawDepVal === null || rawDepVal === undefined || rawDepVal === ''
        ? null
        : Number(rawDepVal),
    heroTitle: row.hero_title || '',
    heroSubtitle: row.hero_subtitle || '',
    heroImageUrl: row.hero_image_url || '',
    heroBanners: rawBanners,
    promoBanner: rawPromo,
    aboutContent: row.about_content || '',
    bookingPolicy: row.booking_policy || '',
    cancellationPolicy: row.cancellation_policy || '',
    termsOfUse: row.terms_of_use || '',
    privacyPolicy: row.privacy_policy || '',
    updatedAt: row.updated_at,
  };
}

export function mapProfileRow(row: any): CustomerProfile {
  return {
    uid: row.uid,
    fullName: row.full_name || 'عميل ارتاح',
    phone: row.phone || '',
    phoneVerified: Boolean(row.phone_verified),
    city: (row.city as CityCode | '') || '',
    email: row.email || '',
    updatedAt: row.updated_at,
  };
}

export function mapBookingRow(row: any): Booking {
  const totalAmount = Number(row.total_amount || 0);
  const depositRequired = Number(row.deposit_required || 0);
  const paidAmount = Number(row.paid_amount || 0);
  const remainingAmount =
    row.remaining_amount !== undefined && row.remaining_amount !== null
      ? Number(row.remaining_amount)
      : Math.max(0, totalAmount - paidAmount);
  const depositStatus: DepositStatus =
    row.deposit_status || (depositRequired > 0 ? 'awaiting_deposit' : 'not_required');

  return {
    id: row.id,
    referenceNumber: row.reference_number,
    userId: row.user_id,
    city: row.city,
    eventDate: row.event_date || '',
    startTime: row.start_time || '',
    endTime: row.end_time || '',
    durationHours: row.duration_hours ? Number(row.duration_hours) : 6,
    hallName: row.hall_name || '',
    hallAddress: row.hall_address || '',
    guestCount: Number(row.guest_count || 0),
    eventType: row.event_type || '',
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email || '',
    notes: row.notes || '',
    itemsSummary: Array.isArray(row.items_summary) ? row.items_summary : [],
    totalAmount,
    depositRequired,
    paidAmount,
    remainingAmount,
    depositStatus,
    status: row.status,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,
    adminNotes: row.admin_notes || '',
    assignedStaffIds: Array.isArray(row.assigned_staff_ids) ? row.assigned_staff_ids : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPaymentRow(row: any): PaymentRecord {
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

export function mapTransferRow(row: any): BankTransferRecord {
  return {
    id: row.id,
    bookingId: row.booking_id,
    paymentId: row.payment_id,
    userId: row.user_id,
    bankName: row.bank_name || '',
    accountHolder: row.account_holder || '',
    transferRef: row.transfer_ref || '',
    receiptDataUrl: row.receipt_path || row.receipt_data_url || '',
    status: row.status,
    reviewNotes: row.review_notes || '',
    reviewedBy: row.reviewed_by || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapStaffRow(row: any): StaffMember {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    phone: row.phone || '',
    city: row.city,
    specialty: row.specialty || '',
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapNotificationRow(row: any): AppNotification {
  return {
    id: row.id,
    targetRole: row.target_role,
    userId: row.user_id,
    createdBy: row.created_by,
    title: row.title,
    message: row.message,
    type: row.type,
    relatedBookingId: row.related_booking_id || '',
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

export function mapAuditLogRow(row: any): AuditLog {
  return {
    id: row.id,
    actorUid: row.actor_uid,
    actorEmail: row.actor_email,
    action: row.action,
    entityType: row.entity_type,
    entityId: row.entity_id,
    details: row.details || '',
    createdAt: row.created_at,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function requireSupabase() {
  const client = getSupabaseClient();
  if (!client) {
    throw new Error('قاعدة بيانات Supabase غير متصلة بعد. يرجى إكمال إعداد مفاتيح Supabase أولاً.');
  }
  return client;
}

// ---------------------------------------------------------------------------
// Seed & Account Helpers
// ---------------------------------------------------------------------------
export async function seedInitialDatabaseIfEmpty(): Promise<void> {
  const supabase = await initSupabaseClient();
  if (!supabase) return;

  try {
    const [{ count: pkgCount }, { count: svcCount }] = await Promise.all([
      supabase.from('packages').select('id', { count: 'exact', head: true }),
      supabase.from('services').select('id', { count: 'exact', head: true }),
    ]);

    if (!pkgCount) {
      const { error: pkgSeedErr } = await supabase.from('packages').upsert(
        INITIAL_PACKAGES.map((p) => ({
          id: p.id,
          slug: p.slug,
          name: p.name,
          subtitle: p.subtitle || '',
          description: p.description,
          tier: p.tier,
          price: p.price,
          is_active: p.isActive,
          is_visible: p.isVisible ?? true,
          is_most_popular: p.isMostPopular ?? false,
          duration: p.duration || '',
          cities: p.cities || ['makkah', 'jeddah'],
          image_url: p.imageUrl || '',
          features: p.features,
          deliverables: p.deliverables || [],
          service_ids: p.serviceIds || [],
          deposit_mode: p.depositMode || 'inherit',
          deposit_value:
            p.depositMode === 'percentage' || p.depositMode === 'fixed'
              ? p.depositValue ?? null
              : null,
          requires_schedule: p.requiresSchedule !== false,
          requires_hall: p.requiresHall !== false,
          requires_guest_info: Boolean(p.requiresGuestInfo),
          sort_order: p.sortOrder,
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (pkgSeedErr) console.error('Packages seed error:', pkgSeedErr.message);
    }

    if (!svcCount) {
      const { error: svcSeedErr } = await supabase.from('services').upsert(
        INITIAL_SERVICES.map((s) => ({
          id: s.id,
          slug: s.slug,
          name: s.name,
          category: s.category,
          description: s.description,
          details: s.details,
          pricing_type: s.pricingType,
          unit_label: s.unitLabel || 'للمناسبة',
          price: s.price,
          allow_quantity: s.allowQuantity,
          max_quantity: s.maxQuantity || 20,
          cities: s.cities,
          is_active: s.isActive,
          image_url: s.imageUrl || '',
          deposit_mode: s.depositMode || 'inherit',
          deposit_value:
            s.depositMode === 'percentage' || s.depositMode === 'fixed'
              ? s.depositValue ?? null
              : null,
          requires_schedule: s.requiresSchedule !== false,
          requires_hall: s.requiresHall !== false,
          requires_guest_info: Boolean(s.requiresGuestInfo),
          sort_order: s.sortOrder,
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (svcSeedErr) console.error('Services seed error:', svcSeedErr.message);
    }

    const { error: settingsSeedErr } = await supabase.from('store_settings').upsert(
      {
        id: 'main',
        store_name_ar: DEFAULT_STORE_SETTINGS.storeNameAr,
        store_name_en: DEFAULT_STORE_SETTINGS.storeNameEn,
        whatsapp: DEFAULT_STORE_SETTINGS.whatsapp,
        snapchat: DEFAULT_STORE_SETTINGS.snapchat,
        tiktok: DEFAULT_STORE_SETTINGS.tiktok,
        cities: DEFAULT_STORE_SETTINGS.cities,
        working_hours: DEFAULT_STORE_SETTINGS.workingHours || '',
        cash_payment_policy: DEFAULT_STORE_SETTINGS.cashPaymentPolicy || '',
        deposit_enabled: Boolean(DEFAULT_STORE_SETTINGS.depositEnabled),
        deposit_type: DEFAULT_STORE_SETTINGS.depositType === 'fixed' ? 'fixed' : 'percentage',
        deposit_value: DEFAULT_STORE_SETTINGS.depositValue ?? null,
        hero_title: DEFAULT_STORE_SETTINGS.heroTitle || '',
        hero_subtitle: DEFAULT_STORE_SETTINGS.heroSubtitle || '',
        hero_image_url: DEFAULT_STORE_SETTINGS.heroImageUrl || '',
        hero_banners: DEFAULT_STORE_SETTINGS.heroBanners || DEFAULT_HERO_BANNERS,
        promo_banner: DEFAULT_STORE_SETTINGS.promoBanner || DEFAULT_PROMO_BANNER,
        about_content: DEFAULT_STORE_SETTINGS.aboutContent || '',
        booking_policy: DEFAULT_STORE_SETTINGS.bookingPolicy || '',
        cancellation_policy: DEFAULT_STORE_SETTINGS.cancellationPolicy || '',
        terms_of_use: DEFAULT_STORE_SETTINGS.termsOfUse || '',
        privacy_policy: DEFAULT_STORE_SETTINGS.privacyPolicy || '',
      },
      { onConflict: 'id', ignoreDuplicates: true }
    );
    if (settingsSeedErr) console.error('Store settings seed error:', settingsSeedErr.message);

    const { count: faqCount } = await supabase.from('faqs').select('id', { count: 'exact', head: true });
    if (!faqCount) {
      const { error: faqSeedErr } = await supabase.from('faqs').upsert(
        INITIAL_FAQS.map((f) => ({
          id: f.id,
          question: f.question,
          answer: f.answer,
          category: f.category || '',
          sort_order: f.sortOrder,
          is_active: f.isActive,
        })),
        { onConflict: 'id', ignoreDuplicates: true }
      );
      if (faqSeedErr) console.error('FAQs seed error:', faqSeedErr.message);
    }

    if (INITIAL_REVIEWS.length > 0) {
      const { count: revCount } = await supabase.from('reviews').select('id', { count: 'exact', head: true });
      if (!revCount) {
        const { error: revSeedErr } = await supabase.from('reviews').upsert(
          INITIAL_REVIEWS.map((r) => ({
            id: r.id,
            customer_name: r.customerName,
            city: r.city,
            event_type: r.eventType,
            rating: r.rating,
            comment: r.comment,
            is_approved: r.isApproved,
          })),
          { onConflict: 'id', ignoreDuplicates: true }
        );
        if (revSeedErr) console.error('Reviews seed error:', revSeedErr.message);
      }
    }

    if (INITIAL_STAFF.length > 0) {
      const { count: staffCount } = await supabase.from('staff').select('id', { count: 'exact', head: true });
      if (!staffCount) {
        const { error: staffSeedErr } = await supabase.from('staff').upsert(
          INITIAL_STAFF.map((m) => ({
            id: m.id,
            name: m.name,
            role: m.role,
            phone: m.phone || '',
            city: m.city,
            specialty: m.specialty || '',
            is_active: m.isActive,
          })),
          { onConflict: 'id', ignoreDuplicates: true }
        );
        if (staffSeedErr) console.error('Staff seed error:', staffSeedErr.message);
      }
    }
  } catch (error) {
    console.error('Supabase initial seed check:', error);
  }
}

export async function logAdminAudit(
  actorUid: string,
  actorEmail: string,
  action: string,
  entityType: string,
  entityId: string,
  details?: string
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase.from('audit_logs').insert({
    id: generateId('log'),
    actor_uid: actorUid,
    actor_email: actorEmail,
    action,
    entity_type: entityType,
    entity_id: entityId,
    details: details ? details.slice(0, 780) : '',
  });
  if (error) console.error('Audit log error:', error.message);
}

export async function createNotification(payload: {
  targetRole: 'user' | 'admin';
  userId: string;
  createdBy: string;
  title: string;
  message: string;
  type: string;
  relatedBookingId?: string;
}): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase.from('notifications').insert({
    id: generateId('ntf'),
    target_role: payload.targetRole,
    user_id: payload.userId,
    created_by: payload.createdBy,
    title: payload.title.slice(0, 150),
    message: payload.message.slice(0, 480),
    type: payload.type,
    related_booking_id: payload.relatedBookingId || '',
    is_read: false,
  });
  if (error) console.error('Notification insert failed:', error.message);
}

export async function syncUserAccount(
  uid: string,
  email: string,
  displayName?: string | null
): Promise<CustomerProfile> {
  const supabase = requireSupabase();

  const { data: userRow } = await supabase
    .from('users')
    .select('uid')
    .eq('uid', uid)
    .maybeSingle();

  if (!userRow) {
    const { error: userInsErr } = await supabase.from('users').insert({
      uid,
      email,
      role: 'customer',
    });
    if (userInsErr && userInsErr.code !== '23505') {
      throw new Error(userInsErr.message);
    }
  }

  const { data: profileRow } = await supabase
    .from('profiles')
    .select('*')
    .eq('uid', uid)
    .maybeSingle();

  if (!profileRow) {
    const initial: CustomerProfile = {
      uid,
      fullName: displayName?.trim() || email.split('@')[0] || 'عميل ارتاح',
      phone: '',
      phoneVerified: false,
      city: '',
      email,
    };
    const { error: profInsErr } = await supabase.from('profiles').insert({
      uid,
      full_name: initial.fullName,
      phone: '',
      phone_verified: false,
      city: '',
      email,
    });
    if (profInsErr && profInsErr.code !== '23505') {
      throw new Error(profInsErr.message);
    }
    return initial;
  }

  return mapProfileRow(profileRow);
}

export async function updateCustomerProfile(
  uid: string,
  updates: Partial<Pick<CustomerProfile, 'fullName' | 'phone' | 'phoneVerified' | 'city' | 'email'>>
): Promise<void> {
  const supabase = requireSupabase();
  const payload: Record<string, unknown> = {};
  if (updates.fullName !== undefined) payload.full_name = updates.fullName;
  if (updates.phone !== undefined) payload.phone = updates.phone;
  if (updates.phoneVerified !== undefined) payload.phone_verified = updates.phoneVerified;
  if (updates.city !== undefined) payload.city = updates.city;
  if (updates.email !== undefined) payload.email = updates.email;

  const { error } = await supabase.from('profiles').update(payload).eq('uid', uid);
  if (error) throw new Error(error.message);
}

export async function syncCartToDatabase(uid: string, items: CartItem[]): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase.from('carts').upsert(
    {
      user_id: uid,
      items: items.slice(0, 20),
    },
    { onConflict: 'user_id' }
  );
  if (error) console.error('Cart sync error:', error.message);
}

// ---------------------------------------------------------------------------
// Storage Upload Helpers (Public Media & Private Receipts)
// ---------------------------------------------------------------------------
export async function uploadCatalogMedia(folder: string, file: File): Promise<string> {
  const compressedDataUrl = await compressImageToDataUrl(file, 1200, 0.82);
  const token = await getAccessToken();

  if (token) {
    try {
      const resp = await fetch('/api/upload-media', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ folder, dataUrl: compressedDataUrl }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { publicUrl?: string };
        if (data.publicUrl) return data.publicUrl;
      }
    } catch {
      // Fall back to direct Supabase Storage client upload
    }
  }

  const supabase = requireSupabase();
  const blob = await (await fetch(compressedDataUrl)).blob();
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage
    .from('ertah-media')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw new Error(error.message);
  const { data } = supabase.storage.from('ertah-media').getPublicUrl(path);
  return data.publicUrl;
}

export async function getSignedReceiptUrl(pathOrUrl: string): Promise<string> {
  if (!pathOrUrl) return '';
  if (pathOrUrl.startsWith('data:') || pathOrUrl.startsWith('http')) {
    return pathOrUrl;
  }

  const token = await getAccessToken();
  if (token) {
    try {
      const resp = await fetch('/api/admin/signed-receipt-url', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ path: pathOrUrl }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { url?: string };
        if (data.url) return data.url;
      }
    } catch {
      // Fallback below
    }
  }

  const supabase = getSupabaseClient();
  if (!supabase) return '';
  const { data } = await supabase.storage
    .from('ertah-receipts')
    .createSignedUrl(pathOrUrl, 60 * 15);
  return data?.signedUrl || '';
}

// ---------------------------------------------------------------------------
// Customer Booking, Bank Transfer & Cancellation
// ---------------------------------------------------------------------------
export interface CreateBookingInput {
  userId: string;
  city: CityCode;
  eventDate: string;
  startTime: string;
  endTime?: string;
  durationHours?: number;
  hallName?: string;
  hallAddress?: string;
  guestCount?: number | null;
  eventType?: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  notes?: string;
  paymentMethod: PaymentMethod;
  cartItems: CartItem[];
  livePackages: PackageItem[];
  liveServices: ServiceItem[];
}

export async function createBookingWithConflictCheck(
  input: CreateBookingInput
): Promise<{
  bookingId: string;
  paymentId: string;
  referenceNumber: string;
  totalAmount: number;
  depositRequired: number;
  paidAmount: number;
  remainingAmount: number;
  depositStatus: DepositStatus;
}> {
  const supabase = requireSupabase();

  if (input.city !== 'makkah' && input.city !== 'jeddah') {
    throw new Error('الخدمة متاحة حصرياً في مكة المكرمة وجدة فقط.');
  }
  const today = getTodayIsoDate();
  if (input.eventDate && input.eventDate < today) {
    throw new Error('لا يمكن اختيار تاريخ سابق لتاريخ اليوم.');
  }
  if (input.paymentMethod !== 'cash' && input.paymentMethod !== 'bank_transfer') {
    throw new Error('طريقة الدفع المسموحة هي الدفع النقدي أو التحويل البنكي فقط.');
  }
  if (!input.cartItems.length) {
    throw new Error('سلة الطلبات فارغة.');
  }

  const { data, error } = await supabase.rpc('create_ertah_booking', {
    p_city: input.city,
    p_event_date: input.eventDate ? input.eventDate : null,
    p_start_time: input.startTime || '',
    p_end_time: input.endTime || '',
    p_duration_hours: input.durationHours || 6,
    p_hall_name: (input.hallName || '').trim(),
    p_hall_address: (input.hallAddress || '').trim(),
    p_guest_count: input.guestCount ? Number(input.guestCount) : null,
    p_event_type: (input.eventType || '').trim(),
    p_customer_name: input.customerName.trim(),
    p_customer_phone: input.customerPhone.trim(),
    p_customer_email: input.customerEmail?.trim() || '',
    p_notes: input.notes?.trim() || '',
    p_payment_method: input.paymentMethod,
    p_items: input.cartItems.map((i) => ({
      itemType: i.itemType,
      refId: i.refId,
      name: i.name,
      quantity: i.quantity,
    })),
  });

  if (error) {
    throw new Error(error.message);
  }

  const result = data as {
    bookingId: string;
    paymentId: string;
    referenceNumber: string;
    totalAmount: number;
    depositRequired?: number;
    paidAmount?: number;
    remainingAmount?: number;
    depositStatus?: DepositStatus;
  };
  void triggerBookingEmailNotification('new_booking', result.bookingId);
  return {
    bookingId: result.bookingId,
    paymentId: result.paymentId,
    referenceNumber: result.referenceNumber,
    totalAmount: Number(result.totalAmount || 0),
    depositRequired: Number(result.depositRequired || 0),
    paidAmount: Number(result.paidAmount || 0),
    remainingAmount: Number(result.remainingAmount ?? result.totalAmount ?? 0),
    depositStatus: result.depositStatus || (Number(result.depositRequired || 0) > 0 ? 'awaiting_deposit' : 'not_required'),
  };
}

export async function submitBankTransferReceipt(payload: {
  bookingId: string;
  paymentId: string;
  userId: string;
  referenceNumber: string;
  bankName: string;
  accountHolder: string;
  transferRef: string;
  receiptDataUrl: string;
}): Promise<string> {
  const token = await getAccessToken();

  if (token) {
    try {
      const resp = await fetch('/api/upload-receipt', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (resp.ok) {
        const resJson = (await resp.json()) as { transferId?: string };
        if (resJson.transferId) return resJson.transferId;
      } else {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        if (errJson.error) throw new Error(errJson.error);
      }
    } catch (err) {
      if (err instanceof Error && !err.message.includes('Failed to fetch')) {
        throw err;
      }
    }
  }

  // Fallback direct Supabase Storage upload + RPC
  const supabase = requireSupabase();
  const blob = await (await fetch(payload.receiptDataUrl)).blob();
  const storagePath = `${payload.userId}/${payload.bookingId}-${Date.now()}.jpg`;
  const { error: uploadErr } = await supabase.storage
    .from('ertah-receipts')
    .upload(storagePath, blob, { contentType: 'image/jpeg', upsert: false });
  if (uploadErr) throw new Error(uploadErr.message);

  const { data: transferId, error: rpcErr } = await supabase.rpc('submit_ertah_transfer', {
    p_booking_id: payload.bookingId,
    p_payment_id: payload.paymentId,
    p_bank_name: payload.bankName.trim(),
    p_account_holder: payload.accountHolder.trim(),
    p_transfer_ref: payload.transferRef.trim(),
    p_receipt_path: storagePath,
  });

  if (rpcErr) throw new Error(rpcErr.message);
  void triggerBookingEmailNotification('new_bank_transfer', payload.bookingId);
  return String(transferId);
}

export async function cancelBookingByCustomer(booking: Booking, _uid: string): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.rpc('cancel_ertah_booking', {
    p_booking_id: booking.id,
  });
  if (error) throw new Error(error.message);
  void triggerBookingEmailNotification('booking_cancelled', booking.id);
}

export async function fetchBookingById(bookingId: string): Promise<Booking | null> {
  const supabase = await initSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .maybeSingle();
  if (error || !data) return null;
  return mapBookingRow(data);
}

export async function fetchPaymentForBooking(bookingId: string): Promise<PaymentRecord | null> {
  const supabase = await initSupabaseClient();
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .eq('booking_id', bookingId)
    .order('created_at', { ascending: false });
  if (error || !data || data.length === 0) return null;
  const preferred =
    data.find(
      (r) =>
        r.status === 'unpaid' || r.status === 'pending_verification' || r.status === 'rejected'
    ) || data[0];
  return mapPaymentRow(preferred);
}

export async function fetchUserBookings(uid: string): Promise<Booking[]> {
  const supabase = await initSupabaseClient();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map(mapBookingRow);
}

// ---------------------------------------------------------------------------
// Admin Queries & Mutations
// ---------------------------------------------------------------------------
export async function fetchAllBookings(): Promise<Booking[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(mapBookingRow);
}

export async function fetchAllPayments(): Promise<PaymentRecord[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from('payments')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(mapPaymentRow);
}

export async function fetchAllBankTransfers(): Promise<BankTransferRecord[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from('bank_transfers')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map(mapTransferRow);
}

export async function fetchAllProfiles(): Promise<CustomerProfile[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from('profiles').select('*');
  if (error) throw new Error(error.message);
  return (data || []).map(mapProfileRow);
}

export async function fetchAllStaff(): Promise<StaffMember[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase.from('staff').select('*');
  if (error) throw new Error(error.message);
  return (data || []).map(mapStaffRow);
}

export async function fetchAllAuditLogs(): Promise<AuditLog[]> {
  const supabase = requireSupabase();
  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) throw new Error(error.message);
  return (data || []).map(mapAuditLogRow);
}

export async function adminUpdateBooking(
  booking: Booking,
  updates: Partial<{
    status: BookingStatus;
    eventDate: string;
    startTime: string;
    endTime: string;
    adminNotes: string;
    assignedStaffIds: string[];
  }>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const payload: Record<string, unknown> = {};
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.eventDate !== undefined) payload.event_date = updates.eventDate.trim() || null;
  if (updates.startTime !== undefined) payload.start_time = updates.startTime;
  if (updates.endTime !== undefined) payload.end_time = updates.endTime;
  if (updates.adminNotes !== undefined) payload.admin_notes = updates.adminNotes;
  if (updates.assignedStaffIds !== undefined) payload.assigned_staff_ids = updates.assignedStaffIds;

  const { error } = await supabase.from('bookings').update(payload).eq('id', booking.id);
  if (error) throw new Error(error.message);

  if (updates.status && updates.status !== booking.status) {
    const statusMsgMap: Partial<Record<BookingStatus, { title: string; msg: string }>> = {
      confirmed: {
        title: `تم تأكيد حجزك (${booking.referenceNumber})`,
        msg: 'يسعدنا إبلاغك بتأكيد حجزك في ارتاح. طاقمنا جاهز لخدمتكم.',
      },
      cancelled: {
        title: `تم إلغاء / رفض الحجز (${booking.referenceNumber})`,
        msg: 'نعتذر، تم إلغاء الحجز أو تعذر تنفيذه في الموعد المحدد. تواصل معنا عبر واتساب للتفاصيل.',
      },
      completed: {
        title: `تم اكتمال الخدمة (${booking.referenceNumber})`,
        msg: 'سعدنا بخدمتكم في مناسبتكم، ونتمنى لكم دوام الأفراح.',
      },
    };
    const notifInfo = statusMsgMap[updates.status];
    if (notifInfo) {
      await createNotification({
        targetRole: 'user',
        userId: booking.userId,
        createdBy: adminUid,
        title: notifInfo.title,
        message: notifInfo.msg,
        type: 'booking_status',
        relatedBookingId: booking.id,
      });
    }
    if (updates.status === 'confirmed') {
      void triggerBookingEmailNotification('booking_confirmed', booking.id);
    } else if (updates.status === 'cancelled') {
      void triggerBookingEmailNotification('booking_cancelled', booking.id);
    }
  }

  if (updates.eventDate && updates.eventDate !== booking.eventDate) {
    await createNotification({
      targetRole: 'user',
      userId: booking.userId,
      createdBy: adminUid,
      title: `تم تعديل موعد الحجز (${booking.referenceNumber})`,
      message: `تم تحديث موعد مناسبتكم إلى تاريخ ${updates.eventDate} الساعة ${updates.startTime || booking.startTime}.`,
      type: 'booking_rescheduled',
      relatedBookingId: booking.id,
    });
  }

  await logAdminAudit(
    adminUid,
    adminEmail,
    'update_booking',
    'booking',
    booking.id,
    `Ref ${booking.referenceNumber}: ${JSON.stringify(updates)}`
  );
}

export async function adminReviewBankTransfer(
  transfer: BankTransferRecord,
  booking: Booking | undefined,
  decision: 'approved' | 'rejected',
  reviewNotes: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  if (booking && Number(booking.depositRequired || 0) > 0) {
    await adminProcessOrderPayment({
      targetType: 'booking',
      targetId: transfer.bookingId,
      action: decision === 'approved' ? 'confirm_deposit' : 'reject_receipt',
      paymentId: transfer.paymentId,
      method: 'bank_transfer',
      notes: reviewNotes,
    });
    return;
  }

  const supabase = requireSupabase();
  if (decision === 'approved') {
    await adminProcessOrderPayment({
      targetType: 'booking',
      targetId: transfer.bookingId,
      action: 'record_payment',
      paymentId: transfer.paymentId,
      method: 'bank_transfer',
      amount: booking ? Math.max(0, booking.remainingAmount || booking.totalAmount) : undefined,
      notes: reviewNotes,
    });
    const { error: tErr } = await supabase
      .from('bank_transfers')
      .update({
        status: 'approved',
        review_notes: reviewNotes.trim(),
        reviewed_by: adminEmail,
      })
      .eq('id', transfer.id);
    if (tErr) console.error(tErr.message);
    return;
  }

  await adminProcessOrderPayment({
    targetType: 'booking',
    targetId: transfer.bookingId,
    action: 'reject_receipt',
    paymentId: transfer.paymentId,
    method: 'bank_transfer',
    notes: reviewNotes,
  });

  await createNotification({
    targetRole: 'user',
    userId: transfer.userId,
    createdBy: adminUid,
    title: `تم رفض إيصال التحويل البنكي (${booking?.referenceNumber || transfer.bookingId})`,
    message: `تعذر اعتماد إيصال التحويل: ${reviewNotes || 'يرجى مراجعة الإدارة عبر واتساب.'}`,
    type: 'transfer_rejected',
    relatedBookingId: transfer.bookingId,
  });
}

export async function adminRecordCashPayment(
  payment: PaymentRecord,
  booking: Booking | undefined,
  notes: string,
  _adminUid: string,
  _adminEmail: string
): Promise<void> {
  const targetType: 'booking' | 'package_order' = payment.bookingId ? 'booking' : 'package_order';
  const targetId = payment.bookingId || payment.packageOrderId || '';
  if (!targetId) {
    throw new Error('معرف الطلب أو الحجز مفقود في سجل الدفع.');
  }

  if (payment.paymentKind === 'deposit' || (booking && booking.depositRequired > 0 && booking.depositStatus !== 'deposit_confirmed')) {
    await adminProcessOrderPayment({
      targetType,
      targetId,
      action: 'confirm_deposit',
      paymentId: payment.id,
      method: payment.method || 'cash',
      notes,
    });
    return;
  }

  await adminProcessOrderPayment({
    targetType,
    targetId,
    action: 'record_payment',
    paymentId: payment.id,
    method: payment.method || 'cash',
    amount: payment.amount > 0 ? payment.amount : undefined,
    notes,
  });
}

export async function adminSavePackage(
  pkg: Omit<PackageItem, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const row = {
    id: pkg.id,
    slug: pkg.slug,
    name: pkg.name,
    subtitle: pkg.subtitle || '',
    description: pkg.description,
    tier: pkg.tier,
    price: pkg.price,
    is_active: pkg.isActive,
    is_visible: pkg.isVisible !== false,
    is_most_popular: Boolean(pkg.isMostPopular),
    duration: pkg.duration || '',
    cities: pkg.cities && pkg.cities.length > 0 ? pkg.cities : ['makkah', 'jeddah'],
    image_url: pkg.imageUrl || '',
    features: pkg.features,
    deliverables: pkg.deliverables || [],
    service_ids: pkg.serviceIds || [],
    deposit_mode: pkg.depositMode || 'inherit',
    deposit_value:
      pkg.depositMode === 'percentage' || pkg.depositMode === 'fixed'
        ? pkg.depositValue ?? null
        : null,
    requires_schedule: pkg.requiresSchedule !== false,
    requires_hall: pkg.requiresHall !== false,
    requires_guest_info: Boolean(pkg.requiresGuestInfo),
    sort_order: pkg.sortOrder,
  };
  const { error } = await supabase.from('packages').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(error.message);

  await logAdminAudit(
    adminUid,
    adminEmail,
    isNew ? 'create_package' : 'update_package',
    'package',
    pkg.id,
    `${pkg.name} | price=${pkg.price} | active=${pkg.isActive} | visible=${row.is_visible}`
  );
}

export async function adminSavePackageServices(
  packageId: string,
  links: Array<{ id?: string; serviceId: string; quantity: number; note?: string }>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error: delErr } = await supabase
    .from('package_services')
    .delete()
    .eq('package_id', packageId);
  if (delErr) throw new Error(delErr.message);

  if (links.length > 0) {
    const rows = links.map((l, idx) => ({
      id: l.id || generateId('ps'),
      package_id: packageId,
      service_id: l.serviceId,
      quantity: Math.max(1, Number(l.quantity || 1)),
      note: (l.note || '').trim(),
      sort_order: idx + 1,
    }));
    const { error: insErr } = await supabase.from('package_services').insert(rows);
    if (insErr) throw new Error(insErr.message);
  }

  const serviceIds = links.map((l) => l.serviceId);
  const { error: pkgUpdErr } = await supabase
    .from('packages')
    .update({ service_ids: serviceIds })
    .eq('id', packageId);
  if (pkgUpdErr) throw new Error(pkgUpdErr.message);

  await logAdminAudit(
    adminUid,
    adminEmail,
    'update_package_services',
    'package',
    packageId,
    `count=${links.length}`
  );
}

export async function adminDeletePackage(
  id: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('packages').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'delete_package', 'package', id);
}

export async function adminSaveService(
  svc: Omit<ServiceItem, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const row = {
    id: svc.id,
    slug: svc.slug,
    name: svc.name,
    category: svc.category,
    description: svc.description,
    details: svc.details,
    pricing_type: svc.pricingType,
    unit_label: svc.unitLabel || 'للمناسبة',
    price: svc.price,
    allow_quantity: svc.allowQuantity,
    max_quantity: svc.maxQuantity || 20,
    cities: svc.cities,
    is_active: svc.isActive,
    image_url: svc.imageUrl || '',
    deposit_mode: svc.depositMode || 'inherit',
    deposit_value:
      svc.depositMode === 'percentage' || svc.depositMode === 'fixed'
        ? svc.depositValue ?? null
        : null,
    requires_schedule: svc.requiresSchedule !== false,
    requires_hall: svc.requiresHall !== false,
    requires_guest_info: Boolean(svc.requiresGuestInfo),
    sort_order: svc.sortOrder,
  };
  const { error } = await supabase.from('services').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(error.message);

  await logAdminAudit(
    adminUid,
    adminEmail,
    isNew ? 'create_service' : 'update_service',
    'service',
    svc.id,
    `${svc.name} | price=${svc.price} | active=${svc.isActive}`
  );
}

export async function adminDeleteService(
  id: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('services').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'delete_service', 'service', id);
}

export async function adminSaveAvailability(
  day: Omit<AvailabilityDay, 'updatedAt'>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('availability').upsert(
    {
      id: day.id,
      date: day.date,
      city: day.city,
      is_blocked: day.isBlocked,
      blocked_slots: day.blockedSlots,
      booked_slots: day.bookedSlots,
      max_bookings_per_slot: day.maxBookingsPerSlot,
      note: day.note || '',
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  await logAdminAudit(
    adminUid,
    adminEmail,
    'update_availability',
    'availability',
    day.id,
    `${day.city} ${day.date} blocked=${day.isBlocked}`
  );
}

export async function adminSaveStaff(
  member: Omit<StaffMember, 'createdAt' | 'updatedAt'>,
  isNew: boolean,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('staff').upsert(
    {
      id: member.id,
      name: member.name,
      role: member.role,
      phone: member.phone || '',
      city: member.city,
      specialty: member.specialty || '',
      is_active: member.isActive,
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, isNew ? 'create_staff' : 'update_staff', 'staff', member.id);
}

export async function adminDeleteStaff(
  id: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('staff').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'delete_staff', 'staff', id);
}

export async function adminSaveStoreSettings(
  settings: StoreSettings,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('store_settings').upsert(
    {
      id: 'main',
      store_name_ar: settings.storeNameAr,
      store_name_en: settings.storeNameEn,
      whatsapp: settings.whatsapp,
      snapchat: settings.snapchat,
      tiktok: settings.tiktok,
      cities: ['makkah', 'jeddah'],
      working_hours: settings.workingHours || '',
      cash_payment_policy: settings.cashPaymentPolicy || '',
      deposit_enabled: Boolean(settings.depositEnabled),
      deposit_type: settings.depositType === 'fixed' ? 'fixed' : 'percentage',
      deposit_value:
        settings.depositValue !== undefined &&
        settings.depositValue !== null &&
        Number(settings.depositValue) > 0
          ? Number(settings.depositValue)
          : null,
      hero_title: settings.heroTitle || '',
      hero_subtitle: settings.heroSubtitle || '',
      hero_image_url: settings.heroImageUrl || '',
      hero_banners: settings.heroBanners || DEFAULT_HERO_BANNERS,
      promo_banner: settings.promoBanner || DEFAULT_PROMO_BANNER,
      about_content: settings.aboutContent || '',
      booking_policy: settings.bookingPolicy || '',
      cancellation_policy: settings.cancellationPolicy || '',
      terms_of_use: settings.termsOfUse || '',
      privacy_policy: settings.privacyPolicy || '',
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);

  const { error: bankErr } = await supabase.from('store_bank_settings').upsert(
    {
      id: 'main',
      bank_name: settings.bankName || '',
      bank_account_name: settings.bankAccountName || '',
      bank_account_number: settings.bankAccountNumber || '',
      bank_iban: settings.bankIban || '',
    },
    { onConflict: 'id' }
  );
  if (bankErr) throw new Error(bankErr.message);

  // Sync relational `banners` table with SQL NOT NULL `kind` ('hero' / 'promo')
  try {
    const heroRows = (settings.heroBanners || DEFAULT_HERO_BANNERS).map((b, idx) => ({
      id: b.id,
      kind: 'hero' as const,
      title: b.title || '',
      subtitle: b.subtitle || '',
      image_url: b.imageUrl || '',
      target_link: b.targetLink || '',
      primary_btn_label: b.primaryBtnLabel || '',
      primary_btn_link: b.primaryBtnLink || '',
      secondary_btn_label: b.secondaryBtnLabel || '',
      secondary_btn_link: b.secondaryBtnLink || '',
      sort_order: idx + 1,
      is_active: b.isActive !== false,
    }));
    const promo = settings.promoBanner || DEFAULT_PROMO_BANNER;
    const promoRow = {
      id: 'promo-main',
      kind: 'promo' as const,
      title: promo.title || '',
      subtitle: promo.subtitle || '',
      image_url: promo.imageUrl || '',
      target_link: promo.targetLink || '/checkout',
      primary_btn_label: promo.buttonLabel || 'احجز الآن',
      primary_btn_link: promo.targetLink || '/checkout',
      secondary_btn_label: '',
      secondary_btn_link: '',
      sort_order: 100,
      is_active: promo.isActive !== false,
    };
    const { error: bannerErr } = await supabase
      .from('banners')
      .upsert([...heroRows, promoRow], { onConflict: 'id' });
    if (bannerErr) console.error('Banners sync error:', bannerErr.message);
  } catch (bannerEx) {
    console.error('Banners sync error:', bannerEx);
  }

  await logAdminAudit(adminUid, adminEmail, 'update_store_settings', 'store_settings', 'main');
}

export async function adminSaveFaq(
  faq: Omit<FaqItem, 'updatedAt'>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('faqs').upsert(
    {
      id: faq.id,
      question: faq.question,
      answer: faq.answer,
      category: faq.category || '',
      sort_order: faq.sortOrder,
      is_active: faq.isActive,
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'save_faq', 'faq', faq.id);
}

export async function adminDeleteFaq(
  id: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('faqs').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'delete_faq', 'faq', id);
}

export async function adminSaveReview(
  review: Omit<ReviewItem, 'createdAt'>,
  isNew: boolean,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('reviews').upsert(
    {
      id: review.id,
      customer_name: review.customerName,
      city: review.city,
      event_type: review.eventType,
      rating: review.rating,
      comment: review.comment,
      is_approved: review.isApproved,
    },
    { onConflict: 'id' }
  );
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, isNew ? 'create_review' : 'save_review', 'review', review.id);
}

export async function adminDeleteReview(
  id: string,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const supabase = requireSupabase();
  const { error } = await supabase.from('reviews').delete().eq('id', id);
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'delete_review', 'review', id);
}

export async function adminAddRole(
  roleDoc: Omit<AdminRole, 'createdAt'>,
  adminUid: string,
  adminEmail: string
): Promise<void> {
  const token = await getAccessToken();
  if (token) {
    const resp = await fetch('/api/admin/assign-role', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(roleDoc),
    });
    if (resp.ok) return;
  }

  const supabase = requireSupabase();
  const { error } = await supabase.from('admin_roles').upsert(
    {
      uid: roleDoc.uid,
      email: roleDoc.email || '',
      name: roleDoc.name || '',
      role: roleDoc.role,
      active: roleDoc.active,
    },
    { onConflict: 'uid' }
  );
  if (error) throw new Error(error.message);
  await logAdminAudit(adminUid, adminEmail, 'assign_admin_role', 'admin_role', roleDoc.uid, roleDoc.role);
}

export async function markNotificationRead(id: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) return;
  const { error } = await supabase.from('notifications').update({ is_read: true }).eq('id', id);
  if (error) console.error('markNotificationRead error:', error.message);
}

// ---------------------------------------------------------------------------
// Package / Service Orders & Server-Side Email Settings API
// ---------------------------------------------------------------------------
export interface SubmitPackageOrderInput {
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  city: CityCode;
  eventType?: string;
  eventDate?: string;
  eventTime?: string;
  hallName?: string;
  guestCount?: number | null;
  packageId?: string;
  packageQuantity?: number;
  services?: Array<{ id: string; quantity: number }>;
  paymentMethod: PaymentMethod;
  bankName?: string;
  accountHolder?: string;
  transferRef?: string;
  receiptDataUrl?: string;
  notes?: string;
  companyWebsite?: string;
}

export interface CheckoutDepositPreview {
  totalAmount: number;
  depositRequired: number;
  remainingAmount: number;
  hasUnpricedItems: boolean;
  configError: string | null;
}

export function previewCheckoutDeposit(params: {
  selectedPkg?: PackageItem | null;
  packageQuantity?: number;
  selectedPackages?: Array<{ pkg: PackageItem; quantity: number }>;
  selectedServices?: Array<{ service: ServiceItem; quantity: number }>;
  settings: StoreSettings;
}): CheckoutDepositPreview {
  const {
    selectedPkg,
    packageQuantity = 1,
    selectedPackages = [],
    selectedServices = [],
    settings,
  } = params;
  const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

  let totalSum = 0;
  let hasUnpricedItems = false;
  let depositSum = 0;
  let inheritPricedSum = 0;
  let configError: string | null = null;

  const evalLine = (
    name: string,
    lineTotal: number | null,
    mode: DepositMode | undefined,
    val: number | null | undefined
  ) => {
    if (lineTotal === null || lineTotal <= 0) {
      hasUnpricedItems = true;
      return;
    }
    const cleanLine = round2(lineTotal);
    totalSum = round2(totalSum + cleanLine);
    const effectiveMode: DepositMode = mode || 'inherit';
    const itemVal = val === null || val === undefined ? null : round2(Number(val));

    if (effectiveMode === 'disabled') return;
    if (effectiveMode === 'percentage') {
      if (!itemVal || itemVal <= 0 || itemVal > 100) {
        configError = `نسبة العربون غير محددة للبند "${name}".`;
        return;
      }
      depositSum = round2(depositSum + round2((cleanLine * itemVal) / 100));
      return;
    }
    if (effectiveMode === 'fixed') {
      if (!itemVal || itemVal <= 0) {
        configError = `مبلغ العربون الثابت غير محدد للبند "${name}".`;
        return;
      }
      depositSum = round2(depositSum + Math.min(cleanLine, itemVal));
      return;
    }

    if (settings.depositEnabled) {
      const storeVal =
        settings.depositValue === null || settings.depositValue === undefined
          ? null
          : round2(Number(settings.depositValue));
      if (!storeVal || storeVal <= 0) {
        configError = 'نظام العربون مفعّل في المتجر لكن قيمته غير محددة بعد من الإدارة.';
        return;
      }
      if (settings.depositType === 'fixed') {
        inheritPricedSum = round2(inheritPricedSum + cleanLine);
      } else {
        if (storeVal > 100) {
          configError = 'نسبة العربون المحددة تتجاوز ١٠٠٪.';
          return;
        }
        depositSum = round2(depositSum + round2((cleanLine * storeVal) / 100));
      }
    }
  };

  if (selectedPkg) {
    const qty = Math.max(1, packageQuantity);
    const lineTotal = selectedPkg.price !== null && selectedPkg.price > 0 ? selectedPkg.price * qty : null;
    evalLine(selectedPkg.name, lineTotal, selectedPkg.depositMode, selectedPkg.depositValue);
  }

  for (const p of selectedPackages) {
    const qty = Math.max(1, p.quantity);
    const lineTotal = p.pkg.price !== null && p.pkg.price > 0 ? p.pkg.price * qty : null;
    evalLine(p.pkg.name, lineTotal, p.pkg.depositMode, p.pkg.depositValue);
  }

  for (const s of selectedServices) {
    const qty = Math.max(1, s.quantity);
    const lineTotal = s.service.price !== null && s.service.price > 0 ? s.service.price * qty : null;
    evalLine(s.service.name, lineTotal, s.service.depositMode, s.service.depositValue);
  }

  if (inheritPricedSum > 0 && settings.depositEnabled && settings.depositType === 'fixed' && settings.depositValue) {
    depositSum = round2(depositSum + Math.min(inheritPricedSum, round2(Number(settings.depositValue))));
  }

  const depositRequired = totalSum > 0 ? Math.min(totalSum, round2(Math.max(0, depositSum))) : 0;
  return {
    totalAmount: totalSum,
    depositRequired,
    remainingAmount: totalSum,
    hasUnpricedItems,
    configError,
  };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function normalizePackageOrderPayload(raw: any): PackageOrderRecord {
  if (raw && typeof raw.orderNumber === 'string') {
    return raw as PackageOrderRecord;
  }
  const hasUnpriced = Boolean(raw?.has_unpriced_items);
  const totalAmt =
    raw?.total_amount === null || raw?.total_amount === undefined
      ? null
      : Number(raw.total_amount);
  const depositRequired = Number(raw?.deposit_required || 0);
  const paidAmount = Number(raw?.paid_amount || 0);
  const remainingAmount =
    raw?.remaining_amount !== undefined && raw?.remaining_amount !== null
      ? Number(raw.remaining_amount)
      : totalAmt !== null
        ? Math.max(0, totalAmt - paidAmount)
        : 0;
  const depositStatus: DepositStatus =
    raw?.deposit_status || (depositRequired > 0 ? 'awaiting_deposit' : 'not_required');

  return {
    id: String(raw?.id || ''),
    orderNumber: String(raw?.order_number || ''),
    userId: raw?.user_id || null,
    customerName: String(raw?.customer_name || ''),
    customerPhone: String(raw?.customer_phone || ''),
    customerEmail: String(raw?.customer_email || ''),
    city: raw?.city === 'jeddah' ? 'jeddah' : 'makkah',
    eventType: String(raw?.event_type || ''),
    eventDate: String(raw?.event_date || ''),
    eventTime: String(raw?.event_time || ''),
    hallName: String(raw?.hall_name || ''),
    guestCount:
      raw?.guest_count === null || raw?.guest_count === undefined
        ? null
        : Number(raw.guest_count),
    packageId: String(raw?.package_id || ''),
    packageName: String(raw?.package_name || ''),
    packagePrice:
      raw?.package_price === null || raw?.package_price === undefined
        ? null
        : Number(raw.package_price),
    packageQuantity: Number(raw?.package_quantity || 1),
    packageFeatures: Array.isArray(raw?.package_features) ? raw.package_features : [],
    servicesItems: Array.isArray(raw?.services_items) ? raw.services_items : [],
    totalAmount: totalAmt,
    depositRequired,
    paidAmount,
    remainingAmount,
    depositStatus,
    hasUnpricedItems: hasUnpriced,
    orderKind:
      raw?.order_kind === 'pricing_request'
        ? 'pricing_request'
        : hasUnpriced && (!totalAmt || totalAmt <= 0)
          ? 'pricing_request'
          : 'priced_order',
    paymentMethod: raw?.payment_method === 'bank_transfer' ? 'bank_transfer' : 'cash',
    paymentStatus:
      raw?.payment_status ||
      (depositRequired > 0
        ? 'awaiting_deposit'
        : raw?.payment_method === 'bank_transfer'
          ? 'pending_verification'
          : 'cash_on_agreement'),
    bankName: String(raw?.bank_name || ''),
    accountHolder: String(raw?.account_holder || ''),
    transferRef: String(raw?.transfer_ref || ''),
    receiptPath: String(raw?.receipt_path || ''),
    notes: String(raw?.notes || ''),
    status: raw?.status || 'new_pending_review',
    adminNotes: String(raw?.admin_notes || ''),
    emailStatus: raw?.email_status || 'pending',
    emailError: String(raw?.email_error || ''),
    emailSentAt: raw?.email_sent_at || null,
    createdAt: raw?.created_at,
    updatedAt: raw?.updated_at,
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface SubmitPackageOrderResult {
  order: PackageOrderRecord;
  bankDetails?: StoreBankDetails | null;
  receiptUploadToken?: string | null;
  emailStatus: 'sent' | 'failed' | 'disabled' | 'pending';
  emailError?: string;
}

export async function submitPackageOrder(
  input: SubmitPackageOrderInput
): Promise<SubmitPackageOrderResult> {
  const token = await getAccessToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let tryEdgeFallback = false;
  try {
    const resp = await fetch('/api/orders', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        order?: unknown;
        bankDetails?: StoreBankDetails | null;
        receiptUploadToken?: string | null;
        emailStatus?: 'sent' | 'failed' | 'disabled' | 'pending';
        emailError?: string;
        error?: string;
      };
      if (!resp.ok || !data.order) {
        throw new Error(data.error || 'تعذر إرسال الطلب، يرجى المحاولة مرة أخرى.');
      }
      const order = normalizePackageOrderPayload(data.order);
      return {
        order,
        bankDetails: data.bankDetails || null,
        receiptUploadToken: data.receiptUploadToken || null,
        emailStatus: data.emailStatus || order.emailStatus,
        emailError: data.emailError,
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = await initSupabaseClient();
  if (!supabase) {
    throw new Error('تعذر الاتصال بالخادم أو بقاعدة البيانات.');
  }
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('submit-package-order', {
    body: input,
  });
  if (fnErr || !fnData?.order) {
    throw new Error(
      (fnData as { error?: string } | null)?.error ||
        fnErr?.message ||
        'تعذر إرسال الطلب، يرجى المحاولة مرة أخرى.'
    );
  }
  const parsed = fnData as {
    order: unknown;
    bankDetails?: StoreBankDetails | null;
    receiptUploadToken?: string | null;
    emailStatus?: 'sent' | 'failed' | 'disabled' | 'pending';
    emailError?: string;
  };
  const order = normalizePackageOrderPayload(parsed.order);
  return {
    order,
    bankDetails: parsed.bankDetails || null,
    receiptUploadToken: parsed.receiptUploadToken || null,
    emailStatus: parsed.emailStatus || order.emailStatus,
    emailError: parsed.emailError,
  };
}

export async function uploadPackageOrderReceipt(params: {
  orderId: string;
  receiptUploadToken?: string | null;
  bankName: string;
  accountHolder: string;
  transferRef?: string;
  receiptDataUrl: string;
}): Promise<{ receiptPath: string; order: PackageOrderRecord }> {
  const token = await getAccessToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  let tryEdgeFallback = false;
  try {
    const resp = await fetch('/api/orders/upload-receipt', {
      method: 'POST',
      headers,
      body: JSON.stringify(params),
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        receiptPath?: string;
        order?: unknown;
        error?: string;
      };
      if (!resp.ok || !data.order) {
        throw new Error(data.error || 'تعذر رفع إيصال التحويل البنكي.');
      }
      return {
        receiptPath: String(data.receiptPath || ''),
        order: normalizePackageOrderPayload(data.order),
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = await initSupabaseClient();
  if (!supabase) {
    throw new Error('تعذر الاتصال بالخادم لرفع الإيصال.');
  }
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('submit-package-order', {
    body: { action: 'upload_receipt', ...params },
  });
  if (fnErr || !fnData?.order) {
    throw new Error(
      (fnData as { error?: string } | null)?.error ||
        fnErr?.message ||
        'تعذر رفع إيصال التحويل البنكي.'
    );
  }
  return {
    receiptPath: String((fnData as { receiptPath?: string }).receiptPath || ''),
    order: normalizePackageOrderPayload((fnData as { order: unknown }).order),
  };
}

export async function fetchMyPackageOrders(): Promise<PackageOrderRecord[]> {
  const token = await getAccessToken();
  if (!token) return [];
  try {
    const resp = await fetch('/api/orders/my', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as { orders?: unknown[] };
      return Array.isArray(data.orders) ? data.orders.map(normalizePackageOrderPayload) : [];
    }
    if (resp.status !== 404 && resp.status !== 502 && resp.status !== 503) {
      return [];
    }
  } catch {
    // Fallback to direct authenticated RLS query below
  }

  const supabase = await initSupabaseClient();
  if (!supabase) return [];
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData?.user?.id;
  if (!uid) return [];
  const { data, error } = await supabase
    .from('package_orders')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return data.map(normalizePackageOrderPayload);
}

async function requireAdminHeaders(): Promise<Record<string, string>> {
  const token = await getAccessToken();
  if (!token) {
    throw new Error('يرجى تسجيل الدخول بحساب الإدارة أولاً.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function adminFetchPackageOrders(): Promise<PackageOrderRecord[]> {
  const headers = await requireAdminHeaders();
  try {
    const resp = await fetch('/api/admin/orders', { headers });
    if (resp.ok) {
      const data = (await resp.json().catch(() => ({}))) as {
        orders?: PackageOrderRecord[];
        error?: string;
      };
      return Array.isArray(data.orders) ? data.orders : [];
    }
    if (resp.status !== 404 && resp.status !== 502 && resp.status !== 503) {
      const data = (await resp.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error || 'تعذر تحميل الطلبات الجديدة.');
    }
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Failed to fetch')) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-actions', {
    body: { action: 'list_package_orders' },
  });
  if (fnErr) throw new Error(fnErr.message);
  const rows = (fnData as { orders?: unknown[] } | null)?.orders || [];
  return rows.map(normalizePackageOrderPayload);
}

export async function fetchOrderPaymentsLedger(
  targetType: 'package_order' | 'booking',
  targetId: string
): Promise<PaymentRecord[]> {
  const token = await getAccessToken();
  if (token) {
    try {
      const resp = await fetch(
        `/api/admin/orders/${encodeURIComponent(targetId)}/payments?targetType=${targetType}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { payments?: PaymentRecord[] };
        return Array.isArray(data.payments) ? data.payments : [];
      }
      if (resp.status === 403) {
        const custResp = await fetch(
          `/api/orders/${encodeURIComponent(targetId)}/payments?targetType=${targetType}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (custResp.ok) {
          const data = (await custResp.json().catch(() => ({}))) as { payments?: PaymentRecord[] };
          return Array.isArray(data.payments) ? data.payments : [];
        }
      }
    } catch {
      // Fallback to direct Supabase query below
    }
  }

  const supabase = getSupabaseClient();
  if (!supabase) return [];
  const col = targetType === 'booking' ? 'booking_id' : 'package_order_id';
  const { data } = await supabase
    .from('payments')
    .select('*')
    .eq(col, targetId)
    .order('created_at', { ascending: false });
  return (data || []).map(mapPaymentRow);
}

export async function adminProcessOrderPayment(params: {
  targetType: 'package_order' | 'booking';
  targetId: string;
  action: 'confirm_deposit' | 'reject_receipt' | 'record_payment' | 'refund_deposit';
  paymentId?: string;
  method?: PaymentMethod;
  amount?: number | null;
  notes?: string;
}): Promise<{
  order?: PackageOrderRecord;
  booking?: Booking;
  payments: PaymentRecord[];
}> {
  const headers = await requireAdminHeaders();
  let tryEdgeFallback = false;

  try {
    const resp = await fetch(
      `/api/admin/orders/${encodeURIComponent(params.targetId)}/payments`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          targetType: params.targetType,
          action: params.action,
          paymentId: params.paymentId,
          method: params.method,
          amount: params.amount,
          notes: params.notes,
        }),
      }
    );
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        order?: unknown;
        booking?: unknown;
        payments?: PaymentRecord[];
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذر معالجة العملية المالية.');
      }
      return {
        order: data.order ? normalizePackageOrderPayload(data.order) : undefined,
        booking: data.booking ? mapBookingRow(data.booking) : undefined,
        payments: Array.isArray(data.payments) ? data.payments : [],
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: rpcRes, error: rpcErr } = await supabase.rpc('admin_process_ertah_payment', {
    p_target_type: params.targetType,
    p_target_id: params.targetId,
    p_action: params.action,
    p_payment_id: params.paymentId || null,
    p_method: params.method || 'cash',
    p_amount: params.amount ?? null,
    p_notes: params.notes || '',
    p_actor_email: '',
  });
  if (rpcErr || !rpcRes) {
    const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-actions', {
      body: {
        action: 'process_payment',
        targetType: params.targetType,
        targetId: params.targetId,
        payAction: params.action,
        paymentId: params.paymentId,
        method: params.method,
        amount: params.amount,
        notes: params.notes,
      },
    });
    if (fnErr || !(fnData as { ok?: boolean } | null)?.ok) {
      throw new Error(
        (fnData as { error?: string } | null)?.error ||
          rpcErr?.message ||
          fnErr?.message ||
          'تعذر تنفيذ العملية المالية.'
      );
    }
    const parsed = fnData as { order?: unknown; booking?: unknown; payments?: unknown[] };
    return {
      order: parsed.order ? normalizePackageOrderPayload(parsed.order) : undefined,
      booking: parsed.booking ? mapBookingRow(parsed.booking) : undefined,
      payments: (parsed.payments || []).map(mapPaymentRow),
    };
  }

  const payments = await fetchOrderPaymentsLedger(params.targetType, params.targetId);
  if (params.targetType === 'booking') {
    const booking = await fetchBookingById(params.targetId);
    return { booking: booking || undefined, payments };
  }
  const { data: ordRow } = await supabase
    .from('package_orders')
    .select('*')
    .eq('id', params.targetId)
    .maybeSingle();
  return {
    order: ordRow ? normalizePackageOrderPayload(ordRow) : undefined,
    payments,
  };
}

export async function adminUpdatePackageOrder(
  id: string,
  patch: { status?: PackageOrderStatus; adminNotes?: string }
): Promise<PackageOrderRecord> {
  const headers = await requireAdminHeaders();
  let tryEdgeFallback = false;

  try {
    const resp = await fetch(`/api/admin/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify(patch),
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        order?: unknown;
        error?: string;
      };
      if (!resp.ok || !data.order) {
        throw new Error(data.error || 'تعذر تحديث حالة الطلب.');
      }
      return normalizePackageOrderPayload(data.order);
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('admin-actions', {
    body: { action: 'update_package_order', id, ...patch },
  });
  const parsed = fnData as { order?: unknown; error?: string } | null;
  if (fnErr || !parsed?.order) {
    throw new Error(parsed?.error || fnErr?.message || 'تعذر تحديث حالة الطلب.');
  }
  return normalizePackageOrderPayload(parsed.order);
}

export async function adminFetchEmailLogs(): Promise<EmailNotificationLog[]> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-logs', { headers });
  const data = (await resp.json().catch(() => ({}))) as {
    logs?: EmailNotificationLog[];
    error?: string;
  };
  if (!resp.ok) {
    throw new Error(data.error || 'تعذر تحميل سجل إشعارات البريد.');
  }
  return Array.isArray(data.logs) ? data.logs : [];
}

export async function adminResendOrderEmail(id: string): Promise<{
  ok: boolean;
  emailStatus: 'sent' | 'failed' | 'disabled';
  emailError: string;
}> {
  const headers = await requireAdminHeaders();
  let tryEdgeFallback = false;
  try {
    const resp = await fetch(`/api/admin/orders/${encodeURIComponent(id)}/resend-email`, {
      method: 'POST',
      headers,
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        emailStatus?: 'sent' | 'failed' | 'disabled';
        emailError?: string;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذر إعادة إرسال البريد.');
      }
      return {
        ok: Boolean(data.ok),
        emailStatus: data.emailStatus || 'failed',
        emailError: data.emailError || '',
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('send-new-order-email', {
    body: { orderId: id },
  });
  const parsed = fnData as {
    ok?: boolean;
    emailStatus?: 'sent' | 'failed' | 'disabled';
    emailError?: string;
    error?: string;
  } | null;
  if (fnErr) {
    throw new Error(parsed?.error || fnErr.message || 'تعذر إعادة إرسال البريد.');
  }
  return {
    ok: Boolean(parsed?.ok ?? parsed?.emailStatus === 'sent'),
    emailStatus: parsed?.emailStatus || 'failed',
    emailError: parsed?.emailError || parsed?.error || '',
  };
}

export async function triggerBookingEmailNotification(
  eventType: 'new_booking' | 'new_bank_transfer' | 'booking_confirmed' | 'booking_cancelled',
  bookingId: string
): Promise<void> {
  try {
    const token = await getAccessToken();
    if (!token || !bookingId) return;
    await fetch('/api/notifications/event', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ eventType, bookingId }),
    });
  } catch {
    // Non-blocking notification trigger
  }
}

export async function adminFetchEmailSettings(): Promise<EmailSettingsView> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-settings', { headers });
  const data = (await resp.json().catch(() => ({}))) as {
    settings?: EmailSettingsView;
    error?: string;
  };
  if (!resp.ok || !data.settings) {
    throw new Error(data.error || 'تعذر تحميل إعدادات البريد.');
  }
  return data.settings;
}

export async function adminSaveEmailSettings(payload: {
  provider: EmailProvider;
  recipientEmail: string;
  senderEmail: string;
  fromName?: string;
  replyTo?: string;
  sendingDomain?: string;
  webhooksEnabled?: boolean;
  smtpHost?: string;
  smtpPort?: number;
  smtpSecure?: boolean;
  smtpUser?: string;
  notificationsEnabled: boolean;
  notificationPreferences?: EmailNotificationPreferences;
}): Promise<EmailSettingsView> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-settings', {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    settings?: EmailSettingsView;
    error?: string;
  };
  if (!resp.ok || !data.settings) {
    throw new Error(data.error || 'تعذر حفظ إعدادات البريد.');
  }
  return data.settings;
}

export async function adminToggleEmailNotifications(
  notificationsEnabled: boolean
): Promise<EmailSettingsView> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-settings/toggle', {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ notificationsEnabled }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    settings?: EmailSettingsView;
    error?: string;
  };
  if (!resp.ok || !data.settings) {
    throw new Error(data.error || 'تعذر تحديث حالة الإشعارات.');
  }
  return data.settings;
}

export async function adminTestEmailConnection(): Promise<{
  ok: boolean;
  details: string;
  settings?: EmailSettingsView;
}> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-test', {
    method: 'POST',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    details?: string;
    error?: string;
    settings?: EmailSettingsView;
  };
  return {
    ok: Boolean(resp.ok && data.ok),
    details: data.details || data.error || 'تعذر اختبار اتصال البريد.',
    settings: data.settings,
  };
}

export async function adminVerifySendingDomain(domain?: string): Promise<{
  ok: boolean;
  domain: string;
  domainStatus: ResendDomainStatus;
  dkimStatus: string;
  spfStatus: string;
  dnsRecords: ResendDnsRecord[];
  details: string;
  settings?: EmailSettingsView;
}> {
  const headers = await requireAdminHeaders();
  const resp = await fetch('/api/admin/email-verify-domain', {
    method: 'POST',
    headers,
    body: JSON.stringify({ domain }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    domain?: string;
    domainStatus?: ResendDomainStatus;
    dkimStatus?: string;
    spfStatus?: string;
    dnsRecords?: ResendDnsRecord[];
    details?: string;
    error?: string;
    settings?: EmailSettingsView;
  };
  return {
    ok: Boolean(resp.ok && data.ok),
    domain: data.domain || domain || '',
    domainStatus: data.domainStatus || 'unverified',
    dkimStatus: data.dkimStatus || 'unknown',
    spfStatus: data.spfStatus || 'unknown',
    dnsRecords: Array.isArray(data.dnsRecords) ? data.dnsRecords : [],
    details: data.details || data.error || 'تعذر التحقق من نطاق الإرسال.',
    settings: data.settings,
  };
}

export async function adminSendTestEmail(): Promise<{
  ok: boolean;
  messageId?: string;
  recipientEmail?: string;
  deliveryNote?: string;
  error?: string;
  settings?: EmailSettingsView;
}> {
  const headers = await requireAdminHeaders();
  let tryEdgeFallback = false;
  try {
    const resp = await fetch('/api/admin/email-send-test', {
      method: 'POST',
      headers,
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        messageId?: string;
        recipientEmail?: string;
        deliveryNote?: string;
        error?: string;
        settings?: EmailSettingsView;
      };
      if (!resp.ok || !data.ok) {
        return {
          ok: false,
          error: data.error || 'تعذر إرسال الرسالة التجريبية.',
          settings: data.settings,
        };
      }
      return {
        ok: true,
        messageId: data.messageId,
        recipientEmail: data.recipientEmail,
        deliveryNote: data.deliveryNote,
        settings: data.settings,
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('send-test-email', {
    body: {},
  });
  const parsed = fnData as {
    ok?: boolean;
    messageId?: string;
    recipientEmail?: string;
    error?: string;
  } | null;
  if (fnErr || !parsed?.ok) {
    return {
      ok: false,
      error: parsed?.error || fnErr?.message || 'تعذر إرسال الرسالة التجريبية.',
    };
  }
  return {
    ok: true,
    messageId: parsed.messageId,
    recipientEmail: parsed.recipientEmail,
  };
}

export async function adminRetryFailedEmails(): Promise<{
  ok: boolean;
  total: number;
  succeeded: number;
  failed: number;
  skipped: number;
}> {
  const headers = await requireAdminHeaders();
  let tryEdgeFallback = false;
  try {
    const resp = await fetch('/api/admin/email-retry-failed', {
      method: 'POST',
      headers,
    });
    if (resp.status === 404 || resp.status === 502 || resp.status === 503) {
      tryEdgeFallback = true;
    } else {
      const data = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        total?: number;
        succeeded?: number;
        failed?: number;
        skipped?: number;
        error?: string;
      };
      if (!resp.ok) {
        throw new Error(data.error || 'تعذر إعادة محاولة الرسائل الفاشلة.');
      }
      return {
        ok: Boolean(data.ok),
        total: Number(data.total || 0),
        succeeded: Number(data.succeeded || 0),
        failed: Number(data.failed || 0),
        skipped: Number(data.skipped || 0),
      };
    }
  } catch (err) {
    if (err instanceof TypeError) {
      tryEdgeFallback = true;
    } else if (!tryEdgeFallback) {
      throw err;
    }
  }

  const supabase = requireSupabase();
  const { data: fnData, error: fnErr } = await supabase.functions.invoke('retry-failed-email', {
    body: {},
  });
  const parsed = fnData as {
    ok?: boolean;
    succeeded?: number;
    failed?: number;
    skipped?: number;
    error?: string;
  } | null;
  if (fnErr || !parsed?.ok) {
    throw new Error(parsed?.error || fnErr?.message || 'تعذر إعادة محاولة الرسائل الفاشلة.');
  }
  const succeeded = Number(parsed.succeeded || 0);
  const failed = Number(parsed.failed || 0);
  const skipped = Number(parsed.skipped || 0);
  return {
    ok: true,
    total: succeeded + failed + skipped,
    succeeded,
    failed,
    skipped,
  };
}

export async function adminRetrySingleEmailLog(logId: string): Promise<{
  ok: boolean;
  messageId?: string;
  emailError?: string;
}> {
  const headers = await requireAdminHeaders();
  const resp = await fetch(`/api/admin/email-logs/${encodeURIComponent(logId)}/retry`, {
    method: 'POST',
    headers,
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    messageId?: string;
    emailError?: string;
    error?: string;
  };
  if (!resp.ok && !data.emailError && !data.error) {
    throw new Error('تعذر إعادة الإرسال.');
  }
  return {
    ok: Boolean(resp.ok && data.ok),
    messageId: data.messageId,
    emailError: data.emailError || data.error,
  };
}



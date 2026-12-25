export type CityCode = 'makkah' | 'jeddah';

export type BookingStatus =
  | 'new'
  | 'pending_review'
  | 'pending_confirmation'
  | 'confirmed'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type PaymentMethod = 'cash' | 'bank_transfer' | 'online';

export type PaymentStatus =
  | 'unpaid'
  | 'awaiting_deposit'
  | 'pending_verification'
  | 'deposit_confirmed'
  | 'paid'
  | 'rejected'
  | 'refunded';

export type DepositType = 'percentage' | 'fixed';

export type DepositMode = 'inherit' | 'disabled' | 'percentage' | 'fixed';

export type DepositStatus =
  | 'not_required'
  | 'awaiting_deposit'
  | 'pending_verification'
  | 'deposit_confirmed'
  | 'rejected'
  | 'refunded';

export type PaymentKind = 'full' | 'deposit' | 'remaining' | 'additional' | 'refund';

export type PackageTier = 'basic' | 'gold' | 'vip' | 'custom';

export type ServiceCategory = 'privacy' | 'hospitality';

export type PricingType = 'fixed' | 'per_unit' | 'starting_from';

export interface UserRecord {
  uid: string;
  email?: string;
  role: 'customer' | 'admin' | 'staff';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerProfile {
  uid: string;
  fullName: string;
  phone?: string;
  phoneVerified?: boolean;
  city?: CityCode | '';
  email?: string;
  updatedAt?: unknown;
}

export interface AdminRole {
  uid: string;
  email?: string;
  name?: string;
  role: 'super_admin' | 'manager' | 'staff';
  active: boolean;
  createdAt?: unknown;
}

export interface PackageItem {
  id: string;
  slug: string;
  name: string;
  subtitle?: string;
  description: string;
  tier: PackageTier;
  price: number | null;
  bundleDiscountPercent?: number;
  standaloneTotal?: number | null;
  bundleSavings?: number | null;
  isActive: boolean;
  isVisible?: boolean;
  isMostPopular?: boolean;
  duration?: string;
  cities?: CityCode[];
  deliverables?: string[];
  imageUrl?: string;
  features: string[];
  serviceIds?: string[];
  depositMode?: DepositMode;
  depositValue?: number | null;
  requiresSchedule?: boolean;
  requiresHall?: boolean;
  requiresGuestInfo?: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ServiceItem {
  id: string;
  slug: string;
  name: string;
  category: ServiceCategory;
  description: string;
  details: string[];
  pricingType: PricingType;
  unitLabel?: string;
  price: number | null;
  allowQuantity: boolean;
  maxQuantity?: number;
  cities: CityCode[];
  isActive: boolean;
  imageUrl?: string;
  depositMode?: DepositMode;
  depositValue?: number | null;
  requiresSchedule?: boolean;
  requiresHall?: boolean;
  requiresGuestInfo?: boolean;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PackageServiceLink {
  id: string;
  packageId: string;
  serviceId: string;
  quantity: number;
  bundleUnitPrice?: number | null;
  note?: string;
  sortOrder?: number;
}

export interface PackageOrderItemSnapshot {
  serviceId: string;
  name: string;
  quantity: number;
  standaloneUnitPrice: number | null;
  bundleUnitPrice: number | null;
  standaloneLineTotal: number | null;
  bundleLineTotal: number | null;
  savings: number | null;
  note?: string;
}

export interface CartItem {
  key: string;
  itemType: 'package' | 'service';
  refId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  allowQuantity: boolean;
  maxQuantity?: number;
  imageUrl?: string;
}

export interface BookingSummaryItem {
  itemType: 'package' | 'service';
  refId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface Booking {
  id: string;
  referenceNumber: string;
  userId: string;
  city: CityCode;
  eventDate: string;
  startTime: string;
  endTime?: string;
  durationHours?: number;
  hallName: string;
  hallAddress: string;
  guestCount: number;
  eventType: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  notes?: string;
  itemsSummary: BookingSummaryItem[];
  totalAmount: number;
  depositRequired: number;
  paidAmount: number;
  remainingAmount: number;
  depositStatus: DepositStatus;
  status: BookingStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  adminNotes?: string;
  assignedStaffIds?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  bookingId: string;
  subtotal: number;
  total: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PaymentRecord {
  id: string;
  bookingId?: string | null;
  packageOrderId?: string | null;
  userId?: string | null;
  method: PaymentMethod;
  paymentKind: PaymentKind;
  amount: number;
  status: PaymentStatus;
  receiptPath?: string;
  bankName?: string;
  accountHolder?: string;
  transferRef?: string;
  notes?: string;
  reviewNotes?: string;
  verifiedBy?: string;
  paidAt?: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BankTransferRecord {
  id: string;
  bookingId: string;
  paymentId: string;
  userId: string;
  bankName?: string;
  accountHolder?: string;
  transferRef?: string;
  receiptDataUrl: string;
  status: 'pending_verification' | 'approved' | 'rejected';
  reviewNotes?: string;
  reviewedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AvailabilityDay {
  id: string;
  date: string;
  city: CityCode;
  isBlocked: boolean;
  blockedSlots: string[];
  bookedSlots: string[];
  maxBookingsPerSlot: number;
  note?: string;
  updatedAt?: unknown;
}

export interface StaffMember {
  id: string;
  name: string;
  role: string;
  phone?: string;
  city: CityCode | 'both';
  specialty?: string;
  isActive: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffAssignment {
  id: string;
  staffId: string;
  packageOrderId?: string | null;
  bookingId?: string | null;
  startsAt: string;
  endsAt: string;
  status: 'assigned' | 'confirmed' | 'completed' | 'cancelled' | 'no_show';
  role?: string;
  notes?: string;
  createdAt?: unknown;
}

export interface AppNotification {
  id: string;
  targetRole: 'user' | 'admin';
  userId: string;
  createdBy: string;
  title: string;
  message: string;
  type: string;
  relatedBookingId?: string;
  isRead: boolean;
  createdAt?: unknown;
}

export interface ReviewItem {
  id: string;
  customerName: string;
  city: CityCode;
  eventType: string;
  rating: number;
  comment: string;
  isApproved: boolean;
  createdAt?: unknown;
}

export interface FaqItem {
  id: string;
  question: string;
  answer: string;
  category?: string;
  sortOrder: number;
  isActive: boolean;
  updatedAt?: unknown;
}

export interface HeroBannerItem {
  id: string;
  title: string;
  subtitle: string;
  imageUrl: string;
  targetLink: string;
  primaryBtnLabel: string;
  primaryBtnLink: string;
  secondaryBtnLabel: string;
  secondaryBtnLink: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PromoBannerConfig {
  title: string;
  subtitle: string;
  buttonLabel: string;
  targetLink: string;
  imageUrl: string;
  isActive: boolean;
}

export interface SeasonalOfferConfig {
  enabled: boolean;
  title: string;
  subtitle: string;
  discountPercent: number;
  startsAt: string;
  endsAt: string;
  targetLink: string;
}

export interface StoreSettings {
  id?: string;
  storeNameAr: string;
  storeNameEn: string;
  logoUrl?: string;
  whatsapp: string;
  snapchat: string;
  tiktok: string;
  instagram?: string;
  seasonalOffer?: SeasonalOfferConfig;
  depositReminderDays?: number;
  cities: CityCode[];
  workingHours?: string;
  bankName?: string;
  bankAccountName?: string;
  bankAccountNumber?: string;
  bankIban?: string;
  cashPaymentPolicy?: string;
  depositEnabled?: boolean;
  depositType?: DepositType;
  depositValue?: number | null;
  heroTitle?: string;
  heroSubtitle?: string;
  heroImageUrl?: string;
  heroBanners?: HeroBannerItem[];
  promoBanner?: PromoBannerConfig;
  aboutContent?: string;
  bookingPolicy?: string;
  cancellationPolicy?: string;
  taxPercent?: number;
  transportFeeMakkah?: number;
  transportFeeJeddah?: number;
  quoteValidityDays?: number;
  customBundleDiscountPercent?: number;
  pricingAdjustments?: Record<string, unknown>;
  onlinePaymentEnabled?: boolean;
  termsOfUse?: string;
  privacyPolicy?: string;
  updatedAt?: unknown;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: string;
  createdAt?: unknown;
}

export const CITY_LABELS: Record<CityCode, string> = {
  makkah: 'مكة المكرمة',
  jeddah: 'جدة',
};

export const BOOKING_STATUS_LABELS: Record<BookingStatus, string> = {
  new: 'جديد',
  pending_review: 'بانتظار المراجعة',
  pending_confirmation: 'بانتظار التأكيد',
  confirmed: 'مؤكد',
  in_progress: 'جارٍ التنفيذ',
  completed: 'مكتمل',
  cancelled: 'ملغي',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  unpaid: 'غير مدفوع',
  awaiting_deposit: 'بانتظار دفع العربون',
  pending_verification: 'بانتظار مراجعة التحويل',
  deposit_confirmed: 'تم تأكيد العربون',
  paid: 'مدفوع بالكامل',
  rejected: 'مرفوض',
  refunded: 'مسترد',
};

export const DEPOSIT_STATUS_LABELS: Record<DepositStatus, string> = {
  not_required: 'لا يتطلب عربون',
  awaiting_deposit: 'بانتظار دفع العربون',
  pending_verification: 'بانتظار مراجعة التحويل',
  deposit_confirmed: 'تم تأكيد العربون',
  rejected: 'مرفوض',
  refunded: 'مسترد',
};

export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = {
  full: 'دفعة كاملة',
  deposit: 'عربون',
  remaining: 'المتبقي',
  additional: 'دفعة إضافية',
  refund: 'استرداد',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'الدفع النقدي (كاش)',
  bank_transfer: 'التحويل البنكي',
  online: 'الدفع الإلكتروني (عند تفعيل المزود)',
};

export const PRICING_TYPE_LABELS: Record<PricingType, string> = {
  fixed: 'سعر ثابت للمناسبة',
  per_unit: 'لكل وحدة / موظفة',
  starting_from: 'يبدأ من',
};

export const TIME_SLOTS = [
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
  '21:00',
  '22:00',
  '23:00',
];

export type PackageOrderStatus =
  | 'new_pending_review'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'rejected'
  | 'cancelled';

export type OrderPaymentStatus =
  | 'cash_on_agreement'
  | 'awaiting_deposit'
  | 'pending_verification'
  | 'deposit_confirmed'
  | 'paid'
  | 'rejected'
  | 'refunded';

export const ORDER_PAYMENT_STATUS_LABELS: Record<OrderPaymentStatus, string> = {
  cash_on_agreement: 'الدفع عند الاتفاق أو التنفيذ',
  awaiting_deposit: 'بانتظار دفع العربون',
  pending_verification: 'بانتظار مراجعة التحويل',
  deposit_confirmed: 'تم تأكيد العربون',
  paid: 'مدفوع بالكامل',
  rejected: 'مرفوض',
  refunded: 'مسترد',
};

export const PACKAGE_ORDER_STATUS_LABELS: Record<PackageOrderStatus, string> = {
  new_pending_review: 'طلب جديد – بانتظار المراجعة',
  approved: 'مقبول / مؤكد',
  in_progress: 'قيد التنفيذ',
  completed: 'مكتمل',
  rejected: 'مرفوض',
  cancelled: 'ملغي',
};

export interface PackageOrderServiceLine {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number | null;
  lineTotal: number | null;
}

export interface PackageOrderRecord {
  id: string;
  orderNumber: string;
  userId?: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  city: CityCode;
  eventType: string;
  eventDate: string;
  eventTime: string;
  hallName: string;
  guestCount: number | null;
  packageId?: string;
  packageName?: string;
  packagePrice?: number | null;
  packageQuantity: number;
  packageFeatures?: string[];
  packageItems?: PackageOrderItemSnapshot[];
  servicesItems: PackageOrderServiceLine[];
  totalAmount: number | null;
  depositRequired: number;
  paidAmount: number;
  remainingAmount: number;
  depositStatus: DepositStatus;
  hasUnpricedItems: boolean;
  orderKind?: 'priced_order' | 'pricing_request';
  paymentMethod: PaymentMethod;
  paymentStatus: OrderPaymentStatus;
  bankName?: string;
  accountHolder?: string;
  transferRef?: string;
  receiptPath?: string;
  notes?: string;
  status: PackageOrderStatus;
  adminNotes?: string;
  emailStatus: 'pending' | 'sent' | 'failed' | 'disabled';
  emailError?: string;
  emailSentAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export type EmailProvider = 'resend' | 'smtp';

export type ResendConnectionStatus =
  | 'connected'
  | 'disconnected'
  | 'needs_setup'
  | 'error';

export type ResendDomainStatus =
  | 'verified'
  | 'unverified'
  | 'pending'
  | 'test_mode'
  | 'needs_setup';

export type EmailLogStatus =
  | 'sending'
  | 'accepted'
  | 'delivered'
  | 'failed'
  | 'pending_retry'
  | 'disabled'
  | 'sent';

export interface EmailNotificationPreferences {
  newOrder: boolean;
  newBooking: boolean;
  newBankTransfer: boolean;
  bookingConfirmed: boolean;
  bookingCancelled: boolean;
  emailFailed: boolean;
}

export interface ResendDnsRecord {
  record: string;
  name: string;
  type: string;
  ttl?: string;
  status: string;
  value: string;
  priority?: number;
}

export interface EmailSettingsView {
  serviceName: string;
  provider: EmailProvider;
  recipientEmail: string;
  senderEmail: string;
  fromName: string;
  replyTo: string;
  sendingDomain: string;
  domainStatus: ResendDomainStatus;
  dkimStatus: string;
  spfStatus: string;
  dnsRecords: ResendDnsRecord[];
  connectionStatus: ResendConnectionStatus;
  webhooksEnabled: boolean;
  hasResendApiKey: boolean;
  hasWebhookSecret: boolean;
  hasSmtpPass: boolean;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  notificationsEnabled: boolean;
  notificationPreferences: EmailNotificationPreferences;
  lastSentAt?: string | null;
  lastSentMessageId?: string;
  lastSentSubject?: string;
  lastSentRecipient?: string;
  lastDeliveryStatus?: string;
  lastError?: string;
  lastTestedAt?: string | null;
  envConfigured: boolean;
}

export interface EmailNotificationLog {
  id: string;
  orderId?: string;
  orderNumber: string;
  notificationType?: string;
  recipientEmail: string;
  subject: string;
  provider: string;
  status: EmailLogStatus;
  providerMessageId?: string;
  errorMessage?: string;
  retryCount?: number;
  webhookEvent?: string;
  sentAt?: string | null;
  deliveredAt?: string | null;
  createdAt: string;
}

export interface StoreBankDetails {
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankIban: string;
}

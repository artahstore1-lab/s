/**
 * Pure admin-operations helpers.
 *
 * These functions deliberately depend only on the loose structural shapes
 * below (camelCase and common snake_case aliases), not on the app's domain
 * types, so bookings, orders, API rows, or test fixtures can all be passed
 * in. Nothing here mutates its input or performs I/O.
 */

export type AdminDateValue = string | number | Date | null | undefined;

export interface AdminOrderItemLike {
  itemType?: string | null;
  type?: string | null;
  kind?: string | null;
  refId?: string | number | null;
  id?: string | number | null;
  serviceId?: string | number | null;
  service_id?: string | number | null;
  packageId?: string | number | null;
  package_id?: string | number | null;
  name?: string | null;
  title?: string | null;
  quantity?: number | string | null;
  unitPrice?: number | string | null;
  unit_price?: number | string | null;
  price?: number | string | null;
  lineTotal?: number | string | null;
  line_total?: number | string | null;
  total?: number | string | null;
}

export type AdminStaffRef =
  | string
  | number
  | { id?: string | number | null; uid?: string | number | null; name?: string | null };

export interface AdminOrderLike {
  id?: string | number | null;
  referenceNumber?: string | number | null;
  reference_number?: string | number | null;
  orderNumber?: string | number | null;
  order_number?: string | number | null;
  bookingId?: string | number | null;
  booking_id?: string | number | null;
  userId?: string | number | null;
  user_id?: string | number | null;
  city?: string | null;
  status?: string | null;
  paymentStatus?: string | null;
  payment_status?: string | null;
  depositStatus?: string | null;
  deposit_status?: string | null;
  eventDate?: AdminDateValue;
  event_date?: AdminDateValue;
  date?: AdminDateValue;
  startTime?: string | Date | null;
  start_time?: string | Date | null;
  endTime?: string | Date | null;
  end_time?: string | Date | null;
  durationHours?: number | string | null;
  duration_hours?: number | string | null;
  durationMinutes?: number | string | null;
  duration_minutes?: number | string | null;
  createdAt?: unknown;
  created_at?: unknown;
  customerName?: string | null;
  customer_name?: string | null;
  customerPhone?: string | null;
  customer_phone?: string | null;
  customerEmail?: string | null;
  customer_email?: string | null;
  hallName?: string | null;
  hall_name?: string | null;
  hallAddress?: string | null;
  hall_address?: string | null;
  eventType?: string | null;
  event_type?: string | null;
  guestCount?: number | string | null;
  guest_count?: number | string | null;
  notes?: string | null;
  adminNotes?: string | null;
  admin_notes?: string | null;
  totalAmount?: number | string | null;
  total_amount?: number | string | null;
  total?: number | string | null;
  subtotal?: number | string | null;
  amount?: number | string | null;
  paidAmount?: number | string | null;
  paid_amount?: number | string | null;
  amountPaid?: number | string | null;
  paid?: number | string | null;
  remainingAmount?: number | string | null;
  remaining_amount?: number | string | null;
  balanceDue?: number | string | null;
  depositRequired?: number | string | null;
  deposit_required?: number | string | null;
  depositAmount?: number | string | null;
  refundedAmount?: number | string | null;
  refunded_amount?: number | string | null;
  assignedStaffIds?: readonly (string | number)[] | null;
  assigned_staff_ids?: readonly (string | number)[] | null;
  staffIds?: readonly (string | number)[] | null;
  staff_ids?: readonly (string | number)[] | null;
  assignedStaff?: readonly AdminStaffRef[] | null;
  itemsSummary?: readonly AdminOrderItemLike[] | null;
  items_summary?: readonly AdminOrderItemLike[] | null;
  items?: readonly AdminOrderItemLike[] | null;
}

export interface AdminOrderFilters {
  /** Free text matched against reference, customer, phone, hall, items, notes… */
  query?: string;
  city?: string | readonly string[];
  status?: string | readonly string[];
  paymentStatus?: string | readonly string[];
  depositStatus?: string | readonly string[];
  /** Inclusive event-date range, `YYYY-MM-DD` (or any parseable date). */
  dateFrom?: AdminDateValue;
  dateTo?: AdminDateValue;
  /** Inclusive creation-date range. */
  createdFrom?: AdminDateValue;
  createdTo?: AdminDateValue;
  staffId?: string | number;
  unassignedOnly?: boolean;
  minTotal?: number;
  maxTotal?: number;
  hasRemainingBalance?: boolean;
  itemType?: string;
  itemId?: string | number;
  itemName?: string;
  timeZone?: string;
}

export interface DailyOperationsOptions {
  date?: AdminDateValue;
  timeZone?: string;
}

export interface DailyOperationsSummary {
  date: string;
  /** Orders whose event falls on `date` (cancelled included). */
  totalOrders: number;
  activeOrders: number;
  completedOrders: number;
  cancelledOrders: number;
  /** Orders created on `date`, whatever their event date. */
  createdOrders: number;
  guestCount: number;
  byStatus: Record<string, number>;
  byCity: Record<string, number>;
  byPaymentStatus: Record<string, number>;
  /** Money below excludes cancelled orders; see `cancelledAmount`. */
  grossAmount: number;
  paidAmount: number;
  remainingAmount: number;
  depositRequired: number;
  cancelledAmount: number;
  assignedOrders: number;
  unassignedOrders: number;
  uniqueStaffCount: number;
  earliestStartTime: string | null;
  latestEndTime: string | null;
  needsAttention: {
    unassignedOrderIds: string[];
    pendingVerificationOrderIds: string[];
    outstandingBalanceOrderIds: string[];
    awaitingDepositOrderIds: string[];
    newOrderIds: string[];
  };
}

export interface FinancialReportOptions {
  /** Inclusive event-date range; orders without a date are excluded if set. */
  dateFrom?: AdminDateValue;
  dateTo?: AdminDateValue;
  /** Default false: cancelled orders contribute nothing anywhere. */
  includeCancelled?: boolean;
  timeZone?: string;
}

export interface FinancialBreakdownRow {
  key: string;
  label: string;
  orderCount: number;
  /** Line count / summed quantities; only meaningful for package/service rows. */
  itemCount: number;
  quantity: number;
  grossAmount: number;
  paidAmount: number;
  remainingAmount: number;
  /** Gross as a fraction (0–1) of the report's total gross. */
  shareOfGross: number;
}

export interface FinancialReport {
  orderCount: number;
  grossAmount: number;
  paidAmount: number;
  remainingAmount: number;
  depositRequired: number;
  refundedAmount: number;
  averageOrderValue: number;
  /** paid / gross as a fraction (0–1), or null when gross is zero. */
  collectionRate: number | null;
  byCity: FinancialBreakdownRow[];
  byPackage: FinancialBreakdownRow[];
  byService: FinancialBreakdownRow[];
  byStatus: FinancialBreakdownRow[];
  byPaymentStatus: FinancialBreakdownRow[];
}

export type CsvColumn<T> =
  | string
  | {
      key?: string;
      label: string;
      value?: (row: T) => unknown;
    };

export interface CsvOptions {
  /** Prefix a UTF-8 BOM so Excel renders Arabic correctly. */
  includeBom?: boolean;
  lineEnding?: string;
}

export interface StaffAssignmentLike extends AdminOrderLike {
  staffId?: string | number | null;
  staff_id?: string | number | null;
  orderId?: string | number | null;
  order_id?: string | number | null;
  start?: string | Date | null;
  end?: string | Date | null;
}

export interface StaffConflictOptions {
  /** Minimum gap required between two assignments of the same person. */
  bufferMinutes?: number;
  /** Assumed length when neither end time nor duration is known. Default 60. */
  defaultDurationMinutes?: number;
  includeCancelled?: boolean;
  excludeStatuses?: readonly string[];
  timeZone?: string;
}

export interface NormalizedStaffAssignment {
  staffId: string;
  orderId: string;
  referenceNumber: string | null;
  date: string;
  /** `HH:MM`; an end past midnight is reported as e.g. `25:00`. */
  startTime: string;
  endTime: string;
  startMinutes: number;
  endMinutes: number;
  crossesMidnight: boolean;
}

export interface StaffAssignmentConflict {
  staffId: string;
  date: string;
  first: NormalizedStaffAssignment;
  second: NormalizedStaffAssignment;
  /** Actual overlap; 0 when the clash is only the required buffer. */
  overlapMinutes: number;
  /** Gap between the assignments when they do not overlap, else 0. */
  gapMinutes: number;
}

const DEFAULT_TIME_ZONE = 'Asia/Riyadh';
const CANCELLED_STATUSES = new Set(['cancelled', 'canceled', 'ملغي', 'ملغى', 'ملغية']);
const UNKNOWN_KEY = 'unknown';
const UNKNOWN_LABEL = 'غير محدد';
const CITY_LABELS: Record<string, string> = {
  makkah: 'مكة',
  mecca: 'مكة',
  jeddah: 'جدة',
  مكة: 'مكة',
  مكه: 'مكة',
  جدة: 'جدة',
  جده: 'جدة',
};

/* ------------------------------------------------------------------ */
/* Small shared helpers                                                */
/* ------------------------------------------------------------------ */

function roundMoney(value: number): number {
  const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const cleaned = normalizeDigits(value).replace(/[,\s]/g, '').replace(/ر\.?س\.?|SAR/gi, '');
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function firstNumber(...values: unknown[]): number | null {
  for (const value of values) {
    const parsed = toNumber(value);
    if (parsed !== null) return parsed;
  }
  return null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (value === null || value === undefined) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
}

function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const zero = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String(code - zero);
  });
}

/**
 * Normalizes text for search/comparison: case, Arabic letter variants,
 * diacritics, tatweel, and Arabic-Indic digits.
 */
export function normalizeAdminSearchText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return normalizeDigits(String(value))
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

function digitsOnly(value: unknown): string {
  return normalizeDigits(String(value ?? '')).replace(/\D/g, '');
}

function orderId(order: AdminOrderLike): string {
  return (
    firstString(order.id, order.referenceNumber, order.reference_number, order.orderNumber, order.order_number, order.bookingId, order.booking_id) ??
    ''
  );
}

function orderReference(order: AdminOrderLike): string | null {
  return firstString(
    order.referenceNumber,
    order.reference_number,
    order.orderNumber,
    order.order_number,
    order.id,
    order.bookingId,
    order.booking_id,
  );
}

function orderStatus(order: AdminOrderLike): string {
  return firstString(order.status) ?? UNKNOWN_KEY;
}

function isCancelled(order: AdminOrderLike): boolean {
  return CANCELLED_STATUSES.has(normalizeAdminSearchText(order.status));
}

function orderItems(order: AdminOrderLike): readonly AdminOrderItemLike[] {
  return order.itemsSummary ?? order.items_summary ?? order.items ?? [];
}

function orderStaffIds(order: AdminOrderLike): string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    const text = firstString(value);
    if (text) ids.add(text);
  };
  for (const id of order.assignedStaffIds ?? []) add(id);
  for (const id of order.assigned_staff_ids ?? []) add(id);
  for (const id of order.staffIds ?? []) add(id);
  for (const id of order.staff_ids ?? []) add(id);
  for (const member of order.assignedStaff ?? []) {
    if (typeof member === 'object' && member !== null) add(member.id ?? member.uid);
    else add(member);
  }
  return [...ids];
}

interface OrderMoney {
  gross: number;
  paid: number;
  remaining: number;
  depositRequired: number;
  refunded: number;
}

function orderMoney(order: AdminOrderLike): OrderMoney {
  const gross = firstNumber(order.totalAmount, order.total_amount, order.total, order.subtotal, order.amount) ?? 0;
  const paid = firstNumber(order.paidAmount, order.paid_amount, order.amountPaid, order.paid) ?? 0;
  const remaining =
    firstNumber(order.remainingAmount, order.remaining_amount, order.balanceDue) ??
    Math.max(gross - paid, 0);
  return {
    gross,
    paid,
    remaining,
    depositRequired: firstNumber(order.depositRequired, order.deposit_required, order.depositAmount) ?? 0,
    refunded: firstNumber(order.refundedAmount, order.refunded_amount) ?? 0,
  };
}

/**
 * Calendar-date key (`YYYY-MM-DD`) for a date-like value. Plain date strings
 * and naive datetimes keep their written date; instants (Date, timestamp, or
 * offset-bearing strings) are converted into `timeZone`.
 */
export function adminDateKey(value: unknown, timeZone: string = DEFAULT_TIME_ZONE): string | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'string') {
    const text = normalizeDigits(value.trim());
    const plain = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (plain) {
      const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})\s*$/i.test(text);
      if (!plain[4] || !hasOffset) return `${plain[1]}-${plain[2]}-${plain[3]}`;
    } else if (/^\d{4}\/\d{2}\/\d{2}$/.test(text)) {
      return text.replace(/\//g, '-');
    }
  }

  const instant =
    value instanceof Date ? value : typeof value === 'number' || typeof value === 'string' ? new Date(value) : null;
  if (!instant || Number.isNaN(instant.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instant);
    const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? '';
    const key = `${part('year')}-${part('month')}-${part('day')}`;
    return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : null;
  } catch {
    return instant.toISOString().slice(0, 10);
  }
}

function orderEventDateKey(order: AdminOrderLike, timeZone: string): string | null {
  return adminDateKey(order.eventDate ?? order.event_date ?? order.date, timeZone);
}

function orderCreatedDateKey(order: AdminOrderLike, timeZone: string): string | null {
  return adminDateKey(order.createdAt ?? order.created_at, timeZone);
}

/* ------------------------------------------------------------------ */
/* Filtering / searching                                               */
/* ------------------------------------------------------------------ */

function matchesValueList(actual: string | null | undefined, expected: string | readonly string[] | undefined): boolean {
  if (expected === undefined) return true;
  const options = (Array.isArray(expected) ? expected : [expected])
    .map((entry) => normalizeAdminSearchText(entry))
    .filter(Boolean);
  if (options.length === 0) return true;
  return options.includes(normalizeAdminSearchText(actual ?? ''));
}

function inDateRange(key: string | null, from: AdminDateValue, to: AdminDateValue, timeZone: string): boolean {
  const fromKey = adminDateKey(from, timeZone);
  const toKey = adminDateKey(to, timeZone);
  if (!fromKey && !toKey) return true;
  if (!key) return false;
  if (fromKey && key < fromKey) return false;
  if (toKey && key > toKey) return false;
  return true;
}

function itemTypeOf(item: AdminOrderItemLike): string {
  const declared = normalizeAdminSearchText(item.itemType ?? item.type ?? item.kind ?? '');
  if (declared) return declared;
  if (item.packageId ?? item.package_id) return 'package';
  if (item.serviceId ?? item.service_id) return 'service';
  return UNKNOWN_KEY;
}

function itemRefId(item: AdminOrderItemLike): string | null {
  return firstString(
    item.refId,
    item.packageId,
    item.package_id,
    item.serviceId,
    item.service_id,
    item.id,
  );
}

function itemName(item: AdminOrderItemLike): string {
  return firstString(item.name, item.title) ?? UNKNOWN_LABEL;
}

function searchableText(order: AdminOrderLike): string {
  const parts: unknown[] = [
    order.id,
    order.referenceNumber,
    order.reference_number,
    order.orderNumber,
    order.order_number,
    order.bookingId,
    order.booking_id,
    order.userId,
    order.user_id,
    order.customerName,
    order.customer_name,
    order.customerPhone,
    order.customer_phone,
    order.customerEmail,
    order.customer_email,
    order.city,
    CITY_LABELS[normalizeAdminSearchText(order.city ?? '')],
    order.status,
    order.paymentStatus,
    order.payment_status,
    order.depositStatus,
    order.deposit_status,
    order.eventDate,
    order.event_date,
    order.date,
    order.hallName,
    order.hall_name,
    order.hallAddress,
    order.hall_address,
    order.eventType,
    order.event_type,
    order.notes,
    order.adminNotes,
    order.admin_notes,
    ...orderStaffIds(order),
  ];
  for (const item of orderItems(order)) {
    parts.push(itemName(item), itemRefId(item), itemTypeOf(item));
  }
  return normalizeAdminSearchText(parts.filter((part) => part !== null && part !== undefined).join(' '));
}

function matchesQuery(order: AdminOrderLike, query: string): boolean {
  const needle = normalizeAdminSearchText(query);
  if (!needle) return true;
  // Every word must appear somewhere, so "سارة جدة" narrows instead of widening.
  const haystack = searchableText(order);
  if (needle.split(' ').every((word) => haystack.includes(word))) return true;
  // Phone/reference lookup ignoring formatting: "0555 123" finds "0555123…".
  const needleDigits = digitsOnly(query);
  if (needleDigits.length >= 3) {
    const phoneDigits = digitsOnly(order.customerPhone ?? order.customer_phone ?? '');
    const referenceDigits = digitsOnly(orderReference(order) ?? '');
    if (phoneDigits.includes(needleDigits) || referenceDigits.includes(needleDigits)) return true;
  }
  return false;
}

/** Returns a new array with the orders matching every supplied filter. */
export function filterAdminOrders<T extends AdminOrderLike>(
  orders: readonly T[],
  filters: AdminOrderFilters = {},
): T[] {
  const timeZone = filters.timeZone ?? DEFAULT_TIME_ZONE;
  return orders.filter((order) => {
    if (filters.query && !matchesQuery(order, filters.query)) return false;
    if (!matchesValueList(order.city, filters.city)) return false;
    if (!matchesValueList(order.status, filters.status)) return false;
    if (!matchesValueList(order.paymentStatus ?? order.payment_status, filters.paymentStatus)) return false;
    if (!matchesValueList(order.depositStatus ?? order.deposit_status, filters.depositStatus)) return false;
    if (!inDateRange(orderEventDateKey(order, timeZone), filters.dateFrom, filters.dateTo, timeZone)) return false;
    if (!inDateRange(orderCreatedDateKey(order, timeZone), filters.createdFrom, filters.createdTo, timeZone)) {
      return false;
    }

    const staffIds = orderStaffIds(order);
    if (filters.staffId !== undefined && !staffIds.includes(String(filters.staffId))) return false;
    if (filters.unassignedOnly && staffIds.length > 0) return false;

    const money = orderMoney(order);
    if (filters.minTotal !== undefined && money.gross < filters.minTotal) return false;
    if (filters.maxTotal !== undefined && money.gross > filters.maxTotal) return false;
    if (filters.hasRemainingBalance !== undefined && money.remaining > 0 !== filters.hasRemainingBalance) {
      return false;
    }

    if (filters.itemType || filters.itemId !== undefined || filters.itemName) {
      const wantedType = filters.itemType ? normalizeAdminSearchText(filters.itemType) : null;
      const wantedName = filters.itemName ? normalizeAdminSearchText(filters.itemName) : null;
      const found = orderItems(order).some((item) => {
        if (wantedType && itemTypeOf(item) !== wantedType) return false;
        if (filters.itemId !== undefined && itemRefId(item) !== String(filters.itemId)) return false;
        if (wantedName && !normalizeAdminSearchText(itemName(item)).includes(wantedName)) return false;
        return true;
      });
      if (!found) return false;
    }
    return true;
  });
}

/** Convenience wrapper for a plain text search. */
export function searchAdminOrders<T extends AdminOrderLike>(orders: readonly T[], query: string): T[] {
  return filterAdminOrders(orders, { query });
}

/* ------------------------------------------------------------------ */
/* Daily operations summary                                            */
/* ------------------------------------------------------------------ */

function countBy(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries([...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
}

function parseTimeToMinutes(value: unknown, timeZone: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(value);
      const hour = Number(parts.find((part) => part.type === 'hour')?.value);
      const minute = Number(parts.find((part) => part.type === 'minute')?.value);
      return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null;
    } catch {
      return value.getHours() * 60 + value.getMinutes();
    }
  }
  const text = normalizeDigits(String(value).trim());
  // Full datetime: take its written time when naive, convert when offset-bearing.
  const datetime = text.match(/^\d{4}-\d{2}-\d{2}[T ](\d{1,2}):(\d{2})/);
  if (datetime) {
    if (/(?:Z|[+-]\d{2}:?\d{2})\s*$/i.test(text)) return parseTimeToMinutes(new Date(text), timeZone);
    return Number(datetime[1]) * 60 + Number(datetime[2]);
  }
  const match = text.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*(am|pm|ص|م|صباحا|صباحاً|مساء|مساءً)?$/i);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (hour > 24 || minute > 59) return null;
  const marker = match[3]?.toLowerCase();
  const isPm = marker === 'pm' || marker === 'م' || marker?.startsWith('مساء');
  const isAm = marker === 'am' || marker === 'ص' || marker?.startsWith('صباح');
  if (isPm && hour < 12) hour += 12;
  if (isAm && hour === 12) hour = 0;
  return hour * 60 + minute;
}

function formatMinutes(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function orderStartMinutes(order: AdminOrderLike, timeZone: string): number | null {
  return parseTimeToMinutes(order.startTime ?? order.start_time, timeZone);
}

function orderEndMinutes(order: AdminOrderLike, timeZone: string, defaultDurationMinutes: number): number | null {
  const start = orderStartMinutes(order, timeZone);
  if (start === null) return null;
  const explicitEnd = parseTimeToMinutes(order.endTime ?? order.end_time, timeZone);
  if (explicitEnd !== null && explicitEnd !== start) {
    // An end at/before the start means the event runs past midnight.
    return explicitEnd < start ? explicitEnd + 24 * 60 : explicitEnd;
  }
  const durationMinutes =
    firstNumber(order.durationMinutes, order.duration_minutes) ??
    (() => {
      const hours = firstNumber(order.durationHours, order.duration_hours);
      return hours === null ? null : hours * 60;
    })();
  return start + (durationMinutes !== null && durationMinutes > 0 ? durationMinutes : defaultDurationMinutes);
}

export function summarizeDailyOperations<T extends AdminOrderLike>(
  orders: readonly T[],
  date: string,
  options?: DailyOperationsOptions,
): DailyOperationsSummary;
export function summarizeDailyOperations<T extends AdminOrderLike>(
  orders: readonly T[],
  options: DailyOperationsOptions & { date: AdminDateValue },
): DailyOperationsSummary;
export function summarizeDailyOperations<T extends AdminOrderLike>(
  orders: readonly T[],
  dateOrOptions: string | (DailyOperationsOptions & { date: AdminDateValue }),
  maybeOptions: DailyOperationsOptions = {},
): DailyOperationsSummary {
  const options: DailyOperationsOptions =
    typeof dateOrOptions === 'string' ? { ...maybeOptions, date: dateOrOptions } : dateOrOptions;
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const date = adminDateKey(options.date, timeZone) ?? String(options.date ?? '');

  const dayOrders = orders.filter((order) => orderEventDateKey(order, timeZone) === date);
  const liveOrders = dayOrders.filter((order) => !isCancelled(order));
  const staffIds = new Set(liveOrders.flatMap((order) => orderStaffIds(order)));

  const starts = liveOrders
    .map((order) => orderStartMinutes(order, timeZone))
    .filter((value): value is number => value !== null);
  const ends = liveOrders
    .map((order) => orderEndMinutes(order, timeZone, 0))
    .filter((value): value is number => value !== null);

  const idsWhere = (predicate: (order: T) => boolean) =>
    liveOrders.filter(predicate).map((order) => orderId(order)).filter(Boolean);
  const paymentState = (order: T) =>
    normalizeAdminSearchText(order.paymentStatus ?? order.payment_status ?? '');
  const depositState = (order: T) =>
    normalizeAdminSearchText(order.depositStatus ?? order.deposit_status ?? '');

  const sumMoney = (pick: (money: OrderMoney) => number, source: readonly T[] = liveOrders) =>
    roundMoney(source.reduce((total, order) => total + pick(orderMoney(order)), 0));

  return {
    date,
    totalOrders: dayOrders.length,
    activeOrders: liveOrders.filter((order) => normalizeAdminSearchText(order.status) !== 'completed').length,
    completedOrders: liveOrders.filter((order) => normalizeAdminSearchText(order.status) === 'completed').length,
    cancelledOrders: dayOrders.length - liveOrders.length,
    createdOrders: orders.filter((order) => orderCreatedDateKey(order, timeZone) === date).length,
    guestCount: liveOrders.reduce(
      (total, order) => total + (firstNumber(order.guestCount, order.guest_count) ?? 0),
      0,
    ),
    byStatus: countBy(dayOrders.map((order) => orderStatus(order))),
    byCity: countBy(dayOrders.map((order) => firstString(order.city) ?? UNKNOWN_KEY)),
    byPaymentStatus: countBy(
      dayOrders.map((order) => firstString(order.paymentStatus, order.payment_status) ?? UNKNOWN_KEY),
    ),
    grossAmount: sumMoney((money) => money.gross),
    paidAmount: sumMoney((money) => money.paid),
    remainingAmount: sumMoney((money) => money.remaining),
    depositRequired: sumMoney((money) => money.depositRequired),
    cancelledAmount: sumMoney(
      (money) => money.gross,
      dayOrders.filter((order) => isCancelled(order)),
    ),
    assignedOrders: liveOrders.filter((order) => orderStaffIds(order).length > 0).length,
    unassignedOrders: liveOrders.filter((order) => orderStaffIds(order).length === 0).length,
    uniqueStaffCount: staffIds.size,
    earliestStartTime: starts.length ? formatMinutes(Math.min(...starts)) : null,
    latestEndTime: ends.length ? formatMinutes(Math.max(...ends)) : null,
    needsAttention: {
      unassignedOrderIds: idsWhere(
        (order) =>
          orderStaffIds(order).length === 0 &&
          normalizeAdminSearchText(order.status) !== 'completed',
      ),
      pendingVerificationOrderIds: idsWhere(
        (order) => paymentState(order) === 'pending_verification' || depositState(order) === 'pending_verification',
      ),
      outstandingBalanceOrderIds: idsWhere((order) => orderMoney(order).remaining > 0),
      awaitingDepositOrderIds: idsWhere(
        (order) => paymentState(order) === 'awaiting_deposit' || depositState(order) === 'awaiting_deposit',
      ),
      newOrderIds: idsWhere((order) =>
        ['new', 'pending_review', 'pending_confirmation', 'pending'].includes(
          normalizeAdminSearchText(order.status),
        ),
      ),
    },
  };
}

/** One summary per event date present in `orders`, oldest first. */
export function summarizeOperationsByDay<T extends AdminOrderLike>(
  orders: readonly T[],
  options: DailyOperationsOptions = {},
): DailyOperationsSummary[] {
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const dates = [
    ...new Set(
      orders
        .map((order) => orderEventDateKey(order, timeZone))
        .filter((key): key is string => key !== null),
    ),
  ].sort();
  return dates.map((date) => summarizeDailyOperations(orders, date, { timeZone }));
}

/* ------------------------------------------------------------------ */
/* Financial reports                                                   */
/* ------------------------------------------------------------------ */

interface BreakdownAccumulator {
  key: string;
  label: string;
  orderIds: Set<string>;
  itemCount: number;
  quantity: number;
  gross: number;
  paid: number;
  remaining: number;
}

function addToBreakdown(
  map: Map<string, BreakdownAccumulator>,
  key: string,
  label: string,
  orderKey: string,
  amounts: { gross: number; paid: number; remaining: number },
  itemCount = 0,
  quantity = 0,
): void {
  let row = map.get(key);
  if (!row) {
    row = { key, label, orderIds: new Set(), itemCount: 0, quantity: 0, gross: 0, paid: 0, remaining: 0 };
    map.set(key, row);
  }
  row.orderIds.add(orderKey);
  row.itemCount += itemCount;
  row.quantity += quantity;
  row.gross += amounts.gross;
  row.paid += amounts.paid;
  row.remaining += amounts.remaining;
}

function finalizeBreakdown(map: Map<string, BreakdownAccumulator>, totalGross: number): FinancialBreakdownRow[] {
  return [...map.values()]
    .map((row) => ({
      key: row.key,
      label: row.label,
      orderCount: row.orderIds.size,
      itemCount: row.itemCount,
      quantity: row.quantity,
      grossAmount: roundMoney(row.gross),
      paidAmount: roundMoney(row.paid),
      remainingAmount: roundMoney(row.remaining),
      shareOfGross: totalGross > 0 ? Math.round((row.gross / totalGross) * 10000) / 10000 : 0,
    }))
    .sort((a, b) => b.grossAmount - a.grossAmount || a.label.localeCompare(b.label));
}

function itemLineGross(item: AdminOrderItemLike): number {
  const explicit = firstNumber(item.lineTotal, item.line_total, item.total);
  if (explicit !== null) return explicit;
  const unitPrice = firstNumber(item.unitPrice, item.unit_price, item.price);
  if (unitPrice === null) return 0;
  return unitPrice * (firstNumber(item.quantity) ?? 1);
}

/**
 * Aggregates revenue overall and by city, package, service, booking status,
 * and payment status.
 *
 * Package/service rows use each line's total as its gross; the order's paid
 * and remaining amounts are allocated across its lines in proportion to
 * line totals. When no line carries a price, the order gross is split
 * across lines by quantity so the rows still reconcile with the total.
 */
export function buildFinancialReport<T extends AdminOrderLike>(
  orders: readonly T[],
  options: FinancialReportOptions = {},
): FinancialReport {
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const included = orders.filter((order) => {
    if (!options.includeCancelled && isCancelled(order)) return false;
    return inDateRange(orderEventDateKey(order, timeZone), options.dateFrom, options.dateTo, timeZone);
  });

  const byCity = new Map<string, BreakdownAccumulator>();
  const byPackage = new Map<string, BreakdownAccumulator>();
  const byService = new Map<string, BreakdownAccumulator>();
  const byStatus = new Map<string, BreakdownAccumulator>();
  const byPaymentStatus = new Map<string, BreakdownAccumulator>();

  let gross = 0;
  let paid = 0;
  let remaining = 0;
  let depositRequired = 0;
  let refunded = 0;

  included.forEach((order, index) => {
    const money = orderMoney(order);
    const orderKey = orderId(order) || `row-${index}`;
    gross += money.gross;
    paid += money.paid;
    remaining += money.remaining;
    depositRequired += money.depositRequired;
    refunded += money.refunded;

    const cityKey = normalizeAdminSearchText(order.city ?? '') || UNKNOWN_KEY;
    addToBreakdown(byCity, cityKey, CITY_LABELS[cityKey] ?? firstString(order.city) ?? UNKNOWN_LABEL, orderKey, money);
    addToBreakdown(byStatus, orderStatus(order), orderStatus(order), orderKey, money);
    const paymentStatus = firstString(order.paymentStatus, order.payment_status) ?? UNKNOWN_KEY;
    addToBreakdown(byPaymentStatus, paymentStatus, paymentStatus, orderKey, money);

    const items = orderItems(order);
    if (items.length === 0) return;
    const lineGrosses = items.map(itemLineGross);
    const pricedTotal = lineGrosses.reduce((total, value) => total + Math.max(value, 0), 0);
    const quantities = items.map((item) => firstNumber(item.quantity) ?? 1);
    const quantityTotal = quantities.reduce((total, value) => total + Math.max(value, 0), 0);

    items.forEach((item, itemIndex) => {
      const type = itemTypeOf(item);
      if (type !== 'package' && type !== 'service') return;
      let lineGross = lineGrosses[itemIndex];
      let share: number;
      if (pricedTotal > 0) {
        share = Math.max(lineGross, 0) / pricedTotal;
      } else {
        // Unpriced snapshot: split the order gross by quantity.
        share = quantityTotal > 0 ? Math.max(quantities[itemIndex], 0) / quantityTotal : 1 / items.length;
        lineGross = money.gross * share;
      }
      const label = itemName(item);
      const key = itemRefId(item) ?? `${type}:${normalizeAdminSearchText(label)}`;
      addToBreakdown(
        type === 'package' ? byPackage : byService,
        key,
        label,
        orderKey,
        {
          gross: lineGross,
          paid: money.paid * share,
          remaining: money.remaining * share,
        },
        1,
        quantities[itemIndex],
      );
    });
  });

  return {
    orderCount: included.length,
    grossAmount: roundMoney(gross),
    paidAmount: roundMoney(paid),
    remainingAmount: roundMoney(remaining),
    depositRequired: roundMoney(depositRequired),
    refundedAmount: roundMoney(refunded),
    averageOrderValue: included.length ? roundMoney(gross / included.length) : 0,
    collectionRate: gross > 0 ? Math.round((paid / gross) * 10000) / 10000 : null,
    byCity: finalizeBreakdown(byCity, gross),
    byPackage: finalizeBreakdown(byPackage, gross),
    byService: finalizeBreakdown(byService, gross),
    byStatus: finalizeBreakdown(byStatus, gross),
    byPaymentStatus: finalizeBreakdown(byPaymentStatus, gross),
  };
}

/* ------------------------------------------------------------------ */
/* CSV export (formula-injection safe)                                 */
/* ------------------------------------------------------------------ */

/**
 * Escapes one CSV cell. Text that a spreadsheet could interpret as a formula
 * (leading `=`, `+`, `-`, `@`, possibly after whitespace/tabs) is neutralized
 * with a leading apostrophe, per OWASP CSV-injection guidance. Plain signed
 * numbers such as `-5` are left alone, as are actual number values.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();

  let text = typeof value === 'string' ? value : JSON.stringify(value) ?? String(value);
  const needsQuoting = /[",\r\n]/.test(text) || text !== text.trim();
  const trimmedStart = text.replace(/^[\s\t\r\n]+/, '');
  const firstChar = trimmedStart.charAt(0);
  const isPlainNumber = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(trimmedStart.trim());
  if (['=', '+', '-', '@'].includes(firstChar) && !isPlainNumber) {
    text = `'${text}`;
  }
  if (needsQuoting) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Serializes rows to CSV. Without `columns`, keys are unioned in first-seen order. */
export function rowsToCsv<T>(rows: readonly T[], columns?: readonly CsvColumn<T>[], options: CsvOptions = {}): string {
  const resolved: { label: string; value: (row: T) => unknown }[] = columns
    ? columns.map((column) =>
        typeof column === 'string'
          ? { label: column, value: (row: T) => (row as Record<string, unknown>)[column] }
          : {
              label: column.label,
              value:
                column.value ??
                ((row: T) => (column.key ? (row as Record<string, unknown>)[column.key] : undefined)),
            },
      )
    : (() => {
        const keys: string[] = [];
        for (const row of rows) {
          if (row && typeof row === 'object') {
            for (const key of Object.keys(row)) if (!keys.includes(key)) keys.push(key);
          }
        }
        return keys.map((key) => ({
          label: key,
          value: (row: T) => (row as Record<string, unknown>)[key],
        }));
      })();

  const lineEnding = options.lineEnding ?? '\r\n';
  const lines = [
    resolved.map((column) => escapeCsvCell(column.label)).join(','),
    ...rows.map((row) => resolved.map((column) => escapeCsvCell(column.value(row))).join(',')),
  ];
  return `${options.includeBom ? '\uFEFF' : ''}${lines.join(lineEnding)}${lineEnding}`;
}

/** CSV export of orders with Arabic headers; BOM included unless disabled. */
export function ordersToCsv<T extends AdminOrderLike>(
  orders: readonly T[],
  columns?: readonly CsvColumn<T>[],
  options: CsvOptions = {},
): string {
  const defaultColumns: CsvColumn<T>[] = [
    { label: 'رقم الطلب', value: (order) => orderReference(order) ?? '' },
    { label: 'العميل', value: (order) => order.customerName ?? order.customer_name ?? '' },
    { label: 'الجوال', value: (order) => order.customerPhone ?? order.customer_phone ?? '' },
    { label: 'البريد', value: (order) => order.customerEmail ?? order.customer_email ?? '' },
    {
      label: 'المدينة',
      value: (order) => CITY_LABELS[normalizeAdminSearchText(order.city ?? '')] ?? order.city ?? '',
    },
    { label: 'تاريخ المناسبة', value: (order) => orderEventDateKey(order, DEFAULT_TIME_ZONE) ?? '' },
    { label: 'وقت البداية', value: (order) => firstString(order.startTime, order.start_time) ?? '' },
    { label: 'وقت النهاية', value: (order) => firstString(order.endTime, order.end_time) ?? '' },
    { label: 'الحالة', value: (order) => order.status ?? '' },
    { label: 'حالة الدفع', value: (order) => order.paymentStatus ?? order.payment_status ?? '' },
    {
      label: 'البنود',
      value: (order) =>
        orderItems(order)
          .map((item) => {
            const quantity = firstNumber(item.quantity) ?? 1;
            return quantity > 1 ? `${itemName(item)} ×${quantity}` : itemName(item);
          })
          .join('؛ '),
    },
    { label: 'الإجمالي', value: (order) => roundMoney(orderMoney(order).gross) },
    { label: 'المدفوع', value: (order) => roundMoney(orderMoney(order).paid) },
    { label: 'المتبقي', value: (order) => roundMoney(orderMoney(order).remaining) },
    { label: 'الطاقم المسند', value: (order) => orderStaffIds(order).join('؛ ') },
    { label: 'القاعة', value: (order) => order.hallName ?? order.hall_name ?? '' },
    { label: 'ملاحظات', value: (order) => order.notes ?? '' },
  ];
  return rowsToCsv(orders, columns ?? defaultColumns, { includeBom: true, ...options });
}

/* ------------------------------------------------------------------ */
/* Staff assignment conflicts                                          */
/* ------------------------------------------------------------------ */

function expandAssignments(
  inputs: readonly StaffAssignmentLike[],
  options: StaffConflictOptions,
): NormalizedStaffAssignment[] {
  const timeZone = options.timeZone ?? DEFAULT_TIME_ZONE;
  const defaultDuration = options.defaultDurationMinutes ?? 60;
  const excluded = new Set(
    (options.excludeStatuses ?? []).map((status) => normalizeAdminSearchText(status)),
  );
  const seen = new Set<string>();
  const assignments: NormalizedStaffAssignment[] = [];

  inputs.forEach((input, index) => {
    const status = normalizeAdminSearchText(input.status ?? '');
    if (excluded.has(status)) return;
    if (!options.includeCancelled && CANCELLED_STATUSES.has(status)) return;

    const staffIds = new Set(orderStaffIds(input));
    const singleStaff = firstString(input.staffId, input.staff_id);
    if (singleStaff) staffIds.add(singleStaff);
    if (staffIds.size === 0) return;

    const startValue = input.startTime ?? input.start_time ?? input.start;
    const date =
      orderEventDateKey(input, timeZone) ??
      adminDateKey(startValue instanceof Date || typeof startValue === 'string' ? startValue : null, timeZone);
    const start = parseTimeToMinutes(startValue, timeZone);
    if (!date || start === null) return;

    const endInput: AdminOrderLike = {
      ...input,
      endTime: input.endTime ?? input.end_time ?? input.end,
    };
    const end = orderEndMinutes(endInput, timeZone, defaultDuration);
    if (end === null || end <= start) return;

    const assignmentOrderId =
      firstString(input.orderId, input.order_id, input.bookingId, input.booking_id, input.id) ??
      orderReference(input) ??
      `row-${index}`;

    for (const staffId of staffIds) {
      const dedupeKey = `${staffId}|${assignmentOrderId}|${date}|${start}|${end}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      assignments.push({
        staffId,
        orderId: assignmentOrderId,
        referenceNumber: orderReference(input),
        date,
        startTime: formatMinutes(start),
        endTime: formatMinutes(end),
        startMinutes: start,
        endMinutes: end,
        crossesMidnight: end >= 24 * 60,
      });
    }
  });

  return assignments.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.staffId.localeCompare(b.staffId) ||
      a.startMinutes - b.startMinutes ||
      a.orderId.localeCompare(b.orderId),
  );
}

function conflictBetween(
  first: NormalizedStaffAssignment,
  second: NormalizedStaffAssignment,
  bufferMinutes: number,
): StaffAssignmentConflict | null {
  if (first.staffId !== second.staffId || first.orderId === second.orderId) return null;
  // Compare on an absolute minute axis so post-midnight ends clash correctly
  // with early-morning assignments on the following date.
  const dayOffset = (date: string) => {
    const [year, month, day] = date.split('-').map(Number);
    return Date.UTC(year, month - 1, day) / 60000;
  };
  const firstStart = dayOffset(first.date) + first.startMinutes;
  const firstEnd = dayOffset(first.date) + first.endMinutes;
  const secondStart = dayOffset(second.date) + second.startMinutes;
  const secondEnd = dayOffset(second.date) + second.endMinutes;

  const overlap = Math.min(firstEnd, secondEnd) - Math.max(firstStart, secondStart);
  const gap = overlap > 0 ? 0 : Math.max(firstStart, secondStart) - Math.min(firstEnd, secondEnd);
  if (overlap <= 0 && gap >= bufferMinutes) return null;
  if (overlap <= 0 && bufferMinutes <= 0) return null;

  const [earlier, later] = firstStart <= secondStart ? [first, second] : [second, first];
  return {
    staffId: first.staffId,
    date: earlier.date,
    first: earlier,
    second: later,
    overlapMinutes: Math.max(overlap, 0),
    gapMinutes: overlap > 0 ? 0 : gap,
  };
}

/**
 * Finds overlapping (or too-close, with `bufferMinutes`) assignments for the
 * same staff member. Accepts orders carrying `assignedStaffIds` as well as
 * flat assignment rows carrying `staffId`. Cancelled orders are ignored
 * unless `includeCancelled` is set; back-to-back assignments do not clash.
 */
export function detectStaffAssignmentConflicts(
  inputs: readonly StaffAssignmentLike[],
  options: StaffConflictOptions = {},
): StaffAssignmentConflict[] {
  const bufferMinutes = Math.max(options.bufferMinutes ?? 0, 0);
  const assignments = expandAssignments(inputs, options);
  const conflicts: StaffAssignmentConflict[] = [];
  for (let i = 0; i < assignments.length; i += 1) {
    for (let j = i + 1; j < assignments.length; j += 1) {
      const conflict = conflictBetween(assignments[i], assignments[j], bufferMinutes);
      if (conflict) conflicts.push(conflict);
    }
  }
  return conflicts.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.staffId.localeCompare(b.staffId) ||
      a.first.startMinutes - b.first.startMinutes ||
      a.second.startMinutes - b.second.startMinutes,
  );
}

/** Conflicts a candidate assignment/order would create against existing ones. */
export function checkStaffAssignmentConflicts(
  candidate: StaffAssignmentLike,
  existing: readonly StaffAssignmentLike[],
  options: StaffConflictOptions = {},
): StaffAssignmentConflict[] {
  const bufferMinutes = Math.max(options.bufferMinutes ?? 0, 0);
  const candidateAssignments = expandAssignments([candidate], options);
  const existingAssignments = expandAssignments(existing, options);
  const conflicts: StaffAssignmentConflict[] = [];
  for (const candidateAssignment of candidateAssignments) {
    for (const existingAssignment of existingAssignments) {
      const conflict = conflictBetween(candidateAssignment, existingAssignment, bufferMinutes);
      if (conflict) conflicts.push(conflict);
    }
  }
  return conflicts;
}

/**
 * Pure quote-pricing calculation.
 *
 * There are intentionally no production prices, percentages, fees, or expiry
 * periods baked into this module: every adjustment is disabled / zero unless
 * the caller explicitly supplies and enables it in `config`.
 *
 * Calculation order (percentage adjustments do not compound each other):
 *   1. services subtotal
 *   2. minus the custom-package discount on the eligible services
 *   3. plus guest / duration / city adjustments — percentage adjustments are
 *      calculated on the discounted subtotal from step 2
 *   4. plus the fixed travel amount
 *   5. plus tax on the resulting taxable amount
 *   6. deposit is taken from the total (capped at the total); the rest is
 *      the remaining amount
 *
 * Guest adjustments are pro-rated per 100 guests above the threshold
 * (150 excess guests = 1.5 units), and duration adjustments are pro-rated
 * per extra hour. All money is rounded to two decimal places (cents).
 * The function never reads the clock: `expiresAt` is derived only from an
 * explicitly supplied `issuedAt` plus `config.validityDays`.
 */

export type QuoteAdjustmentType = 'percentage' | 'fixed';

export interface QuoteServiceInput {
  serviceId: string;
  name?: string;
  /** Defaults to 1. Must be a positive integer. */
  quantity?: number;
  unitPrice: number;
}

export interface QuoteGuestAdjustmentConfig {
  enabled?: boolean;
  /** Guests included before the adjustment starts. Defaults to 0. */
  thresholdGuests?: number;
  type?: QuoteAdjustmentType;
  /** Percent of the discounted subtotal, or a fixed amount, per 100 excess guests. */
  valuePer100Guests?: number;
}

export interface QuoteDurationAdjustmentConfig {
  enabled?: boolean;
  /** Hours included before the adjustment starts. Defaults to 0. */
  baseHours?: number;
  type?: QuoteAdjustmentType;
  /** Percent of the discounted subtotal, or a fixed amount, per extra hour. */
  valuePerHour?: number;
}

export interface QuoteCityAdjustmentConfig {
  enabled?: boolean;
  type?: QuoteAdjustmentType;
  /** Percent of the discounted subtotal, or a fixed amount, for this city. */
  value?: number;
}

export interface QuoteCustomPackageDiscountConfig {
  enabled?: boolean;
  percent?: number;
  /**
   * Services the discount applies to. Omit to apply it to every service in
   * the quote; pass an empty array to apply it to none. Unknown ids are
   * ignored.
   */
  serviceIds?: readonly string[];
}

export interface QuoteDepositConfig {
  enabled?: boolean;
  type?: QuoteAdjustmentType;
  /** Percent of the total, or a fixed amount (capped at the total). */
  value?: number;
}

export interface QuotePricingConfig {
  guestAdjustment?: QuoteGuestAdjustmentConfig;
  durationAdjustment?: QuoteDurationAdjustmentConfig;
  /** Per-city adjustments, keyed by city name (matched trimmed, case-insensitively). */
  cityAdjustments?: Readonly<Record<string, QuoteCityAdjustmentConfig>>;
  taxPercent?: number;
  travelAmount?: number;
  customPackageDiscount?: QuoteCustomPackageDiscountConfig;
  deposit?: QuoteDepositConfig;
  /** Days the quote stays valid. 0 (the default) means no expiry is set. */
  validityDays?: number;
}

export interface QuotePricingInput {
  services: readonly QuoteServiceInput[];
  guestCount?: number;
  durationHours?: number;
  city?: string | null;
  issuedAt?: Date | string | number | null;
  config?: QuotePricingConfig;
}

export interface QuoteServiceLine {
  serviceId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  discountEligible: boolean;
}

export interface QuotePricing {
  lines: QuoteServiceLine[];
  subtotal: number;
  customPackageDiscount: {
    enabled: boolean;
    percent: number;
    eligibleSubtotal: number;
    amount: number;
  };
  discountedSubtotal: number;
  guestAdjustment: {
    enabled: boolean;
    guestCount: number;
    thresholdGuests: number;
    excessGuests: number;
    /** Excess guests / 100, pro-rated. */
    units: number;
    type: QuoteAdjustmentType;
    valuePer100Guests: number;
    amount: number;
  };
  durationAdjustment: {
    enabled: boolean;
    durationHours: number;
    baseHours: number;
    extraHours: number;
    type: QuoteAdjustmentType;
    valuePerHour: number;
    amount: number;
  };
  cityAdjustment: {
    enabled: boolean;
    city: string | null;
    matched: boolean;
    type: QuoteAdjustmentType;
    value: number;
    amount: number;
  };
  /** Guest + duration + city adjustments. */
  adjustmentsTotal: number;
  travelAmount: number;
  taxableAmount: number;
  taxPercent: number;
  taxAmount: number;
  total: number;
  deposit: {
    enabled: boolean;
    type: QuoteAdjustmentType;
    value: number;
    amount: number;
  };
  remainingAmount: number;
  validityDays: number;
  issuedAt: string | null;
  expiresAt: string | null;
}

/** Every adjustment disabled and every value zero — no production defaults. */
export const DEFAULT_QUOTE_PRICING_CONFIG: Readonly<QuotePricingConfig> =
  Object.freeze({
    guestAdjustment: Object.freeze({
      enabled: false,
      thresholdGuests: 0,
      type: 'percentage' as const,
      valuePer100Guests: 0,
    }),
    durationAdjustment: Object.freeze({
      enabled: false,
      baseHours: 0,
      type: 'percentage' as const,
      valuePerHour: 0,
    }),
    cityAdjustments: Object.freeze({}),
    taxPercent: 0,
    travelAmount: 0,
    customPackageDiscount: Object.freeze({
      enabled: false,
      percent: 0,
      serviceIds: undefined,
    }),
    deposit: Object.freeze({
      enabled: false,
      type: 'percentage' as const,
      value: 0,
    }),
    validityDays: 0,
  });

const MAX_SERVICES = 500;
const MAX_QUANTITY = 10_000;
const MAX_UNIT_PRICE = 10_000_000;
const MAX_FIXED_ADJUSTMENT = 10_000_000;
const MAX_TRAVEL_AMOUNT = 10_000_000;
const MAX_DEPOSIT_AMOUNT = 100_000_000;
const MAX_TOTAL = 100_000_000;
const MAX_GUESTS = 1_000_000;
const MAX_DURATION_HOURS = 720;
const MAX_VALIDITY_DAYS = 3650;
const MAX_CITY_ADJUSTMENTS = 500;
const MAX_ID_LENGTH = 128;
const MAX_CITY_LENGTH = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

function fail(field: string, message: string): never {
  throw new RangeError(`${field} ${message}`);
}

function optionalNumber(
  value: number | null | undefined,
  field: string,
  min: number,
  max: number
): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(field, 'must be a finite number');
  }
  if (value < min || value > max) {
    fail(field, `must be between ${min} and ${max}`);
  }
  return value;
}

function optionalInteger(
  value: number | null | undefined,
  field: string,
  min: number,
  max: number
): number {
  const parsed = optionalNumber(value, field, min, max);
  if (!Number.isInteger(parsed)) fail(field, 'must be an integer');
  return parsed;
}

function optionalBoolean(
  value: boolean | null | undefined,
  field: string
): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value !== 'boolean') fail(field, 'must be a boolean');
  return value;
}

function adjustmentType(
  value: QuoteAdjustmentType | null | undefined,
  field: string
): QuoteAdjustmentType {
  if (value === undefined || value === null) return 'percentage';
  if (value !== 'percentage' && value !== 'fixed') {
    fail(field, "must be 'percentage' or 'fixed'");
  }
  return value;
}

/** Percents are capped at 100 and normalized to at most 4 decimal places. */
function percentValue(
  value: number | null | undefined,
  field: string
): number {
  return roundTo(optionalNumber(value, field, 0, 100), 4);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

function toCents(amount: number): number {
  return Math.round(amount * 100 + 1e-7);
}

function fromCents(cents: number): number {
  return cents === 0 ? 0 : cents / 100;
}

function adjustmentAmountCents(
  type: QuoteAdjustmentType,
  value: number,
  units: number,
  discountedSubtotalCents: number
): number {
  if (units <= 0 || value <= 0) return 0;
  return type === 'percentage'
    ? Math.round((discountedSubtotalCents * value * units) / 100)
    : Math.round(toCents(value) * units);
}

function normalizeCityKey(city: string): string {
  return city.trim().toLowerCase();
}

export function calculateQuotePricing(input: QuotePricingInput): QuotePricing {
  if (!input || typeof input !== 'object') fail('input', 'must be an object');
  const config = input.config ?? {};
  if (typeof config !== 'object') fail('config', 'must be an object');

  if (!Array.isArray(input.services) || input.services.length === 0) {
    fail('services', 'must contain at least one service');
  }
  if (input.services.length > MAX_SERVICES) {
    fail('services', `must contain at most ${MAX_SERVICES} services`);
  }

  const discountConfig = config.customPackageDiscount ?? {};
  const discountEnabled = optionalBoolean(
    discountConfig.enabled,
    'customPackageDiscount.enabled'
  );
  const discountPercent = percentValue(
    discountConfig.percent,
    'customPackageDiscount.percent'
  );
  let discountServiceIds: Set<string> | null = null;
  if (discountConfig.serviceIds !== undefined) {
    if (!Array.isArray(discountConfig.serviceIds)) {
      fail('customPackageDiscount.serviceIds', 'must be an array of service ids');
    }
    discountServiceIds = new Set(
      discountConfig.serviceIds.map((id) => {
        if (typeof id !== 'string' || id.trim().length === 0) {
          fail('customPackageDiscount.serviceIds', 'must contain non-empty service ids');
        }
        return id.trim();
      })
    );
  }

  const seenServiceIds = new Set<string>();
  const lines: QuoteServiceLine[] = [];
  let subtotalCents = 0;
  let eligibleSubtotalCents = 0;

  for (const service of input.services) {
    if (!service || typeof service !== 'object') {
      fail('services', 'must contain service objects');
    }
    const serviceId =
      typeof service.serviceId === 'string' ? service.serviceId.trim() : '';
    if (!serviceId || serviceId.length > MAX_ID_LENGTH) {
      fail('serviceId', `must be a non-empty string of at most ${MAX_ID_LENGTH} characters`);
    }
    if (seenServiceIds.has(serviceId)) {
      fail('serviceId', `is duplicated: ${serviceId}`);
    }
    seenServiceIds.add(serviceId);

    const name =
      typeof service.name === 'string' && service.name.trim()
        ? service.name.trim()
        : serviceId;
    const quantity =
      service.quantity === undefined || service.quantity === null
        ? 1
        : optionalInteger(service.quantity, 'quantity', 1, MAX_QUANTITY);
    if (service.unitPrice === undefined || service.unitPrice === null) {
      fail('unitPrice', 'is required');
    }
    const unitPriceCents = toCents(
      optionalNumber(service.unitPrice, 'unitPrice', 0, MAX_UNIT_PRICE)
    );
    const lineTotalCents = unitPriceCents * quantity;
    const discountEligible =
      discountServiceIds === null || discountServiceIds.has(serviceId);

    subtotalCents += lineTotalCents;
    if (discountEligible) eligibleSubtotalCents += lineTotalCents;
    lines.push({
      serviceId,
      name,
      quantity,
      unitPrice: fromCents(unitPriceCents),
      lineTotal: fromCents(lineTotalCents),
      discountEligible,
    });
  }

  if (subtotalCents > toCents(MAX_TOTAL)) {
    fail('subtotal', `must not exceed ${MAX_TOTAL}`);
  }

  const discountCents = discountEnabled
    ? Math.round((eligibleSubtotalCents * discountPercent) / 100)
    : 0;
  const discountedSubtotalCents = subtotalCents - discountCents;

  // Guest adjustment: pro-rated per 100 guests above the threshold.
  const guestConfig = config.guestAdjustment ?? {};
  const guestEnabled = optionalBoolean(guestConfig.enabled, 'guestAdjustment.enabled');
  const guestType = adjustmentType(guestConfig.type, 'guestAdjustment.type');
  const thresholdGuests = optionalInteger(
    guestConfig.thresholdGuests,
    'guestAdjustment.thresholdGuests',
    0,
    MAX_GUESTS
  );
  const guestValue =
    guestType === 'percentage'
      ? percentValue(guestConfig.valuePer100Guests, 'guestAdjustment.valuePer100Guests')
      : roundTo(
          optionalNumber(
            guestConfig.valuePer100Guests,
            'guestAdjustment.valuePer100Guests',
            0,
            MAX_FIXED_ADJUSTMENT
          ),
          2
        );
  const guestCount = optionalInteger(input.guestCount, 'guestCount', 0, MAX_GUESTS);
  const excessGuests = Math.max(0, guestCount - thresholdGuests);
  const guestUnits = roundTo(excessGuests / 100, 4);
  const guestAmountCents = guestEnabled
    ? adjustmentAmountCents(guestType, guestValue, guestUnits, discountedSubtotalCents)
    : 0;

  // Duration adjustment: pro-rated per hour above the base hours.
  const durationConfig = config.durationAdjustment ?? {};
  const durationEnabled = optionalBoolean(
    durationConfig.enabled,
    'durationAdjustment.enabled'
  );
  const durationType = adjustmentType(durationConfig.type, 'durationAdjustment.type');
  const baseHours = roundTo(
    optionalNumber(durationConfig.baseHours, 'durationAdjustment.baseHours', 0, MAX_DURATION_HOURS),
    4
  );
  const durationValue =
    durationType === 'percentage'
      ? percentValue(durationConfig.valuePerHour, 'durationAdjustment.valuePerHour')
      : roundTo(
          optionalNumber(
            durationConfig.valuePerHour,
            'durationAdjustment.valuePerHour',
            0,
            MAX_FIXED_ADJUSTMENT
          ),
          2
        );
  const durationHours = roundTo(
    optionalNumber(input.durationHours, 'durationHours', 0, MAX_DURATION_HOURS),
    4
  );
  const extraHours = roundTo(Math.max(0, durationHours - baseHours), 4);
  const durationAmountCents = durationEnabled
    ? adjustmentAmountCents(durationType, durationValue, extraHours, discountedSubtotalCents)
    : 0;

  // City adjustment: one configured rule per city.
  const cityAdjustments = config.cityAdjustments ?? {};
  if (typeof cityAdjustments !== 'object' || Array.isArray(cityAdjustments)) {
    fail('cityAdjustments', 'must be an object keyed by city name');
  }
  const cityEntries = Object.entries(cityAdjustments);
  if (cityEntries.length > MAX_CITY_ADJUSTMENTS) {
    fail('cityAdjustments', `must contain at most ${MAX_CITY_ADJUSTMENTS} cities`);
  }
  const cityRules = new Map<string, QuoteCityAdjustmentConfig>();
  for (const [rawCity, rule] of cityEntries) {
    const key = normalizeCityKey(rawCity);
    if (!key || rawCity.trim().length > MAX_CITY_LENGTH) {
      fail('cityAdjustments', `city names must be 1-${MAX_CITY_LENGTH} characters`);
    }
    if (cityRules.has(key)) {
      fail('cityAdjustments', `contains a duplicate city: ${rawCity.trim()}`);
    }
    if (!rule || typeof rule !== 'object') {
      fail('cityAdjustments', 'each city rule must be an object');
    }
    // Validate every configured rule, even for cities other than this quote's.
    optionalBoolean(rule.enabled, 'cityAdjustments.enabled');
    const ruleType = adjustmentType(rule.type, 'cityAdjustments.type');
    if (ruleType === 'percentage') {
      percentValue(rule.value, 'cityAdjustments.value');
    } else {
      optionalNumber(rule.value, 'cityAdjustments.value', 0, MAX_FIXED_ADJUSTMENT);
    }
    cityRules.set(key, rule);
  }

  let city: string | null = null;
  if (input.city !== undefined && input.city !== null) {
    if (typeof input.city !== 'string' || input.city.trim().length > MAX_CITY_LENGTH) {
      fail('city', `must be a string of at most ${MAX_CITY_LENGTH} characters`);
    }
    city = input.city.trim() || null;
  }
  const matchedCityRule = city ? cityRules.get(normalizeCityKey(city)) : undefined;
  const cityEnabled = matchedCityRule
    ? optionalBoolean(matchedCityRule.enabled, 'cityAdjustments.enabled')
    : false;
  const cityType = matchedCityRule
    ? adjustmentType(matchedCityRule.type, 'cityAdjustments.type')
    : 'percentage';
  const cityValue = matchedCityRule
    ? cityType === 'percentage'
      ? percentValue(matchedCityRule.value, 'cityAdjustments.value')
      : roundTo(
          optionalNumber(matchedCityRule.value, 'cityAdjustments.value', 0, MAX_FIXED_ADJUSTMENT),
          2
        )
    : 0;
  const cityAmountCents = cityEnabled
    ? adjustmentAmountCents(cityType, cityValue, 1, discountedSubtotalCents)
    : 0;

  const adjustmentsCents = guestAmountCents + durationAmountCents + cityAmountCents;
  const travelCents = toCents(
    optionalNumber(config.travelAmount, 'travelAmount', 0, MAX_TRAVEL_AMOUNT)
  );
  const taxableCents = discountedSubtotalCents + adjustmentsCents + travelCents;
  const taxPercent = percentValue(config.taxPercent, 'taxPercent');
  const taxCents = Math.round((taxableCents * taxPercent) / 100);
  const totalCents = taxableCents + taxCents;
  if (!Number.isFinite(totalCents) || totalCents > toCents(MAX_TOTAL)) {
    fail('total', `must not exceed ${MAX_TOTAL}`);
  }

  const depositConfig = config.deposit ?? {};
  const depositEnabled = optionalBoolean(depositConfig.enabled, 'deposit.enabled');
  const depositType = adjustmentType(depositConfig.type, 'deposit.type');
  const depositValue =
    depositType === 'percentage'
      ? percentValue(depositConfig.value, 'deposit.value')
      : roundTo(
          optionalNumber(depositConfig.value, 'deposit.value', 0, MAX_DEPOSIT_AMOUNT),
          2
        );
  const depositCents = depositEnabled
    ? Math.min(
        totalCents,
        depositType === 'percentage'
          ? Math.round((totalCents * depositValue) / 100)
          : toCents(depositValue)
      )
    : 0;

  const validityDays = optionalInteger(
    config.validityDays,
    'validityDays',
    0,
    MAX_VALIDITY_DAYS
  );
  let issuedAt: Date | null = null;
  if (input.issuedAt !== undefined && input.issuedAt !== null) {
    issuedAt = input.issuedAt instanceof Date ? input.issuedAt : new Date(input.issuedAt);
    if (Number.isNaN(issuedAt.getTime())) fail('issuedAt', 'must be a valid date');
  }
  const expiresAt =
    issuedAt && validityDays > 0
      ? new Date(issuedAt.getTime() + validityDays * DAY_MS)
      : null;

  return {
    lines,
    subtotal: fromCents(subtotalCents),
    customPackageDiscount: {
      enabled: discountEnabled,
      percent: discountPercent,
      eligibleSubtotal: fromCents(eligibleSubtotalCents),
      amount: fromCents(discountCents),
    },
    discountedSubtotal: fromCents(discountedSubtotalCents),
    guestAdjustment: {
      enabled: guestEnabled,
      guestCount,
      thresholdGuests,
      excessGuests,
      units: guestUnits,
      type: guestType,
      valuePer100Guests: guestValue,
      amount: fromCents(guestAmountCents),
    },
    durationAdjustment: {
      enabled: durationEnabled,
      durationHours,
      baseHours,
      extraHours,
      type: durationType,
      valuePerHour: durationValue,
      amount: fromCents(durationAmountCents),
    },
    cityAdjustment: {
      enabled: cityEnabled,
      city,
      matched: matchedCityRule !== undefined,
      type: cityType,
      value: cityValue,
      amount: fromCents(cityAmountCents),
    },
    adjustmentsTotal: fromCents(adjustmentsCents),
    travelAmount: fromCents(travelCents),
    taxableAmount: fromCents(taxableCents),
    taxPercent,
    taxAmount: fromCents(taxCents),
    total: fromCents(totalCents),
    deposit: {
      enabled: depositEnabled,
      type: depositType,
      value: depositValue,
      amount: fromCents(depositCents),
    },
    remainingAmount: fromCents(totalCents - depositCents),
    validityDays,
    issuedAt: issuedAt ? issuedAt.toISOString() : null,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
  };
}

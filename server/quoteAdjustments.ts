export interface QuoteAdjustmentResult {
  customDiscount: number;
  seasonalDiscount: number;
  guestAdjustment: number;
  durationAdjustment: number;
  cityAdjustment: number;
  transport: number;
  tax: number;
  total: number;
  validUntil: string | null;
}

const num = (v: unknown) => Math.max(0, Number(v || 0) || 0);
const round2 = (v: number) => Math.round(v * 100) / 100;

export function applyQuoteAdjustments(params: {
  subtotal: number;
  servicesSubtotal: number;
  hasPackage: boolean;
  serviceLineCount: number;
  city: string;
  guestCount: number;
  durationHours: number;
  settings: Record<string, unknown> | null | undefined;
}): QuoteAdjustmentResult {
  const s = params.settings || {};
  const adj =
    s.pricing_adjustments && typeof s.pricing_adjustments === 'object'
      ? (s.pricing_adjustments as Record<string, unknown>)
      : {};
  const subtotal = Math.max(0, params.subtotal || 0);
  const customDiscount =
    !params.hasPackage && params.serviceLineCount > 1
      ? round2(params.servicesSubtotal * Math.min(90, num(s.custom_bundle_discount_percent)) / 100)
      : 0;
  const guestExtra = Math.max(0, params.guestCount - num(adj.guestThreshold));
  const guestAdjustment = round2(subtotal * num(adj.guestPercentPer100) / 100 * (guestExtra / 100));
  const durationExtra = Math.max(0, params.durationHours - num(adj.baseDurationHours));
  const durationAdjustment = round2(subtotal * num(adj.durationPercentPerHour) / 100 * durationExtra);
  const cityAdjustment = round2(
    subtotal * num(params.city === 'makkah' ? adj.cityPercentMakkah : adj.cityPercentJeddah) / 100
  );
  const transport = round2(num(params.city === 'makkah' ? s.transport_fee_makkah : s.transport_fee_jeddah));
  const offer = s.seasonal_offer && typeof s.seasonal_offer === 'object'
    ? (s.seasonal_offer as Record<string, unknown>) : {};
  const now = Date.now();
  const offerActive = Boolean(offer.enabled) &&
    (!offer.startsAt || new Date(String(offer.startsAt)).getTime() <= now) &&
    (!offer.endsAt || new Date(String(offer.endsAt)).getTime() >= now);
  const seasonalDiscount = offerActive
    ? round2(subtotal * Math.min(90, num(offer.discountPercent)) / 100) : 0;
  const taxable = Math.max(0, subtotal - customDiscount - seasonalDiscount + guestAdjustment + durationAdjustment + cityAdjustment + transport);
  const tax = round2(taxable * Math.min(100, num(s.tax_percent)) / 100);
  const days = Math.min(365, Math.floor(num(s.quote_validity_days)));
  return {
    customDiscount, seasonalDiscount, guestAdjustment, durationAdjustment, cityAdjustment, transport, tax,
    total: round2(taxable + tax),
    validUntil: days > 0 ? new Date(Date.now() + days * 86400000).toISOString() : null,
  };
}

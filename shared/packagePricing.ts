export interface BundleServiceInput {
  serviceId: string;
  name: string;
  quantity: number;
  standaloneUnitPrice: number | null;
  bundleUnitPriceOverride?: number | null;
  note?: string;
}

export interface BundleServiceLine extends BundleServiceInput {
  bundleUnitPrice: number | null;
  standaloneLineTotal: number | null;
  bundleLineTotal: number | null;
  savings: number | null;
  isDiscounted: boolean;
}

export interface BundlePricing {
  lines: BundleServiceLine[];
  standaloneTotal: number | null;
  bundleTotal: number | null;
  savings: number | null;
  savingsPercent: number | null;
  isPriced: boolean;
  isDiscounted: boolean;
}

export function roundMoney(value: number): number {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function normalizeBundleDiscountPercent(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.min(90, Math.max(0, roundMoney(parsed)));
}

export function calculateBundlePricing(
  inputs: BundleServiceInput[],
  discountPercentInput: unknown
): BundlePricing {
  const discountPercent = normalizeBundleDiscountPercent(discountPercentInput);
  const lines = inputs.map((input) => {
    const quantity =
      Number.isFinite(input.quantity) && input.quantity > 0
        ? Math.floor(input.quantity)
        : 1;
    const standaloneUnitPrice =
      input.standaloneUnitPrice !== null &&
      Number.isFinite(input.standaloneUnitPrice) &&
      input.standaloneUnitPrice > 0
        ? roundMoney(input.standaloneUnitPrice)
        : null;
    const override =
      input.bundleUnitPriceOverride !== null &&
      input.bundleUnitPriceOverride !== undefined &&
      Number.isFinite(input.bundleUnitPriceOverride) &&
      input.bundleUnitPriceOverride >= 0
        ? roundMoney(input.bundleUnitPriceOverride)
        : null;
    const bundleUnitPrice =
      override !== null
        ? override
        : standaloneUnitPrice !== null
          ? roundMoney(standaloneUnitPrice * (1 - discountPercent / 100))
          : null;
    const standaloneLineTotal =
      standaloneUnitPrice !== null ? roundMoney(standaloneUnitPrice * quantity) : null;
    const bundleLineTotal =
      bundleUnitPrice !== null ? roundMoney(bundleUnitPrice * quantity) : null;
    const savings =
      standaloneLineTotal !== null && bundleLineTotal !== null
        ? roundMoney(standaloneLineTotal - bundleLineTotal)
        : null;
    return {
      ...input,
      quantity,
      standaloneUnitPrice,
      bundleUnitPriceOverride: override,
      bundleUnitPrice,
      standaloneLineTotal,
      bundleLineTotal,
      savings,
      isDiscounted:
        standaloneUnitPrice !== null &&
        bundleUnitPrice !== null &&
        bundleUnitPrice < standaloneUnitPrice,
    };
  });

  const isPriced =
    lines.length > 0 &&
    lines.every(
      (line) => line.standaloneLineTotal !== null && line.bundleLineTotal !== null
    );
  const standaloneTotal = isPriced
    ? roundMoney(lines.reduce((sum, line) => sum + (line.standaloneLineTotal || 0), 0))
    : null;
  const bundleTotal = isPriced
    ? roundMoney(lines.reduce((sum, line) => sum + (line.bundleLineTotal || 0), 0))
    : null;
  const savings =
    standaloneTotal !== null && bundleTotal !== null
      ? roundMoney(standaloneTotal - bundleTotal)
      : null;

  return {
    lines,
    standaloneTotal,
    bundleTotal,
    savings,
    savingsPercent:
      savings !== null && standaloneTotal !== null && standaloneTotal > 0
        ? roundMoney((savings / standaloneTotal) * 100)
        : null,
    isPriced,
    isDiscounted:
      isPriced && lines.every((line) => line.isDiscounted) && (savings || 0) > 0,
  };
}

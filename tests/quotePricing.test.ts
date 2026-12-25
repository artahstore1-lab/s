import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateQuotePricing,
  DEFAULT_QUOTE_PRICING_CONFIG,
  type QuotePricingInput,
} from '../shared/quotePricing';

const services = [
  { serviceId: 'a', name: 'A', quantity: 2, unitPrice: 1000 },
  { serviceId: 'b', name: 'B', quantity: 1, unitPrice: 500 },
];

test('defaults are all zero/disabled: no production prices, fees, tax, deposit or expiry', () => {
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.guestAdjustment?.enabled, false);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.guestAdjustment?.valuePer100Guests, 0);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.durationAdjustment?.enabled, false);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.durationAdjustment?.valuePerHour, 0);
  assert.deepEqual(DEFAULT_QUOTE_PRICING_CONFIG.cityAdjustments, {});
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.taxPercent, 0);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.travelAmount, 0);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.customPackageDiscount?.enabled, false);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.customPackageDiscount?.percent, 0);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.deposit?.enabled, false);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.deposit?.value, 0);
  assert.equal(DEFAULT_QUOTE_PRICING_CONFIG.validityDays, 0);

  // Even with guests, duration, a city and an issue date, nothing is added.
  const quote = calculateQuotePricing({
    services,
    guestCount: 500,
    durationHours: 10,
    city: 'جدة',
    issuedAt: '2026-12-25T00:00:00.000Z',
  });
  assert.equal(quote.subtotal, 2500);
  assert.equal(quote.customPackageDiscount.amount, 0);
  assert.equal(quote.guestAdjustment.amount, 0);
  assert.equal(quote.durationAdjustment.amount, 0);
  assert.equal(quote.cityAdjustment.amount, 0);
  assert.equal(quote.cityAdjustment.matched, false);
  assert.equal(quote.adjustmentsTotal, 0);
  assert.equal(quote.travelAmount, 0);
  assert.equal(quote.taxAmount, 0);
  assert.equal(quote.total, 2500);
  assert.equal(quote.deposit.amount, 0);
  assert.equal(quote.remainingAmount, 2500);
  assert.equal(quote.expiresAt, null);
});

test('full quote: discount, guest/duration/city adjustments, travel, tax, deposit, expiry', () => {
  const quote = calculateQuotePricing({
    services,
    guestCount: 350,
    durationHours: 7,
    city: 'جدة',
    issuedAt: '2026-12-25T00:00:00.000Z',
    config: {
      // 10% on service a only: 200 off, discounted subtotal 2300.
      customPackageDiscount: { enabled: true, percent: 10, serviceIds: ['a'] },
      // 150 excess guests = 1.5 units x 10% of 2300 = 345.
      guestAdjustment: {
        enabled: true,
        thresholdGuests: 200,
        type: 'percentage',
        valuePer100Guests: 10,
      },
      // 3 extra hours x 50 = 150.
      durationAdjustment: { enabled: true, baseHours: 4, type: 'fixed', valuePerHour: 50 },
      // 5% of 2300 = 115.
      cityAdjustments: { جدة: { enabled: true, type: 'percentage', value: 5 } },
      travelAmount: 90,
      taxPercent: 15,
      deposit: { enabled: true, type: 'percentage', value: 20 },
      validityDays: 7,
    },
  });

  assert.equal(quote.subtotal, 2500);
  assert.equal(quote.customPackageDiscount.eligibleSubtotal, 2000);
  assert.equal(quote.customPackageDiscount.amount, 200);
  assert.equal(quote.discountedSubtotal, 2300);
  assert.equal(quote.lines[0].discountEligible, true);
  assert.equal(quote.lines[1].discountEligible, false);
  assert.equal(quote.guestAdjustment.excessGuests, 150);
  assert.equal(quote.guestAdjustment.units, 1.5);
  assert.equal(quote.guestAdjustment.amount, 345);
  assert.equal(quote.durationAdjustment.extraHours, 3);
  assert.equal(quote.durationAdjustment.amount, 150);
  assert.equal(quote.cityAdjustment.matched, true);
  assert.equal(quote.cityAdjustment.amount, 115);
  assert.equal(quote.adjustmentsTotal, 610);
  assert.equal(quote.taxableAmount, 3000);
  assert.equal(quote.taxAmount, 450);
  assert.equal(quote.total, 3450);
  assert.equal(quote.deposit.amount, 690);
  assert.equal(quote.remainingAmount, 2760);
  assert.equal(quote.issuedAt, '2026-12-25T00:00:00.000Z');
  assert.equal(quote.expiresAt, '2027-01-01T00:00:00.000Z');
});

test('fixed guest and city adjustments and percentage duration adjustment', () => {
  const quote = calculateQuotePricing({
    services: [{ serviceId: 'a', unitPrice: 1000 }],
    guestCount: 250,
    durationHours: 6.5,
    city: ' makkah ',
    config: {
      // 150 excess guests = 1.5 units x 200 = 300.
      guestAdjustment: {
        enabled: true,
        thresholdGuests: 100,
        type: 'fixed',
        valuePer100Guests: 200,
      },
      // 2.5 extra hours x 4% of 1000 = 100.
      durationAdjustment: {
        enabled: true,
        baseHours: 4,
        type: 'percentage',
        valuePerHour: 4,
      },
      cityAdjustments: { Makkah: { enabled: true, type: 'fixed', value: 75 } },
    },
  });
  assert.equal(quote.guestAdjustment.amount, 300);
  assert.equal(quote.durationAdjustment.extraHours, 2.5);
  assert.equal(quote.durationAdjustment.amount, 100);
  assert.equal(quote.cityAdjustment.city, 'makkah');
  assert.equal(quote.cityAdjustment.amount, 75);
  assert.equal(quote.total, 1475);
});

test('below thresholds, unmatched city and disabled rules add nothing', () => {
  const quote = calculateQuotePricing({
    services,
    guestCount: 200,
    durationHours: 4,
    city: 'الرياض',
    config: {
      guestAdjustment: {
        enabled: true,
        thresholdGuests: 200,
        type: 'fixed',
        valuePer100Guests: 200,
      },
      durationAdjustment: { enabled: true, baseHours: 4, type: 'fixed', valuePerHour: 50 },
      cityAdjustments: { جدة: { enabled: true, type: 'fixed', value: 100 } },
      // Configured values must not apply while disabled.
      customPackageDiscount: { enabled: false, percent: 50 },
      deposit: { enabled: false, type: 'percentage', value: 50 },
    },
  });
  assert.equal(quote.guestAdjustment.amount, 0);
  assert.equal(quote.durationAdjustment.amount, 0);
  assert.equal(quote.cityAdjustment.matched, false);
  assert.equal(quote.cityAdjustment.amount, 0);
  assert.equal(quote.customPackageDiscount.amount, 0);
  assert.equal(quote.deposit.amount, 0);
  assert.equal(quote.total, 2500);
  assert.equal(quote.remainingAmount, 2500);
});

test('custom package discount: omitted serviceIds = all, empty = none, unknown ignored', () => {
  const all = calculateQuotePricing({
    services,
    config: { customPackageDiscount: { enabled: true, percent: 10 } },
  });
  assert.equal(all.customPackageDiscount.eligibleSubtotal, 2500);
  assert.equal(all.customPackageDiscount.amount, 250);

  const none = calculateQuotePricing({
    services,
    config: { customPackageDiscount: { enabled: true, percent: 10, serviceIds: [] } },
  });
  assert.equal(none.customPackageDiscount.eligibleSubtotal, 0);
  assert.equal(none.customPackageDiscount.amount, 0);

  const partial = calculateQuotePricing({
    services,
    config: {
      customPackageDiscount: { enabled: true, percent: 10, serviceIds: ['b', 'missing'] },
    },
  });
  assert.equal(partial.customPackageDiscount.eligibleSubtotal, 500);
  assert.equal(partial.customPackageDiscount.amount, 50);
});

test('fixed deposit is capped at the total; remaining never goes negative', () => {
  const quote = calculateQuotePricing({
    services: [{ serviceId: 'a', unitPrice: 400 }],
    config: { deposit: { enabled: true, type: 'fixed', value: 1000 } },
  });
  assert.equal(quote.total, 400);
  assert.equal(quote.deposit.amount, 400);
  assert.equal(quote.remainingAmount, 0);
});

test('money is rounded to cents at each step', () => {
  const quote = calculateQuotePricing({
    services: [{ serviceId: 'a', quantity: 3, unitPrice: 33.333 }],
    config: { taxPercent: 10 },
  });
  assert.equal(quote.lines[0].unitPrice, 33.33);
  assert.equal(quote.subtotal, 99.99);
  assert.equal(quote.taxAmount, 10);
  assert.equal(quote.total, 109.99);
});

test('expiry needs both validityDays and issuedAt (the function never reads the clock)', () => {
  const noIssueDate = calculateQuotePricing({
    services,
    config: { validityDays: 14 },
  });
  assert.equal(noIssueDate.validityDays, 14);
  assert.equal(noIssueDate.issuedAt, null);
  assert.equal(noIssueDate.expiresAt, null);

  const noValidity = calculateQuotePricing({
    services,
    issuedAt: new Date('2026-01-30T12:00:00.000Z'),
  });
  assert.equal(noValidity.expiresAt, null);

  const acrossMonth = calculateQuotePricing({
    services,
    issuedAt: '2026-01-30T12:00:00.000Z',
    config: { validityDays: 3 },
  });
  assert.equal(acrossMonth.expiresAt, '2026-02-02T12:00:00.000Z');
});

test('calculation is pure: the input is not mutated', () => {
  const input: QuotePricingInput = {
    services: [{ serviceId: 'a', quantity: 2, unitPrice: 100 }],
    guestCount: 300,
    city: 'جدة',
    config: {
      guestAdjustment: {
        enabled: true,
        thresholdGuests: 100,
        type: 'fixed',
        valuePer100Guests: 50,
      },
      cityAdjustments: { جدة: { enabled: true, type: 'fixed', value: 25 } },
      customPackageDiscount: { enabled: true, percent: 10, serviceIds: ['a'] },
    },
  };
  const snapshot = JSON.stringify(input);
  calculateQuotePricing(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('out-of-bounds and malformed inputs are rejected', () => {
  const invalid: Array<[QuotePricingInput, RegExp]> = [
    [{ services: [] }, /services/],
    [{ services: [{ serviceId: 'a', unitPrice: -1 }] }, /unitPrice/],
    [{ services: [{ serviceId: 'a', unitPrice: Number.NaN }] }, /unitPrice/],
    [{ services: [{ serviceId: 'a', quantity: 0, unitPrice: 100 }] }, /quantity/],
    [{ services: [{ serviceId: 'a', quantity: 1.5, unitPrice: 100 }] }, /quantity/],
    [{ services: [{ serviceId: ' ', unitPrice: 100 }] }, /serviceId/],
    [
      {
        services: [
          { serviceId: 'a', unitPrice: 100 },
          { serviceId: 'a', unitPrice: 100 },
        ],
      },
      /duplicated/,
    ],
    [{ services, guestCount: -1 }, /guestCount/],
    [{ services, guestCount: 10.5 }, /guestCount/],
    [{ services, durationHours: 721 }, /durationHours/],
    [{ services, config: { taxPercent: 101 } }, /taxPercent/],
    [{ services, config: { travelAmount: -5 } }, /travelAmount/],
    [
      { services, config: { customPackageDiscount: { enabled: true, percent: 150 } } },
      /customPackageDiscount\.percent/,
    ],
    [
      {
        services,
        config: {
          guestAdjustment: { enabled: true, type: 'percentage', valuePer100Guests: 101 },
        },
      },
      /guestAdjustment\.valuePer100Guests/,
    ],
    [
      { services, config: { deposit: { enabled: true, type: 'percentage', value: -10 } } },
      /deposit\.value/,
    ],
    [{ services, config: { validityDays: 1.5 } }, /validityDays/],
    [{ services, config: { validityDays: 3651 } }, /validityDays/],
    [{ services, issuedAt: 'not-a-date', config: { validityDays: 7 } }, /issuedAt/],
    [
      {
        services,
        city: 'Jeddah',
        config: {
          cityAdjustments: {
            Jeddah: { enabled: true, type: 'fixed', value: 10 },
            ' jeddah ': { enabled: true, type: 'fixed', value: 20 },
          },
        },
      },
      /duplicate city/,
    ],
    // An adjustment that would push the quote past the safe total cap.
    [
      {
        services: [{ serviceId: 'a', unitPrice: 10_000_000 }],
        guestCount: 1_000_000,
        config: {
          guestAdjustment: {
            enabled: true,
            thresholdGuests: 0,
            type: 'percentage',
            valuePer100Guests: 100,
          },
        },
      },
      /total/,
    ],
  ];

  for (const [input, pattern] of invalid) {
    assert.throws(() => calculateQuotePricing(input), pattern);
  }
});

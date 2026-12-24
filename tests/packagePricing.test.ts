import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateBundlePricing } from '../shared/packagePricing';

test('bundle uses default discount and manual per-service override', () => {
  const pricing = calculateBundlePricing(
    [
      { serviceId: 'a', name: 'A', quantity: 2, standaloneUnitPrice: 500 },
      {
        serviceId: 'b',
        name: 'B',
        quantity: 1,
        standaloneUnitPrice: 300,
        bundleUnitPriceOverride: 200,
      },
      { serviceId: 'c', name: 'C', quantity: 1, standaloneUnitPrice: 700 },
    ],
    20
  );
  assert.equal(pricing.standaloneTotal, 2000);
  assert.equal(pricing.bundleTotal, 1560);
  assert.equal(pricing.savings, 440);
  assert.equal(pricing.isDiscounted, true);
  assert.equal(pricing.lines[0].bundleUnitPrice, 400);
  assert.equal(pricing.lines[1].bundleUnitPrice, 200);
});

test('bundle is unpriced when a linked service has no standalone price', () => {
  const pricing = calculateBundlePricing(
    [{ serviceId: 'a', name: 'A', quantity: 1, standaloneUnitPrice: null }],
    15
  );
  assert.equal(pricing.isPriced, false);
  assert.equal(pricing.bundleTotal, null);
});

test('override at or above standalone price is not a valid bundle discount', () => {
  const pricing = calculateBundlePricing(
    [
      {
        serviceId: 'a',
        name: 'A',
        quantity: 1,
        standaloneUnitPrice: 100,
        bundleUnitPriceOverride: 100,
      },
    ],
    15
  );
  assert.equal(pricing.isPriced, true);
  assert.equal(pricing.isDiscounted, false);
});

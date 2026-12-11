import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAdminLedgerAction,
  calculateServerOrderFinancials,
  normalizeDepositConfig,
  recomputeLedgerState,
} from '../server/depositCalculator';
import type { PaymentRecord } from '../src/types/ertah';

const makePayment = (overrides: Partial<PaymentRecord> = {}): PaymentRecord => ({
  id: 'pay-1',
  bookingId: null,
  packageOrderId: 'order-1',
  userId: null,
  method: 'bank_transfer',
  paymentKind: 'deposit',
  amount: 250,
  status: 'pending_verification',
  createdAt: '2026-12-09T12:00:00.000Z',
  ...overrides,
});

test('normalizeDepositConfig defaults to disabled with null value (no hardcoded default percentage/amount)', () => {
  const cfg = normalizeDepositConfig(undefined);
  assert.equal(cfg.depositEnabled, false);
  assert.equal(cfg.depositType, 'percentage');
  assert.equal(cfg.depositValue, null);
});

test('throws explicit error when deposit is enabled without an Admin-configured value', () => {
  assert.throws(
    () =>
      calculateServerOrderFinancials({
        lines: [
          {
            itemType: 'package',
            id: 'pkg-1',
            name: 'باقة ارتاح الأساسية',
            quantity: 1,
            unitPrice: 1000,
            lineTotal: 1000,
            depositMode: 'inherit',
          },
        ],
        storeDeposit: { depositEnabled: true, depositType: 'percentage', depositValue: null },
        paymentMethod: 'cash',
        hasReceiptAttached: false,
      }),
    /دون تحديد نسبة أو مبلغ/
  );

  assert.throws(
    () =>
      calculateServerOrderFinancials({
        lines: [
          {
            itemType: 'service',
            id: 'srv-1',
            name: 'خدمة ساهر',
            quantity: 1,
            unitPrice: 400,
            lineTotal: 400,
            depositMode: 'percentage',
            depositValue: null,
          },
        ],
        storeDeposit: { depositEnabled: false, depositType: 'percentage', depositValue: null },
        paymentMethod: 'bank_transfer',
        hasReceiptAttached: false,
      }),
    /دون تحديد نسبة صالحة/
  );

  assert.throws(
    () =>
      calculateServerOrderFinancials({
        lines: [
          {
            itemType: 'service',
            id: 'srv-2',
            name: 'خدمة سحب الجوالات',
            quantity: 1,
            unitPrice: 300,
            lineTotal: 300,
            depositMode: 'fixed',
            depositValue: 0,
          },
        ],
        storeDeposit: { depositEnabled: false, depositType: 'percentage', depositValue: null },
        paymentMethod: 'bank_transfer',
        hasReceiptAttached: false,
      }),
    /دون تحديد قيمة صالحة/
  );
});

test('calculates order without deposit when deposit is disabled', () => {
  const cashOrder = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'service',
        id: 'srv-mobile',
        name: 'سحب الجوالات',
        quantity: 2,
        unitPrice: 300,
        lineTotal: 600,
        depositMode: 'inherit',
        requiresSchedule: true,
        requiresHall: false,
        requiresGuestInfo: false,
      },
    ],
    storeDeposit: { depositEnabled: false, depositType: 'percentage', depositValue: null },
    paymentMethod: 'cash',
    hasReceiptAttached: false,
  });

  assert.equal(cashOrder.totalAmount, 600);
  assert.equal(cashOrder.depositRequired, 0);
  assert.equal(cashOrder.paidAmount, 0);
  assert.equal(cashOrder.remainingAmount, 600);
  assert.equal(cashOrder.depositStatus, 'not_required');
  assert.equal(cashOrder.initialPaymentStatus, 'cash_on_agreement');
  assert.equal(cashOrder.initialPaymentKind, 'full');
  assert.equal(cashOrder.initialPaymentAmount, 600);
  assert.equal(cashOrder.requiresSchedule, true);
  assert.equal(cashOrder.requiresHall, false);
  assert.equal(cashOrder.requiresGuestInfo, false);

  const bankOrder = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'service',
        id: 'srv-cases',
        name: 'جرابات مانعة للتصوير',
        quantity: 1,
        unitPrice: 200,
        lineTotal: 200,
        depositMode: 'disabled',
      },
    ],
    storeDeposit: { depositEnabled: true, depositType: 'percentage', depositValue: 30 },
    paymentMethod: 'bank_transfer',
    hasReceiptAttached: true,
  });

  assert.equal(bankOrder.totalAmount, 200);
  assert.equal(bankOrder.depositRequired, 0);
  assert.equal(bankOrder.depositStatus, 'not_required');
  assert.equal(bankOrder.initialPaymentStatus, 'pending_verification');
});

test('calculates percentage, fixed, mixed per-item overrides, and caps deposit at total', () => {
  // Global percentage 25% on 1200 => 300
  const pctResult = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'package',
        id: 'pkg-gold',
        name: 'باقة ارتاح الذهبية',
        quantity: 1,
        unitPrice: 1200,
        lineTotal: 1200,
        depositMode: 'inherit',
      },
    ],
    storeDeposit: { depositEnabled: true, depositType: 'percentage', depositValue: 25 },
    paymentMethod: 'cash',
    hasReceiptAttached: false,
  });
  assert.equal(pctResult.totalAmount, 1200);
  assert.equal(pctResult.depositRequired, 300);
  assert.equal(pctResult.remainingAmount, 1200);
  assert.equal(pctResult.paidAmount, 0);
  assert.equal(pctResult.depositStatus, 'awaiting_deposit');

  // Global fixed 1500 capped at line total 1000
  const fixedCapped = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'package',
        id: 'pkg-basic',
        name: 'باقة ارتاح الأساسية',
        quantity: 1,
        unitPrice: 1000,
        lineTotal: 1000,
        depositMode: 'inherit',
      },
    ],
    storeDeposit: { depositEnabled: true, depositType: 'fixed', depositValue: 1500 },
    paymentMethod: 'cash',
    hasReceiptAttached: false,
  });
  assert.equal(fixedCapped.depositRequired, 1000);

  // Mixed overrides: pkg disabled (1000) + srv1 fixed 100 (300) + srv2 inherit 50% (200) => 200 deposit on 1500 total
  const mixed = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'package',
        id: 'pkg-1',
        name: 'باقة',
        quantity: 1,
        unitPrice: 1000,
        lineTotal: 1000,
        depositMode: 'disabled',
      },
      {
        itemType: 'service',
        id: 'srv-1',
        name: 'سحب الجوالات',
        quantity: 1,
        unitPrice: 300,
        lineTotal: 300,
        depositMode: 'fixed',
        depositValue: 100,
      },
      {
        itemType: 'service',
        id: 'srv-2',
        name: 'جرابات',
        quantity: 1,
        unitPrice: 200,
        lineTotal: 200,
        depositMode: 'inherit',
      },
    ],
    storeDeposit: { depositEnabled: true, depositType: 'percentage', depositValue: 50 },
    paymentMethod: 'bank_transfer',
    hasReceiptAttached: false,
  });
  assert.equal(mixed.totalAmount, 1500);
  assert.equal(mixed.depositRequired, 200);
  assert.equal(mixed.depositStatus, 'awaiting_deposit');
});

test('bank transfer deposit receipt upload keeps paidAmount = 0 and never auto-confirms', () => {
  const initial = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'service',
        id: 'srv-sahir',
        name: 'خدمة ساهر',
        quantity: 1,
        unitPrice: 400,
        lineTotal: 400,
        depositMode: 'fixed',
        depositValue: 150,
      },
    ],
    storeDeposit: { depositEnabled: false, depositType: 'percentage', depositValue: null },
    paymentMethod: 'bank_transfer',
    hasReceiptAttached: true,
  });

  assert.equal(initial.depositRequired, 150);
  assert.equal(initial.paidAmount, 0);
  assert.equal(initial.remainingAmount, 400);
  assert.equal(initial.depositStatus, 'pending_verification');
  assert.equal(initial.initialPaymentStatus, 'pending_verification');

  const ledgerCheck = recomputeLedgerState({
    totalAmount: 400,
    depositRequired: 150,
    paymentMethod: 'bank_transfer',
    payments: [
      {
        paymentKind: 'deposit',
        status: 'pending_verification',
        amount: 150,
      },
    ],
    targetType: 'package_order',
  });

  assert.equal(ledgerCheck.paidAmount, 0);
  assert.equal(ledgerCheck.remainingAmount, 400);
  assert.equal(ledgerCheck.depositStatus, 'pending_verification');
  assert.equal(ledgerCheck.paymentStatus, 'pending_verification');
});

test('admin receipt rejection keeps paidAmount = 0 and supports retry receipt upload', () => {
  const rejected = applyAdminLedgerAction({
    targetType: 'package_order',
    targetId: 'order-1',
    totalAmount: 1000,
    depositRequired: 250,
    depositStatus: 'pending_verification',
    paymentMethod: 'bank_transfer',
    action: 'reject_receipt',
    payments: [makePayment({ id: 'pay-dep-1', amount: 250, status: 'pending_verification' })],
    notes: 'صورة الإيصال غير واضحة',
    actorEmail: 'admin@ertah.sa',
  });

  assert.equal(rejected.aggregate.paidAmount, 0);
  assert.equal(rejected.aggregate.remainingAmount, 1000);
  assert.equal(rejected.aggregate.depositStatus, 'rejected');
  assert.equal(rejected.aggregate.paymentStatus, 'rejected');
  assert.equal(rejected.updatedPayments[0].status, 'rejected');

  // Customer uploads a new receipt (new pending_verification ledger entry)
  const retriedPayments: PaymentRecord[] = [
    ...rejected.updatedPayments,
    makePayment({ id: 'pay-dep-2', amount: 250, status: 'pending_verification' }),
  ];
  const retryAggregate = recomputeLedgerState({
    totalAmount: 1000,
    depositRequired: 250,
    paymentMethod: 'bank_transfer',
    payments: retriedPayments,
    targetType: 'package_order',
  });

  assert.equal(retryAggregate.paidAmount, 0);
  assert.equal(retryAggregate.remainingAmount, 1000);
  assert.equal(retryAggregate.depositStatus, 'pending_verification');
  assert.equal(retryAggregate.paymentStatus, 'pending_verification');
});

test('deposit confirmation, duplicate confirmation guard, remaining balance, overpayment guard, and refund', () => {
  // 1. Confirm deposit
  const confirmed = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-1',
    totalAmount: 1000,
    depositRequired: 300,
    depositStatus: 'pending_verification',
    paymentMethod: 'bank_transfer',
    action: 'confirm_deposit',
    payments: [
      makePayment({
        id: 'pay-1',
        bookingId: 'bk-1',
        packageOrderId: null,
        amount: 300,
        status: 'pending_verification',
      }),
    ],
    actorEmail: 'admin@ertah.sa',
  });

  assert.equal(confirmed.aggregate.depositStatus, 'deposit_confirmed');
  assert.equal(confirmed.aggregate.paymentStatus, 'deposit_confirmed');
  assert.equal(confirmed.aggregate.paidAmount, 300);
  assert.equal(confirmed.aggregate.remainingAmount, 700);

  // 2. Duplicate deposit confirmation guard
  assert.throws(
    () =>
      applyAdminLedgerAction({
        targetType: 'booking',
        targetId: 'bk-1',
        totalAmount: 1000,
        depositRequired: 300,
        depositStatus: confirmed.aggregate.depositStatus,
        paymentMethod: 'bank_transfer',
        action: 'confirm_deposit',
        payments: confirmed.updatedPayments,
        actorEmail: 'admin@ertah.sa',
      }),
    /تم تأكيد العربون لهذا الطلب مسبقاً/
  );

  // 3. Overpayment guard (trying to record 800 when remaining is 700)
  assert.throws(
    () =>
      applyAdminLedgerAction({
        targetType: 'booking',
        targetId: 'bk-1',
        totalAmount: 1000,
        depositRequired: 300,
        depositStatus: confirmed.aggregate.depositStatus,
        paymentMethod: 'bank_transfer',
        action: 'record_payment',
        method: 'cash',
        amount: 800,
        payments: confirmed.updatedPayments,
        actorEmail: 'admin@ertah.sa',
      }),
    /يتجاوز المبلغ المتبقي/
  );

  // 4. Record remaining balance (partial 200 + final 500 => 1000 paid, 0 remaining)
  const partialPay = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-1',
    totalAmount: 1000,
    depositRequired: 300,
    depositStatus: confirmed.aggregate.depositStatus,
    paymentMethod: 'bank_transfer',
    action: 'record_payment',
    method: 'cash',
    amount: 200,
    payments: confirmed.updatedPayments,
    actorEmail: 'admin@ertah.sa',
  });
  assert.equal(partialPay.aggregate.paidAmount, 500);
  assert.equal(partialPay.aggregate.remainingAmount, 500);
  assert.equal(partialPay.aggregate.depositStatus, 'deposit_confirmed');

  const finalPay = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-1',
    totalAmount: 1000,
    depositRequired: 300,
    depositStatus: partialPay.aggregate.depositStatus,
    paymentMethod: 'bank_transfer',
    action: 'record_payment',
    method: 'cash',
    amount: 500,
    payments: partialPay.updatedPayments,
    actorEmail: 'admin@ertah.sa',
  });
  assert.equal(finalPay.aggregate.paidAmount, 1000);
  assert.equal(finalPay.aggregate.remainingAmount, 0);
  assert.equal(finalPay.aggregate.paymentStatus, 'paid');

  // Cannot record more after full payment
  assert.throws(
    () =>
      applyAdminLedgerAction({
        targetType: 'booking',
        targetId: 'bk-1',
        totalAmount: 1000,
        depositRequired: 300,
        depositStatus: finalPay.aggregate.depositStatus,
        paymentMethod: 'bank_transfer',
        action: 'record_payment',
        method: 'cash',
        amount: 10,
        payments: finalPay.updatedPayments,
        actorEmail: 'admin@ertah.sa',
      }),
    /تم سداد إجمالي الطلب بالكامل مسبقاً/
  );

  // 5. Deposit refund test (on an order with only confirmed deposit)
  const refunded = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-1',
    totalAmount: 1000,
    depositRequired: 300,
    depositStatus: confirmed.aggregate.depositStatus,
    paymentMethod: 'bank_transfer',
    action: 'refund_deposit',
    payments: confirmed.updatedPayments,
    notes: 'إلغاء قبل الموعد واسترداد العربون',
    actorEmail: 'admin@ertah.sa',
  });

  assert.equal(refunded.aggregate.depositStatus, 'refunded');
  assert.equal(refunded.aggregate.paymentStatus, 'refunded');
  assert.equal(refunded.aggregate.paidAmount, 0);
  assert.equal(refunded.aggregate.remainingAmount, 1000);
  assert.equal(
    refunded.updatedPayments.some((p) => p.paymentKind === 'refund' && p.status === 'refunded'),
    true
  );
});

test('explicit paymentId targets exact deposit entry and refund after partial additional payment keeps refunded status', () => {
  const confirmedByTargetId = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-2',
    totalAmount: 1000,
    depositRequired: 250,
    depositStatus: 'pending_verification',
    paymentMethod: 'bank_transfer',
    action: 'confirm_deposit',
    paymentId: 'pay-dep-target',
    payments: [
      makePayment({ id: 'pay-dep-old', bookingId: 'bk-2', packageOrderId: null, amount: 250, status: 'rejected' }),
      makePayment({ id: 'pay-dep-target', bookingId: 'bk-2', packageOrderId: null, amount: 250, status: 'pending_verification' }),
    ],
    actorEmail: 'admin@ertah.sa',
  });
  assert.equal(confirmedByTargetId.affectedPaymentId, 'pay-dep-target');
  assert.equal(confirmedByTargetId.aggregate.paidAmount, 250);

  const partialExtra = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-2',
    totalAmount: 1000,
    depositRequired: 250,
    depositStatus: confirmedByTargetId.aggregate.depositStatus,
    paymentMethod: 'bank_transfer',
    action: 'record_payment',
    method: 'cash',
    amount: 200,
    payments: confirmedByTargetId.updatedPayments,
    actorEmail: 'admin@ertah.sa',
  });
  assert.equal(partialExtra.aggregate.paidAmount, 450);

  const refundedAfterPartial = applyAdminLedgerAction({
    targetType: 'booking',
    targetId: 'bk-2',
    totalAmount: 1000,
    depositRequired: 250,
    depositStatus: partialExtra.aggregate.depositStatus,
    paymentMethod: 'bank_transfer',
    action: 'refund_deposit',
    payments: partialExtra.updatedPayments,
    actorEmail: 'admin@ertah.sa',
  });
  assert.equal(refundedAfterPartial.aggregate.depositStatus, 'refunded');
  assert.equal(refundedAfterPartial.aggregate.paymentStatus, 'refunded');
  assert.equal(refundedAfterPartial.aggregate.paidAmount, 200);
  assert.equal(refundedAfterPartial.aggregate.remainingAmount, 800);
});

test('non-scheduled service keeps requiresSchedule, requiresHall, and requiresGuestInfo false while computing deposit', () => {
  const res = calculateServerOrderFinancials({
    lines: [
      {
        itemType: 'service',
        id: 'svc-privacy-pouches',
        name: 'جرابات مانعة للتصوير',
        quantity: 2,
        unitPrice: 200,
        lineTotal: 400,
        depositMode: 'fixed',
        depositValue: 100,
        requiresSchedule: false,
        requiresHall: false,
        requiresGuestInfo: false,
      },
    ],
    storeDeposit: { depositEnabled: false, depositType: 'percentage', depositValue: null },
    paymentMethod: 'cash',
    hasReceiptAttached: false,
  });

  assert.equal(res.requiresSchedule, false);
  assert.equal(res.requiresHall, false);
  assert.equal(res.requiresGuestInfo, false);
  assert.equal(res.totalAmount, 400);
  assert.equal(res.depositRequired, 100);
  assert.equal(res.remainingAmount, 400);
});

test('record_payment on full amount settles open unpaid deposit row without leaving orphan unpaid entries', () => {
  const res = applyAdminLedgerAction({
    targetType: 'package_order',
    targetId: 'ord-full-1',
    totalAmount: 1000,
    depositRequired: 300,
    depositStatus: 'awaiting_deposit',
    paymentMethod: 'cash',
    action: 'record_payment',
    method: 'cash',
    amount: 1000,
    payments: [
      makePayment({
        id: 'pay-dep-open',
        packageOrderId: 'ord-full-1',
        method: 'cash',
        paymentKind: 'deposit',
        amount: 300,
        status: 'unpaid',
      }),
    ],
    actorEmail: 'admin@ertah.sa',
  });

  assert.equal(res.aggregate.paidAmount, 1000);
  assert.equal(res.aggregate.remainingAmount, 0);
  assert.equal(res.aggregate.depositStatus, 'deposit_confirmed');
  assert.equal(res.aggregate.paymentStatus, 'paid');
  assert.equal(res.updatedPayments.some((p) => p.status === 'unpaid'), false);
  assert.equal(res.updatedPayments.length, 2);
  assert.equal(res.updatedPayments[0].paymentKind, 'deposit');
  assert.equal(res.updatedPayments[0].status, 'paid');
  assert.equal(res.updatedPayments[0].amount, 300);
  assert.equal(res.updatedPayments[1].paymentKind, 'remaining');
  assert.equal(res.updatedPayments[1].status, 'paid');
  assert.equal(res.updatedPayments[1].amount, 700);
});

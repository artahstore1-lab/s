import type {
  DepositMode,
  DepositStatus,
  DepositType,
  OrderPaymentStatus,
  PaymentKind,
  PaymentMethod,
  PaymentRecord,
  PaymentStatus,
} from '../src/types/ertah';

export interface StoreDepositConfig {
  depositEnabled: boolean;
  depositType: DepositType;
  depositValue: number | null;
}

export interface PricedOrderLineInput {
  itemType: 'package' | 'service';
  id: string;
  name: string;
  quantity: number;
  unitPrice: number | null;
  lineTotal: number | null;
  depositMode?: DepositMode;
  depositValue?: number | null;
  requiresSchedule?: boolean;
  requiresHall?: boolean;
  requiresGuestInfo?: boolean;
}

export interface ServerDepositCalculationResult {
  totalAmount: number;
  hasUnpricedItems: boolean;
  orderKind: 'priced_order' | 'pricing_request';
  depositRequired: number;
  paidAmount: number;
  remainingAmount: number;
  depositStatus: DepositStatus;
  initialPaymentStatus: OrderPaymentStatus;
  initialPaymentKind: PaymentKind;
  initialPaymentAmount: number;
  requiresSchedule: boolean;
  requiresHall: boolean;
  requiresGuestInfo: boolean;
}

export function roundMoney(val: number): number {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function normalizeDepositConfig(raw: {
  deposit_enabled?: unknown;
  deposit_type?: unknown;
  deposit_value?: unknown;
  depositEnabled?: unknown;
  depositType?: unknown;
  depositValue?: unknown;
} | null | undefined): StoreDepositConfig {
  const enabled = Boolean(raw?.deposit_enabled ?? raw?.depositEnabled ?? false);
  const rawType = raw?.deposit_type ?? raw?.depositType;
  const depositType: DepositType = rawType === 'fixed' ? 'fixed' : 'percentage';
  const rawVal = raw?.deposit_value ?? raw?.depositValue;
  const parsed =
    rawVal === null || rawVal === undefined || rawVal === '' ? null : Number(rawVal);
  const depositValue =
    parsed !== null && Number.isFinite(parsed) && parsed > 0 ? roundMoney(parsed) : null;

  return {
    depositEnabled: enabled,
    depositType,
    depositValue,
  };
}

/**
 * Server-only deposit & checkout total calculation.
 * Never hardcodes or guesses a deposit percentage or fixed figure; if deposit is enabled
 * without a configured positive value, throws a clear error requiring Admin configuration.
 */
export function calculateServerOrderFinancials(params: {
  lines: PricedOrderLineInput[];
  storeDeposit: StoreDepositConfig;
  paymentMethod: PaymentMethod;
  hasReceiptAttached: boolean;
}): ServerDepositCalculationResult {
  const { lines, storeDeposit, paymentMethod, hasReceiptAttached } = params;

  let totalSum = 0;
  let hasUnpricedItems = false;
  let depositSum = 0;
  let inheritPricedSum = 0;

  let requiresSchedule = false;
  let requiresHall = false;
  let requiresGuestInfo = false;

  for (const line of lines) {
    if (line.requiresSchedule !== false) requiresSchedule = true;
    if (line.requiresHall !== false) requiresHall = true;
    if (line.requiresGuestInfo === true) requiresGuestInfo = true;

    if (line.lineTotal === null || line.lineTotal <= 0) {
      hasUnpricedItems = true;
      continue;
    }

    const lineTotal = roundMoney(line.lineTotal);
    totalSum = roundMoney(totalSum + lineTotal);

    const mode: DepositMode = line.depositMode || 'inherit';
    const itemVal =
      line.depositValue === null || line.depositValue === undefined
        ? null
        : roundMoney(Number(line.depositValue));

    if (mode === 'disabled') {
      continue;
    }
    if (mode === 'percentage') {
      if (!itemVal || itemVal <= 0 || itemVal > 100) {
        throw new Error(
          `تم تفعيل العربون بنسبة مئوية للبند "${line.name}" دون تحديد نسبة صالحة في لوحة التحكم.`
        );
      }
      depositSum = roundMoney(depositSum + roundMoney((lineTotal * itemVal) / 100));
      continue;
    }
    if (mode === 'fixed') {
      if (!itemVal || itemVal <= 0) {
        throw new Error(
          `تم تفعيل العربون بمبلغ ثابت للبند "${line.name}" دون تحديد قيمة صالحة في لوحة التحكم.`
        );
      }
      depositSum = roundMoney(depositSum + Math.min(lineTotal, itemVal));
      continue;
    }

    // Inherit store-wide deposit config
    if (storeDeposit.depositEnabled) {
      if (!storeDeposit.depositValue || storeDeposit.depositValue <= 0) {
        throw new Error(
          'تم تفعيل نظام العربون العام في إعدادات المتجر دون تحديد نسبة أو مبلغ من الإدارة.'
        );
      }
      if (storeDeposit.depositType === 'percentage') {
        if (storeDeposit.depositValue > 100) {
          throw new Error('نسبة العربون المحددة في إعدادات المتجر غير صالحة (تتجاوز ١٠٠٪).');
        }
        depositSum = roundMoney(
          depositSum + roundMoney((lineTotal * storeDeposit.depositValue) / 100)
        );
      } else {
        inheritPricedSum = roundMoney(inheritPricedSum + lineTotal);
      }
    }
  }

  if (
    inheritPricedSum > 0 &&
    storeDeposit.depositEnabled &&
    storeDeposit.depositType === 'fixed'
  ) {
    const fixedGlobal = storeDeposit.depositValue || 0;
    depositSum = roundMoney(depositSum + Math.min(inheritPricedSum, fixedGlobal));
  }

  const orderKind: 'priced_order' | 'pricing_request' = hasUnpricedItems
    ? 'pricing_request'
    : 'priced_order';

  const totalAmount = totalSum > 0 ? totalSum : 0;
  const depositRequired =
    totalAmount > 0 ? Math.min(totalAmount, roundMoney(Math.max(0, depositSum))) : 0;

  let depositStatus: DepositStatus = 'not_required';
  let initialPaymentStatus: OrderPaymentStatus =
    paymentMethod === 'bank_transfer' ? 'pending_verification' : 'cash_on_agreement';

  if (depositRequired > 0) {
    if (paymentMethod === 'bank_transfer' && hasReceiptAttached) {
      depositStatus = 'pending_verification';
      initialPaymentStatus = 'pending_verification';
    } else {
      depositStatus = 'awaiting_deposit';
      initialPaymentStatus = 'awaiting_deposit';
    }
  } else if (paymentMethod === 'bank_transfer') {
    initialPaymentStatus = 'pending_verification';
  } else {
    initialPaymentStatus = 'cash_on_agreement';
  }

  const initialPaymentKind: PaymentKind = depositRequired > 0 ? 'deposit' : 'full';
  const initialPaymentAmount = depositRequired > 0 ? depositRequired : totalAmount;

  return {
    totalAmount,
    hasUnpricedItems,
    orderKind,
    depositRequired,
    paidAmount: 0,
    remainingAmount: totalAmount,
    depositStatus,
    initialPaymentStatus,
    initialPaymentKind,
    initialPaymentAmount,
    requiresSchedule,
    requiresHall,
    requiresGuestInfo,
  };
}

export type AdminLedgerAction =
  | 'confirm_deposit'
  | 'reject_receipt'
  | 'record_payment'
  | 'refund_deposit';

export interface LedgerAggregateState {
  paidAmount: number;
  remainingAmount: number;
  depositStatus: DepositStatus;
  paymentStatus: OrderPaymentStatus | PaymentStatus;
}

export function recomputeLedgerState(params: {
  totalAmount: number;
  depositRequired: number;
  paymentMethod: PaymentMethod;
  payments: Array<{
    paymentKind: PaymentKind;
    status: PaymentStatus;
    amount: number;
  }>;
  lastAction?: AdminLedgerAction;
  targetType: 'package_order' | 'booking';
}): LedgerAggregateState {
  const { totalAmount, depositRequired, paymentMethod, payments, lastAction, targetType } = params;

  const netPaid = roundMoney(
    payments
      .filter((p) => p.status === 'paid' && p.paymentKind !== 'refund')
      .reduce((sum, p) => sum + Number(p.amount || 0), 0)
  );
  const remainingAmount = totalAmount > 0 ? roundMoney(Math.max(0, totalAmount - netPaid)) : 0;

  const hasConfirmedDeposit = payments.some(
    (p) => p.paymentKind === 'deposit' && p.status === 'paid'
  );
  const hasPendingVerification = payments.some((p) => p.status === 'pending_verification');
  const hasRejected = payments.some((p) => p.status === 'rejected');
  const hasRefundedDeposit = payments.some(
    (p) => p.paymentKind === 'deposit' && p.status === 'refunded'
  );

  let depositStatus: DepositStatus;
  if (
    lastAction === 'refund_deposit' ||
    (hasRefundedDeposit && !hasConfirmedDeposit && !hasPendingVerification)
  ) {
    depositStatus = 'refunded';
  } else if (depositRequired <= 0) {
    depositStatus = 'not_required';
  } else if (hasConfirmedDeposit || netPaid >= depositRequired) {
    depositStatus = 'deposit_confirmed';
  } else if (lastAction === 'reject_receipt' || (hasRejected && !hasPendingVerification)) {
    depositStatus = 'rejected';
  } else if (hasPendingVerification) {
    depositStatus = 'pending_verification';
  } else {
    depositStatus = 'awaiting_deposit';
  }

  let paymentStatus: OrderPaymentStatus | PaymentStatus;
  if (totalAmount > 0 && remainingAmount <= 0 && netPaid >= totalAmount) {
    paymentStatus = 'paid';
  } else if (lastAction === 'reject_receipt' && netPaid === 0) {
    paymentStatus = 'rejected';
  } else if (depositStatus === 'refunded') {
    paymentStatus = 'refunded';
  } else if (depositStatus === 'deposit_confirmed') {
    paymentStatus = 'deposit_confirmed';
  } else if (depositStatus === 'pending_verification') {
    paymentStatus = 'pending_verification';
  } else if (depositRequired > 0) {
    paymentStatus = 'awaiting_deposit';
  } else if (targetType === 'package_order') {
    paymentStatus = paymentMethod === 'bank_transfer' ? 'pending_verification' : 'cash_on_agreement';
  } else {
    paymentStatus = 'unpaid';
  }

  return {
    paidAmount: netPaid,
    remainingAmount,
    depositStatus,
    paymentStatus,
  };
}

/**
 * Pure in-memory ledger state transition helper (mirrors SQL `admin_process_ertah_payment` RPC)
 * used both for validation and automated unit/integration tests.
 */
export function applyAdminLedgerAction(params: {
  targetType: 'package_order' | 'booking';
  targetId: string;
  userId?: string | null;
  totalAmount: number;
  depositRequired: number;
  depositStatus: DepositStatus;
  paymentMethod: PaymentMethod;
  action: AdminLedgerAction;
  payments: PaymentRecord[];
  paymentId?: string;
  method?: PaymentMethod;
  amount?: number;
  notes?: string;
  actorEmail: string;
}): {
  updatedPayments: PaymentRecord[];
  aggregate: LedgerAggregateState;
  affectedPaymentId: string;
} {
  const {
    targetType,
    targetId,
    userId,
    totalAmount,
    depositRequired,
    depositStatus,
    paymentMethod,
    action,
    payments,
    paymentId,
    method,
    amount,
    notes = '',
    actorEmail,
  } = params;

  const list = payments.map((p) => ({ ...p }));
  const nowIso = new Date().toISOString();
  let affectedPaymentId = '';

  if (action === 'confirm_deposit') {
    if (depositRequired <= 0) {
      throw new Error('هذا الطلب لا يتطلب عربوناً مفعّلاً.');
    }
    if (
      depositStatus === 'deposit_confirmed' ||
      list.some((p) => p.paymentKind === 'deposit' && p.status === 'paid')
    ) {
      throw new Error('تم تأكيد العربون لهذا الطلب مسبقاً ولا يمكن تكرار التأكيد.');
    }

    const pendingDep =
      (paymentId
        ? list.find(
            (p) =>
              p.id === paymentId &&
              p.paymentKind === 'deposit' &&
              (p.status === 'unpaid' || p.status === 'pending_verification')
          )
        : undefined) ||
      list.find(
        (p) =>
          p.paymentKind === 'deposit' &&
          (p.status === 'unpaid' || p.status === 'pending_verification')
      );
    if (pendingDep) {
      pendingDep.status = 'paid';
      pendingDep.reviewNotes = notes.trim() || pendingDep.reviewNotes || '';
      pendingDep.verifiedBy = actorEmail;
      pendingDep.paidAt = nowIso;
      affectedPaymentId = pendingDep.id;
    } else {
      const newPay: PaymentRecord = {
        id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        bookingId: targetType === 'booking' ? targetId : null,
        packageOrderId: targetType === 'package_order' ? targetId : null,
        userId: userId || null,
        method: method || paymentMethod,
        paymentKind: 'deposit',
        amount: depositRequired,
        status: 'paid',
        notes: notes.trim() || 'تأكيد العربون',
        reviewNotes: notes.trim(),
        verifiedBy: actorEmail,
        paidAt: nowIso,
        createdAt: nowIso,
      };
      list.push(newPay);
      affectedPaymentId = newPay.id;
    }
  } else if (action === 'reject_receipt') {
    const targetPay = paymentId
      ? list.find((p) => p.id === paymentId)
      : [...list].reverse().find((p) => p.status === 'pending_verification');

    if (targetPay) {
      if (targetPay.status === 'paid') {
        throw new Error('لا يمكن رفض دفعة تم تأكيدها مسبقاً.');
      }
      targetPay.status = 'rejected';
      targetPay.reviewNotes = notes.trim();
      targetPay.verifiedBy = actorEmail;
      affectedPaymentId = targetPay.id;
    }
  } else if (action === 'record_payment') {
    const chosenMethod: PaymentMethod = method || 'cash';
    const currentNetPaid = roundMoney(
      list
        .filter((p) => p.status === 'paid' && p.paymentKind !== 'refund')
        .reduce((s, p) => s + Number(p.amount || 0), 0)
    );
    const currentRemaining =
      totalAmount > 0 ? roundMoney(Math.max(0, totalAmount - currentNetPaid)) : 0;

    if (totalAmount > 0 && currentRemaining <= 0) {
      throw new Error('تم سداد إجمالي الطلب بالكامل مسبقاً.');
    }

    const recordAmount = roundMoney(
      amount !== undefined && amount !== null ? Number(amount) : currentRemaining
    );
    if (!Number.isFinite(recordAmount) || recordAmount <= 0) {
      throw new Error('يرجى تحديد مبلغ دفع أكبر من صفر.');
    }
    if (totalAmount > 0 && recordAmount > currentRemaining) {
      throw new Error(
        `المبلغ المدخل (${recordAmount} ر.س) يتجاوز المبلغ المتبقي (${currentRemaining} ر.س).`
      );
    }

    const openDeposit =
      depositRequired > 0 && currentNetPaid === 0 && recordAmount >= depositRequired
        ? list.find(
            (p) =>
              p.paymentKind === 'deposit' &&
              (p.status === 'unpaid' || p.status === 'pending_verification')
          )
        : undefined;

    if (openDeposit) {
      openDeposit.status = 'paid';
      openDeposit.method = chosenMethod;
      openDeposit.amount = depositRequired;
      openDeposit.notes = notes.trim() || openDeposit.notes || 'تأكيد العربون';
      openDeposit.reviewNotes = notes.trim() || openDeposit.reviewNotes || '';
      openDeposit.verifiedBy = actorEmail;
      openDeposit.paidAt = nowIso;
      affectedPaymentId = openDeposit.id;

      const remainderAmount = roundMoney(recordAmount - depositRequired);
      if (remainderAmount > 0) {
        const remKind: PaymentKind =
          totalAmount > 0 && recordAmount >= totalAmount ? 'remaining' : 'additional';
        const remPay: PaymentRecord = {
          id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          bookingId: targetType === 'booking' ? targetId : null,
          packageOrderId: targetType === 'package_order' ? targetId : null,
          userId: userId || null,
          method: chosenMethod,
          paymentKind: remKind,
          amount: remainderAmount,
          status: 'paid',
          notes:
            notes.trim() || (remKind === 'remaining' ? 'تحصيل المبلغ المتبقي' : 'تحصيل دفعة'),
          reviewNotes: notes.trim(),
          verifiedBy: actorEmail,
          paidAt: nowIso,
          createdAt: nowIso,
        };
        list.push(remPay);
        affectedPaymentId = remPay.id;
      }
    } else {
      const kind: PaymentKind =
        totalAmount > 0 && recordAmount >= currentRemaining && currentNetPaid > 0
          ? 'remaining'
          : totalAmount > 0 && currentNetPaid === 0 && recordAmount >= totalAmount
            ? 'full'
            : 'additional';

      const openFull =
        kind === 'full'
          ? list.find(
              (p) =>
                p.paymentKind === 'full' &&
                (p.status === 'unpaid' || p.status === 'pending_verification')
            )
          : undefined;

      if (openFull) {
        openFull.status = 'paid';
        openFull.method = chosenMethod;
        openFull.amount = recordAmount;
        openFull.notes = notes.trim() || openFull.notes || 'سداد كامل المبلغ';
        openFull.reviewNotes = notes.trim();
        openFull.verifiedBy = actorEmail;
        openFull.paidAt = nowIso;
        affectedPaymentId = openFull.id;
      } else {
        const newPay: PaymentRecord = {
          id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          bookingId: targetType === 'booking' ? targetId : null,
          packageOrderId: targetType === 'package_order' ? targetId : null,
          userId: userId || null,
          method: chosenMethod,
          paymentKind: kind,
          amount: recordAmount,
          status: 'paid',
          notes: notes.trim() || (kind === 'remaining' ? 'تحصيل المبلغ المتبقي' : 'تحصيل دفعة'),
          reviewNotes: notes.trim(),
          verifiedBy: actorEmail,
          paidAt: nowIso,
          createdAt: nowIso,
        };
        list.push(newPay);
        affectedPaymentId = newPay.id;
      }
    }
  } else if (action === 'refund_deposit') {
    const paidDeposit = list.find((p) => p.paymentKind === 'deposit' && p.status === 'paid');
    if (!paidDeposit) {
      throw new Error('لا توجد دفعة عربون مؤكدة لاستردادها.');
    }
    paidDeposit.status = 'refunded';
    paidDeposit.reviewNotes = notes.trim() || 'تم استرداد العربون';
    paidDeposit.verifiedBy = actorEmail;
    const refundEntry: PaymentRecord = {
      id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      bookingId: targetType === 'booking' ? targetId : null,
      packageOrderId: targetType === 'package_order' ? targetId : null,
      userId: userId || null,
      method: paidDeposit.method,
      paymentKind: 'refund',
      amount: paidDeposit.amount,
      status: 'refunded',
      notes: notes.trim() || 'استرداد العربون',
      verifiedBy: actorEmail,
      paidAt: nowIso,
      createdAt: nowIso,
    };
    list.push(refundEntry);
    affectedPaymentId = refundEntry.id;
  }

  const aggregate = recomputeLedgerState({
    totalAmount,
    depositRequired,
    paymentMethod,
    payments: list,
    lastAction: action,
    targetType,
  });

  return {
    updatedPayments: list,
    aggregate,
    affectedPaymentId,
  };
}

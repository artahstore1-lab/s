import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adminDateKey,
  buildFinancialReport,
  checkStaffAssignmentConflicts,
  detectStaffAssignmentConflicts,
  escapeCsvCell,
  filterAdminOrders,
  ordersToCsv,
  rowsToCsv,
  searchAdminOrders,
  summarizeDailyOperations,
  summarizeOperationsByDay,
  type AdminOrderLike,
} from '../src/lib/adminOps';

const orders: AdminOrderLike[] = [
  {
    id: 'o1',
    referenceNumber: 'ER-1001',
    city: 'makkah',
    status: 'confirmed',
    paymentStatus: 'deposit_confirmed',
    depositStatus: 'deposit_confirmed',
    eventDate: '2026-12-26',
    startTime: '18:00',
    endTime: '23:00',
    createdAt: '2026-12-20T10:00:00+03:00',
    customerName: 'سارة الأحمد',
    customerPhone: '0555 123 456',
    hallName: 'قاعة النور',
    guestCount: 200,
    totalAmount: 10000,
    paidAmount: 4000,
    remainingAmount: 6000,
    depositRequired: 4000,
    assignedStaffIds: ['s1', 's2'],
    itemsSummary: [
      { itemType: 'package', refId: 'pkg-gold', name: 'الباقة الذهبية', quantity: 1, lineTotal: 8000 },
      { itemType: 'service', refId: 'svc-privacy', name: 'فريق الخصوصية', quantity: 1, lineTotal: 2000 },
    ],
  },
  {
    id: 'o2',
    referenceNumber: 'ER-1002',
    city: 'jeddah',
    status: 'new',
    paymentStatus: 'awaiting_deposit',
    depositStatus: 'awaiting_deposit',
    eventDate: '2026-12-26',
    startTime: '19:00',
    endTime: '22:00',
    createdAt: '2026-12-26T09:00:00+03:00',
    customerName: 'نورة العتيبي',
    customerPhone: '0566 777 888',
    guestCount: 100,
    totalAmount: 5000,
    paidAmount: 0,
    remainingAmount: 5000,
    depositRequired: 1500,
    assignedStaffIds: [],
    itemsSummary: [
      { itemType: 'service', refId: 'svc-hospitality', name: 'ضيافة', quantity: 2, unitPrice: 2500 },
    ],
  },
  {
    id: 'o3',
    referenceNumber: 'ER-1003',
    city: 'makkah',
    status: 'completed',
    paymentStatus: 'paid',
    eventDate: '2026-12-26',
    startTime: '10:00',
    endTime: '12:00',
    createdAt: '2026-12-26T08:00:00+03:00',
    customerName: 'ريم القحطاني',
    guestCount: 50,
    totalAmount: 3000,
    paidAmount: 3000,
    remainingAmount: 0,
    assignedStaffIds: ['s1'],
    itemsSummary: [
      { itemType: 'service', refId: 'svc-privacy', name: 'فريق الخصوصية', quantity: 1, lineTotal: 3000 },
    ],
  },
  {
    id: 'o4',
    referenceNumber: 'ER-1004',
    city: 'makkah',
    status: 'cancelled',
    paymentStatus: 'refunded',
    eventDate: '2026-12-26',
    startTime: '18:30',
    endTime: '21:00',
    createdAt: '2026-12-19T10:00:00+03:00',
    customerName: 'هند الشمري',
    guestCount: 80,
    totalAmount: 7000,
    paidAmount: 1000,
    remainingAmount: 6000,
    assignedStaffIds: ['s1'],
    itemsSummary: [
      { itemType: 'package', refId: 'pkg-gold', name: 'الباقة الذهبية', quantity: 1, lineTotal: 7000 },
    ],
  },
  {
    id: 'o5',
    referenceNumber: 'ER-1005',
    city: 'jeddah',
    status: 'confirmed',
    paymentStatus: 'pending_verification',
    depositStatus: 'pending_verification',
    eventDate: '2026-12-27',
    startTime: '17:00',
    endTime: '21:00',
    createdAt: '2026-12-26T11:00:00+03:00',
    customerName: 'لمى الحربي',
    guestCount: 120,
    totalAmount: 4000,
    paidAmount: 1000,
    remainingAmount: 3000,
    assignedStaffIds: ['s2'],
    itemsSummary: [
      { itemType: 'package', refId: 'pkg-basic', name: 'الباقة الأساسية', quantity: 1, lineTotal: 4000 },
    ],
  },
];

const ids = (list: readonly AdminOrderLike[]) => list.map((order) => order.id);

test('search normalizes Arabic variants and ignores phone formatting', () => {
  assert.deepEqual(ids(searchAdminOrders(orders, 'ساره الاحمد')), ['o1']);
  assert.deepEqual(ids(searchAdminOrders(orders, '0555123')), ['o1']);
  assert.deepEqual(ids(searchAdminOrders(orders, 'ER-1005')), ['o5']);
  assert.deepEqual(ids(searchAdminOrders(orders, 'الخصوصية مكة')), ['o1', 'o3']);
  assert.deepEqual(ids(searchAdminOrders(orders, 'غير موجود')), []);
});

test('filter combines city, status, dates, staff, amounts, and items', () => {
  assert.deepEqual(ids(filterAdminOrders(orders, { city: 'makkah', status: ['confirmed', 'completed'] })), [
    'o1',
    'o3',
  ]);
  assert.deepEqual(ids(filterAdminOrders(orders, { dateFrom: '2026-12-27', dateTo: '2026-12-27' })), ['o5']);
  assert.deepEqual(ids(filterAdminOrders(orders, { createdFrom: '2026-12-26', createdTo: '2026-12-26' })), [
    'o2',
    'o3',
    'o5',
  ]);
  assert.deepEqual(ids(filterAdminOrders(orders, { unassignedOnly: true })), ['o2']);
  assert.deepEqual(ids(filterAdminOrders(orders, { staffId: 's2' })), ['o1', 'o5']);
  assert.deepEqual(ids(filterAdminOrders(orders, { minTotal: 5000, hasRemainingBalance: true })), ['o1', 'o2', 'o4']);
  assert.deepEqual(ids(filterAdminOrders(orders, { itemType: 'package', itemId: 'pkg-gold' })), ['o1', 'o4']);
  assert.deepEqual(ids(filterAdminOrders(orders, { itemName: 'ضيافه' })), ['o2']);
  assert.deepEqual(ids(filterAdminOrders(orders, { paymentStatus: 'pending_verification' })), ['o5']);
});

test('filter accepts snake_case rows and numeric strings without mutating input', () => {
  const rows: AdminOrderLike[] = [
    {
      id: 'x1',
      city: 'jeddah',
      status: 'confirmed',
      event_date: '2026-12-28',
      customer_name: 'أمل',
      total_amount: '2,500',
      paid_amount: '500',
      assigned_staff_ids: ['s9'],
      items: [{ service_id: 'svc-privacy', name: 'خصوصية', quantity: 1, line_total: '2500' }],
    },
  ];
  const snapshot = JSON.stringify(rows);
  assert.deepEqual(ids(filterAdminOrders(rows, { query: 'امل', minTotal: 2000, staffId: 's9' })), ['x1']);
  assert.equal(buildFinancialReport(rows).grossAmount, 2500);
  assert.equal(buildFinancialReport(rows).remainingAmount, 2000);
  assert.equal(JSON.stringify(rows), snapshot);
});

test('adminDateKey keeps plain dates and converts instants to the timezone', () => {
  assert.equal(adminDateKey('2026-12-26'), '2026-12-26');
  assert.equal(adminDateKey('2026-12-26T23:30:00'), '2026-12-26');
  assert.equal(adminDateKey('2026-12-25T22:30:00Z', 'Asia/Riyadh'), '2026-12-26');
  assert.equal(adminDateKey('not-a-date'), null);
  assert.equal(adminDateKey(null), null);
});

test('daily summary counts operations, money, staff, and attention items', () => {
  const summary = summarizeDailyOperations(orders, '2026-12-26');
  assert.equal(summary.totalOrders, 4);
  assert.equal(summary.activeOrders, 2);
  assert.equal(summary.completedOrders, 1);
  assert.equal(summary.cancelledOrders, 1);
  assert.equal(summary.createdOrders, 3);
  assert.equal(summary.guestCount, 350);
  assert.deepEqual(summary.byCity, { makkah: 3, jeddah: 1 });
  assert.equal(summary.byStatus.confirmed, 1);
  assert.equal(summary.grossAmount, 18000);
  assert.equal(summary.paidAmount, 7000);
  assert.equal(summary.remainingAmount, 11000);
  assert.equal(summary.depositRequired, 5500);
  assert.equal(summary.cancelledAmount, 7000);
  assert.equal(summary.assignedOrders, 2);
  assert.equal(summary.unassignedOrders, 1);
  assert.equal(summary.uniqueStaffCount, 2);
  assert.equal(summary.earliestStartTime, '10:00');
  assert.equal(summary.latestEndTime, '23:00');
  assert.deepEqual(summary.needsAttention.unassignedOrderIds, ['o2']);
  assert.deepEqual(summary.needsAttention.outstandingBalanceOrderIds, ['o1', 'o2']);
  assert.deepEqual(summary.needsAttention.awaitingDepositOrderIds, ['o2']);
  assert.deepEqual(summary.needsAttention.newOrderIds, ['o2']);
  assert.deepEqual(summary.needsAttention.pendingVerificationOrderIds, []);

  const nextDay = summarizeDailyOperations(orders, { date: '2026-12-27' });
  assert.deepEqual(nextDay.needsAttention.pendingVerificationOrderIds, ['o5']);
  assert.deepEqual(
    summarizeOperationsByDay(orders).map((day) => day.date),
    ['2026-12-26', '2026-12-27'],
  );
});

test('financial report breaks revenue down by city, package, service, and status', () => {
  const report = buildFinancialReport(orders);
  assert.equal(report.orderCount, 4);
  assert.equal(report.grossAmount, 22000);
  assert.equal(report.paidAmount, 8000);
  assert.equal(report.remainingAmount, 14000);
  assert.equal(report.averageOrderValue, 5500);
  assert.equal(report.collectionRate, 0.3636);

  const makkah = report.byCity.find((row) => row.key === 'makkah');
  assert.deepEqual(
    [makkah?.label, makkah?.orderCount, makkah?.grossAmount, makkah?.paidAmount, makkah?.remainingAmount],
    ['مكة', 2, 13000, 7000, 6000],
  );
  const jeddah = report.byCity.find((row) => row.key === 'jeddah');
  assert.equal(jeddah?.grossAmount, 9000);

  // Paid/remaining are allocated to lines in proportion to line totals.
  const gold = report.byPackage.find((row) => row.key === 'pkg-gold');
  assert.deepEqual([gold?.grossAmount, gold?.paidAmount, gold?.remainingAmount], [8000, 3200, 4800]);
  const privacy = report.byService.find((row) => row.key === 'svc-privacy');
  assert.deepEqual(
    [privacy?.orderCount, privacy?.grossAmount, privacy?.paidAmount, privacy?.remainingAmount],
    [2, 5000, 3800, 1200],
  );
  const hospitality = report.byService.find((row) => row.key === 'svc-hospitality');
  assert.equal(hospitality?.quantity, 2);

  assert.equal(report.byStatus.find((row) => row.key === 'confirmed')?.grossAmount, 14000);
  assert.equal(report.byStatus.some((row) => row.key === 'cancelled'), false);
  assert.equal(report.byPaymentStatus.find((row) => row.key === 'paid')?.grossAmount, 3000);

  const withCancelled = buildFinancialReport(orders, { includeCancelled: true });
  assert.equal(withCancelled.grossAmount, 29000);
  assert.equal(withCancelled.byStatus.find((row) => row.key === 'cancelled')?.grossAmount, 7000);

  const ranged = buildFinancialReport(orders, { dateFrom: '2026-12-27', dateTo: '2026-12-27' });
  assert.deepEqual([ranged.orderCount, ranged.grossAmount], [1, 4000]);
});

test('financial report splits unpriced lines by quantity', () => {
  const report = buildFinancialReport([
    {
      id: 'u1',
      city: 'makkah',
      status: 'confirmed',
      totalAmount: 1000,
      paidAmount: 500,
      itemsSummary: [
        { itemType: 'package', refId: 'pkg-x', name: 'باقة', quantity: 1 },
        { itemType: 'service', refId: 'svc-x', name: 'خدمة', quantity: 3 },
      ],
    },
  ]);
  assert.equal(report.byPackage[0].grossAmount, 250);
  assert.equal(report.byPackage[0].paidAmount, 125);
  assert.equal(report.byService[0].grossAmount, 750);
});

test('CSV cells neutralize formula injection but keep plain numbers', () => {
  assert.equal(escapeCsvCell('=2+5'), "'=2+5");
  assert.equal(escapeCsvCell('@SUM(A1:A2)'), "'@SUM(A1:A2)");
  assert.equal(escapeCsvCell('-2+3'), "'-2+3");
  assert.equal(escapeCsvCell('+2+3'), "'+2+3");
  assert.equal(escapeCsvCell('  =cmd'), '"\'  =cmd"');
  assert.equal(escapeCsvCell('\t=cmd'), '"\'\t=cmd"');
  assert.equal(escapeCsvCell('-5'), '-5');
  assert.equal(escapeCsvCell('+5.5'), '+5.5');
  assert.equal(escapeCsvCell(-5), '-5');
  assert.equal(escapeCsvCell(null), '');
  assert.equal(escapeCsvCell('a,"b"\nc'), '"a,""b""\nc"');
  assert.equal(escapeCsvCell('سارة'), 'سارة');
});

test('rowsToCsv unions keys, ordersToCsv exports Arabic headers with BOM', () => {
  const csv = rowsToCsv([{ a: 1, b: '=x' }, { a: 2, c: 'y,z' }]);
  assert.equal(csv, "a,b,c\r\n1,'=x,\r\n2,,\"y,z\"\r\n");

  const exported = ordersToCsv([
    { ...orders[0], customerName: '=HYPERLINK("https://example.invalid")', notes: 'ملاحظة, مهمة' },
  ]);
  assert.ok(exported.startsWith('\uFEFFرقم الطلب,العميل,الجوال'));
  assert.ok(exported.includes("'=HYPERLINK"));
  assert.ok(exported.includes('مكة'));
  assert.ok(exported.includes('"ملاحظة, مهمة"'));
  assert.ok(exported.endsWith('\r\n'));
});

test('staff conflicts detect overlaps and ignore cancelled or adjacent work', () => {
  const conflicts = detectStaffAssignmentConflicts([
    ...orders,
    {
      id: 'o6',
      city: 'makkah',
      status: 'confirmed',
      eventDate: '2026-12-26',
      startTime: '22:00',
      endTime: '23:30',
      assignedStaffIds: ['s1'],
    },
    {
      id: 'o7',
      city: 'makkah',
      status: 'confirmed',
      eventDate: '2026-12-26',
      startTime: '23:00',
      endTime: '23:45',
      assignedStaffIds: ['s2'],
    },
  ]);
  // s1: o1 (18–23) vs o6 (22–23:30); cancelled o4 ignored.
  // s2: o1 ends 23:00 and o7 starts 23:00, so no clash.
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].staffId, 's1');
  assert.deepEqual([conflicts[0].first.orderId, conflicts[0].second.orderId], ['o1', 'o6']);
  assert.equal(conflicts[0].overlapMinutes, 60);
});

test('staff conflicts honour buffer, midnight crossing, and Arabic times', () => {
  const buffered = detectStaffAssignmentConflicts(
    [
      { staffId: 's1', orderId: 'a', eventDate: '2026-12-26', startTime: '18:00', endTime: '20:00' },
      { staffId: 's1', orderId: 'b', eventDate: '2026-12-26', startTime: '20:30', endTime: '22:00' },
    ],
    { bufferMinutes: 45 },
  );
  assert.equal(buffered.length, 1);
  assert.deepEqual([buffered[0].overlapMinutes, buffered[0].gapMinutes], [0, 30]);

  const overnight = detectStaffAssignmentConflicts([
    { staffId: 's1', orderId: 'a', eventDate: '2026-12-26', startTime: '22:00', endTime: '01:00' },
    { staffId: 's1', orderId: 'b', eventDate: '2026-12-27', startTime: '00:30', endTime: '02:00' },
  ]);
  assert.equal(overnight.length, 1);
  assert.equal(overnight[0].overlapMinutes, 30);
  assert.equal(overnight[0].first.crossesMidnight, true);
  assert.equal(overnight[0].first.endTime, '25:00');

  const arabicTime = checkStaffAssignmentConflicts(
    { staffId: 's1', orderId: 'candidate', eventDate: '2026-12-26', startTime: '٧:٠٠ م', durationHours: 2 },
    [{ staffId: 's1', orderId: 'existing', eventDate: '2026-12-26', startTime: '20:00', endTime: '22:00' }],
  );
  assert.equal(arabicTime.length, 1);
  assert.equal(arabicTime[0].overlapMinutes, 60);

  // Same order listed twice for the same person is not a conflict.
  assert.deepEqual(
    detectStaffAssignmentConflicts([
      { id: 'same', eventDate: '2026-12-26', startTime: '18:00', endTime: '20:00', assignedStaffIds: ['s1', 's1'] },
      { id: 'same', eventDate: '2026-12-26', startTime: '18:00', endTime: '20:00', assignedStaffIds: ['s1'] },
    ]),
    [],
  );
});

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Bell } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminFetchPackageOrders,
  fetchAllBankTransfers,
  fetchAllBookings,
  formatPrice,
  getTodayIsoDate,
  markNotificationRead,
} from '../../lib/storeApi';
import type { BankTransferRecord, Booking, PackageOrderRecord } from '../../types/ertah';
import { buildFinancialReport, filterAdminOrders, ordersToCsv, summarizeDailyOperations } from '../../lib/adminOps';

export const AdminDashboardPage: React.FC = () => {
  const { packages, services, notifications } = useApp();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [packageOrders, setPackageOrders] = useState<PackageOrderRecord[]>([]);
  const [transfers, setTransfers] = useState<BankTransferRecord[]>([]);
  const [opsQuery, setOpsQuery] = useState('');
  const [opsCity, setOpsCity] = useState('');
  const [opsStatus, setOpsStatus] = useState('');

  const loadData = useCallback(async () => {
    try {
      const [b, t, po] = await Promise.all([
        fetchAllBookings(),
        fetchAllBankTransfers(),
        adminFetchPackageOrders().catch(() => [] as PackageOrderRecord[]),
      ]);
      setBookings(b);
      setTransfers(t);
      setPackageOrders(po);
    } catch (err) {
      console.error('Admin dashboard load error:', err);
    }
  }, []);

  useEffect(() => {
    void loadData();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-dashboard-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'package_orders' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bank_transfers' }, () => {
          void loadData();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadData]);

  const today = getTodayIsoDate();

  const stats = useMemo(() => {
    const todayOrders =
      bookings.filter((b) => b.eventDate === today).length +
      packageOrders.filter((o) => (o.createdAt || '').slice(0, 10) === today).length;
    const upcoming =
      bookings.filter(
        (b) => b.eventDate >= today && b.status !== 'cancelled' && b.status !== 'completed'
      ).length +
      packageOrders.filter(
        (o) => o.eventDate >= today && o.status !== 'cancelled' && o.status !== 'rejected' && o.status !== 'completed'
      ).length;
    const newBookings =
      bookings.filter((b) => b.status === 'new').length +
      packageOrders.filter((o) => o.status === 'new_pending_review').length;
    const confirmed =
      bookings.filter((b) => b.status === 'confirmed').length +
      packageOrders.filter((o) => o.status === 'approved').length;
    const completed =
      bookings.filter((b) => b.status === 'completed').length +
      packageOrders.filter((o) => o.status === 'completed').length;
    const cancelled =
      bookings.filter((b) => b.status === 'cancelled').length +
      packageOrders.filter((o) => o.status === 'cancelled' || o.status === 'rejected').length;

    const totalRevenue =
      bookings
        .filter((b) => b.status !== 'cancelled')
        .reduce((sum, b) => sum + Number(b.paidAmount || 0), 0) +
      packageOrders
        .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
        .reduce((sum, o) => sum + Number(o.paidAmount || 0), 0);

    const unpaidAmount =
      bookings
        .filter((b) => b.status !== 'cancelled')
        .reduce((sum, b) => sum + Number(b.remainingAmount ?? b.totalAmount ?? 0), 0) +
      packageOrders
        .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
        .reduce((sum, o) => sum + Number(o.remainingAmount || 0), 0);

    const pendingTransfers =
      transfers.filter((t) => t.status === 'pending_verification').length +
      packageOrders.filter(
        (o) => o.paymentMethod === 'bank_transfer' && o.paymentStatus === 'pending_verification'
      ).length;
    const makkahCount =
      bookings.filter((b) => b.city === 'makkah').length +
      packageOrders.filter((o) => o.city === 'makkah').length;
    const jeddahCount =
      bookings.filter((b) => b.city === 'jeddah').length +
      packageOrders.filter((o) => o.city === 'jeddah').length;

    return {
      total: bookings.length + packageOrders.length,
      todayOrders,
      upcoming,
      newBookings,
      confirmed,
      completed,
      cancelled,
      totalRevenue,
      unpaidAmount,
      pendingTransfers,
      makkahCount,
      jeddahCount,
    };
  }, [bookings, packageOrders, transfers, today]);

  const cityChartData = useMemo(
    () => [
      {
        name: 'مكة المكرمة',
        الحجوزات: stats.makkahCount,
        الإيرادات:
          bookings
            .filter((b) => b.city === 'makkah' && b.status !== 'cancelled')
            .reduce((s, b) => s + Number(b.paidAmount || 0), 0) +
          packageOrders
            .filter((o) => o.city === 'makkah' && o.status !== 'cancelled' && o.status !== 'rejected')
            .reduce((s, o) => s + Number(o.paidAmount || 0), 0),
      },
      {
        name: 'جدة',
        الحجوزات: stats.jeddahCount,
        الإيرادات:
          bookings
            .filter((b) => b.city === 'jeddah' && b.status !== 'cancelled')
            .reduce((s, b) => s + Number(b.paidAmount || 0), 0) +
          packageOrders
            .filter((o) => o.city === 'jeddah' && o.status !== 'cancelled' && o.status !== 'rejected')
            .reduce((s, o) => s + Number(o.paidAmount || 0), 0),
      },
    ],
    [bookings, packageOrders, stats.makkahCount, stats.jeddahCount]
  );

  const allOpsOrders = useMemo(() => [
    ...bookings.map((b) => ({ ...b, reference: b.referenceNumber, items: b.itemsSummary })),
    ...packageOrders.map((o) => ({ ...o, reference: o.orderNumber, items: [
      ...(o.packageName ? [{ itemType: 'package', refId: o.packageId, name: o.packageName, quantity: o.packageQuantity, lineTotal: (o.packagePrice || 0) * o.packageQuantity }] : []),
      ...(o.servicesItems || []).map((i) => ({ itemType: 'service', refId: i.id, name: i.name, quantity: i.quantity, lineTotal: i.lineTotal })),
    ] })),
  ], [bookings, packageOrders]);
  const filteredOps = useMemo(() => filterAdminOrders(allOpsOrders as never, {
    query: opsQuery, city: opsCity || undefined, status: opsStatus || undefined,
  }), [allOpsOrders, opsQuery, opsCity, opsStatus]);
  const dailyOps = useMemo(() => summarizeDailyOperations(allOpsOrders as never, { date: today }), [allOpsOrders, today]);
  const financial = useMemo(() => buildFinancialReport(filteredOps as never), [filteredOps]);
  const exportCsv = () => {
    const csv = ordersToCsv(filteredOps as never);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `ertah-orders-${today}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const unpricedPackages = packages.filter((p) => !p.isActive || p.price === null || p.price <= 0).length;
  const unpricedServices = services.filter((s) => !s.isActive || s.price === null || s.price <= 0).length;

  return (
    <div className="space-y-8">
      <div className="admin-hero flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <div>
          <p className="text-[11px] font-bold tracking-[.25em] text-[#D4AF63] mb-2">ERTAH · لوحة القيادة</p>
          <h1 className="text-2xl sm:text-[2rem] font-extrabold">ملخص الأداء والعمليات</h1>
          <p className="text-sm text-[#D8CCE9] mt-2 leading-relaxed">
            متابعة حية لجميع الطلبات والحجوزات والمدفوعات وإحصائيات مكة المكرمة وجدة.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/admin/orders"
            className="admin-btn-gold"
          >
            الطلبات الجديدة
          </Link>
          <Link
            to="/admin/email-settings"
            className="admin-btn-ghost"
          >
            إعدادات البريد
          </Link>
        </div>
      </div>

      {(unpricedPackages > 0 || unpricedServices > 0) && (
        <div className="rounded-2xl bg-[#FAF6EC] border border-[#C49A45]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#A67F31] shrink-0 mt-0.5" />
            <div className="text-sm text-[#3A2E4D]">
              <strong>تنبيه التسعير والتفعيل:</strong> يوجد حالياً{' '}
              <span className="tabular-nums font-bold">{unpricedPackages}</span> باقات و{' '}
              <span className="tabular-nums font-bold">{unpricedServices}</span> خدمات غير مسعرة أو غير مفعلة. لن تظهر للعملاء كمتاحة للحجز الإلكتروني حتى إدخال أسعارها وتفعيلها.
            </div>
          </div>
          <div className="flex gap-2 shrink-0">
            <Link
              to="/admin/packages"
              className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-semibold whitespace-nowrap"
            >
              تسعير الباقات
            </Link>
            <Link
              to="/admin/services"
              className="px-4 py-2 rounded-xl bg-white border border-[#D4C2EB] text-[#1E162B] text-xs font-semibold whitespace-nowrap"
            >
              تسعير الخدمات
            </Link>
          </div>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        {[
          { label: 'إجمالي الطلبات', value: stats.total },
          { label: 'طلبات بتاريخ اليوم', value: stats.todayOrders },
          { label: 'الحجوزات القادمة', value: stats.upcoming },
          { label: 'حجوزات جديدة', value: stats.newBookings },
          { label: 'حجوزات مؤكدة', value: stats.confirmed },
          { label: 'حجوزات مكتملة', value: stats.completed },
          { label: 'حجوزات ملغاة', value: stats.cancelled },
          { label: 'تحويلات بنكية معلقة', value: stats.pendingTransfers },
          { label: 'إجمالي الإيرادات المسجلة', value: formatPrice(stats.totalRevenue) },
          { label: 'المبالغ غير المدفوعة', value: formatPrice(stats.unpaidAmount) },
          { label: 'حجوزات مكة المكرمة', value: stats.makkahCount },
          { label: 'حجوزات جدة', value: stats.jeddahCount },
        ].map((kpi, idx) => (
          <div key={idx} className="admin-kpi space-y-1.5">
            <span className="text-xs font-semibold text-[#6E6282] block">{kpi.label}</span>
            <span className="text-[1.45rem] leading-tight font-extrabold text-[#1E162B] tabular-nums block">{kpi.value}</span>
          </div>
        ))}
      </div>

      <section className="admin-card p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-[#1E162B]">تشغيل اليوم والتقارير المالية</h2>
          <button type="button" onClick={exportCsv} className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-xs font-bold">تصدير CSV</button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-2xl bg-gradient-to-b from-[#FAF7FE] to-white border border-[#F0E7FA] p-4">مناسبات اليوم<br /><strong className="text-lg tabular-nums">{dailyOps.activeOrders}</strong></div>
          <div className="rounded-2xl bg-gradient-to-b from-[#FAF7FE] to-white border border-[#F0E7FA] p-4">طلبات جديدة اليوم<br /><strong className="text-lg tabular-nums">{dailyOps.createdOrders}</strong></div>
          <div className="rounded-2xl bg-gradient-to-b from-[#FAF7FE] to-white border border-[#F0E7FA] p-4">بانتظار التحقق<br /><strong className="text-lg tabular-nums">{dailyOps.needsAttention.pendingVerificationOrderIds.length}</strong></div>
          <div className="rounded-2xl bg-gradient-to-b from-[#FAF7FE] to-white border border-[#F0E7FA] p-4">متبقي اليوم<br /><strong className="text-lg tabular-nums">{formatPrice(dailyOps.remainingAmount)}</strong></div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input value={opsQuery} onChange={(e) => setOpsQuery(e.target.value)} placeholder="بحث برقم الطلب أو العميل أو الجوال" className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm" />
          <select value={opsCity} onChange={(e) => setOpsCity(e.target.value)} className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white">
            <option value="">كل المدن</option><option value="makkah">مكة المكرمة</option><option value="jeddah">جدة</option>
          </select>
          <select value={opsStatus} onChange={(e) => setOpsStatus(e.target.value)} className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white">
            <option value="">كل الحالات</option>
            {[...new Set(allOpsOrders.map((o) => o.status))].map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        </div>
        <p className="text-xs text-[#6E6282]">النتائج: {filteredOps.length} · إجمالي: {formatPrice(financial.grossAmount)} · مدفوع: {formatPrice(financial.paidAmount)} · متبقي: {formatPrice(financial.remainingAmount)} · متوسط الطلب: {formatPrice(financial.averageOrderValue)}</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          {([['حسب المدينة', financial.byCity], ['حسب الباقة', financial.byPackage], ['حسب الخدمة', financial.byService]] as const).map(([title, rows]) => (
            <div key={title}><h3 className="font-bold mb-2">{title}</h3>
              {rows.slice(0, 8).map((r) => <div key={r.key} className="flex justify-between border-b border-[#F4EFF9] py-1"><span>{r.label} ({r.orderCount})</span><strong className="tabular-nums">{formatPrice(r.grossAmount)}</strong></div>)}
              {rows.length === 0 && <p className="text-[#6E6282]">لا بيانات</p>}
            </div>
          ))}
        </div>
      </section>

      {/* Charts + Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 admin-card p-6 space-y-4">
          <h2 className="text-base font-bold text-[#1E162B]">توزيع الحجوزات حسب المدينة</h2>
          <div className="h-64 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={cityChartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#F4EFF9" />
                <XAxis dataKey="name" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="الحجوزات" fill="#6D4C9E" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-5 admin-card p-6 space-y-4">
          <h2 className="text-base font-bold text-[#1E162B] flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#A67F31]" />
            <span>إشعارات الإدارة المباشرة</span>
          </h2>
          {notifications.length === 0 ? (
            <p className="text-sm text-[#6E6282]">لا توجد إشعارات حالياً.</p>
          ) : (
            <div className="space-y-2.5 max-h-64 overflow-y-auto">
              {notifications.slice(0, 15).map((n) => (
                <div
                  key={n.id}
                  onClick={() => void markNotificationRead(n.id)}
                  className={`p-3 rounded-xl border cursor-pointer ${
                    n.isRead
                      ? 'bg-[#FCFBFD] border-[#F4EFF9]'
                      : 'bg-[#F4EFF9]/80 border-[#D4C2EB]'
                  }`}
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-xs font-bold text-[#1E162B]">{n.title}</span>
                    {!n.isRead && <span className="text-[10px] font-semibold text-[#6D4C9E]">جديد</span>}
                  </div>
                  <p className="text-xs text-[#5A4E6E] mt-1">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

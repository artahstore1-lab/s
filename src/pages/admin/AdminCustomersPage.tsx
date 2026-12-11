import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminFetchPackageOrders,
  fetchAllBookings,
  fetchAllProfiles,
  formatPrice,
} from '../../lib/storeApi';
import { CITY_LABELS, type Booking, type CustomerProfile, type PackageOrderRecord } from '../../types/ertah';

interface CrmCustomerRow {
  id: string;
  userId?: string | null;
  fullName: string;
  phone: string;
  email: string;
  city: string;
  ordersCount: number;
}

export const AdminCustomersPage: React.FC = () => {
  const [profiles, setProfiles] = useState<CustomerProfile[]>([]);
  const [crmCustomers, setCrmCustomers] = useState<CrmCustomerRow[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [packageOrders, setPackageOrders] = useState<PackageOrderRecord[]>([]);
  const [search, setSearch] = useState('');

  const loadData = useCallback(async () => {
    try {
      const supabase = await initSupabaseClient();
      const [p, b, po, custRes] = await Promise.all([
        fetchAllProfiles(),
        fetchAllBookings(),
        adminFetchPackageOrders().catch(() => [] as PackageOrderRecord[]),
        supabase
          ? supabase.from('customers').select('*').order('last_order_at', { ascending: false })
          : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      ]);
      setProfiles(p);
      setBookings(b);
      setPackageOrders(po);
      setCrmCustomers(
        (custRes.data || []).map((c: Record<string, unknown>) => ({
          id: String(c.id || ''),
          userId: c.user_id ? String(c.user_id) : null,
          fullName: String(c.full_name || 'عميل ارتاح'),
          phone: String(c.phone || ''),
          email: String(c.email || ''),
          city: String(c.city || ''),
          ordersCount: Number(c.orders_count || 1),
        }))
      );
    } catch (err) {
      console.error('Admin customers load error:', err);
    }
  }, []);

  useEffect(() => {
    void loadData();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-customers-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'customers' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'package_orders' }, () => {
          void loadData();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadData]);

  const rows = useMemo(() => {
    const profileMap = new Map(
      profiles.map((p) => {
        const custBookings = bookings.filter((b) => b.userId === p.uid);
        const custOrders = packageOrders.filter(
          (o) => o.userId === p.uid || (p.phone && o.customerPhone === p.phone)
        );
        const paid =
          custBookings
            .filter((b) => b.paymentStatus === 'paid' && b.status !== 'cancelled')
            .reduce((s, b) => s + b.totalAmount, 0) +
          custOrders
            .filter((o) => o.paymentStatus === 'paid' && o.status !== 'cancelled' && o.status !== 'rejected')
            .reduce((s, o) => s + (o.totalAmount || 0), 0);
        const unpaid =
          custBookings
            .filter((b) => b.paymentStatus !== 'paid' && b.status !== 'cancelled')
            .reduce((s, b) => s + b.totalAmount, 0) +
          custOrders
            .filter((o) => o.paymentStatus !== 'paid' && o.status !== 'cancelled' && o.status !== 'rejected')
            .reduce((s, o) => s + (o.totalAmount || 0), 0);

        return [
          p.uid,
          {
            key: p.uid,
            fullName: p.fullName,
            email: p.email || '',
            phone: p.phone || '',
            city: p.city || '',
            bookingCount: custBookings.length + custOrders.length,
            paid,
            unpaid,
          },
        ] as const;
      })
    );

    const existingPhones = new Set(
      profiles.map((p) => (p.phone || '').replace(/\D/g, '')).filter(Boolean)
    );

    const guestRows = crmCustomers
      .filter((c) => {
        if (c.userId && profileMap.has(c.userId)) return false;
        const digits = c.phone.replace(/\D/g, '');
        return !digits || !existingPhones.has(digits);
      })
      .map((c) => {
        const custOrders = packageOrders.filter(
          (o) => o.customerPhone.replace(/\D/g, '') === c.phone.replace(/\D/g, '')
        );
        const paid = custOrders
          .filter((o) => o.paymentStatus === 'paid' && o.status !== 'cancelled' && o.status !== 'rejected')
          .reduce((s, o) => s + (o.totalAmount || 0), 0);
        const unpaid = custOrders
          .filter((o) => o.paymentStatus !== 'paid' && o.status !== 'cancelled' && o.status !== 'rejected')
          .reduce((s, o) => s + (o.totalAmount || 0), 0);

        return {
          key: c.id,
          fullName: c.fullName,
          email: c.email,
          phone: c.phone,
          city: c.city,
          bookingCount: Math.max(c.ordersCount, custOrders.length),
          paid,
          unpaid,
        };
      });

    return [...Array.from(profileMap.values()), ...guestRows].filter((r) => {
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        r.fullName.toLowerCase().includes(q) ||
        (r.phone || '').includes(q) ||
        (r.email || '').toLowerCase().includes(q)
      );
    });
  }, [profiles, crmCustomers, bookings, packageOrders, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#1E162B]">إدارة العملاء</h1>
          <p className="text-sm text-[#5A4E6E]">
            سجل العملاء وبيانات التواصل وعدد الطلبات والمبالغ المدفوعة والمستحقة.
          </p>
        </div>
        <input
          type="text"
          placeholder="بحث بالاسم أو الجوال أو البريد..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="px-3.5 py-2 rounded-xl border border-[#D4C2EB] text-sm w-full sm:w-72"
        />
      </div>

      <div className="bg-white rounded-2xl border border-[#E9DFF5] overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead className="bg-[#FCFBFD] border-b border-[#E9DFF5] text-xs text-[#6E6282]">
            <tr>
              <th className="py-3 px-4">العميل</th>
              <th className="py-3 px-4">الجوال</th>
              <th className="py-3 px-4">المدينة</th>
              <th className="py-3 px-4">عدد الطلبات</th>
              <th className="py-3 px-4">المدفوع</th>
              <th className="py-3 px-4">المستحق</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#F4EFF9]">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-[#6E6282]">
                  لا يوجد عملاء مسجلون بعد.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-[#1E162B]">{r.fullName}</div>
                    <div className="text-xs text-[#6E6282]" dir="ltr">
                      {r.email || '—'}
                    </div>
                  </td>
                  <td className="py-3 px-4" dir="ltr">
                    {r.phone || '—'}
                  </td>
                  <td className="py-3 px-4">
                    {r.city === 'makkah' || r.city === 'jeddah' ? CITY_LABELS[r.city] : '—'}
                  </td>
                  <td className="py-3 px-4 font-bold tabular-nums">{r.bookingCount}</td>
                  <td className="py-3 px-4 font-semibold text-emerald-700 tabular-nums">
                    {formatPrice(r.paid)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-[#A67F31] tabular-nums">
                    {formatPrice(r.unpaid)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

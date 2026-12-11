import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { initSupabaseClient } from '../../lib/supabase';
import {
  adminDeleteStaff,
  adminSaveAvailability,
  adminSaveStaff,
  fetchAllBookings,
  fetchAllStaff,
  generateId,
  getTodayIsoDate,
} from '../../lib/storeApi';
import {
  BOOKING_STATUS_LABELS,
  CITY_LABELS,
  TIME_SLOTS,
  type Booking,
  type CityCode,
  type StaffMember,
} from '../../types/ertah';

export const AdminCalendarPage: React.FC = () => {
  const { availability, user, refreshCatalog, showToast } = useApp();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);

  const [viewMode, setViewMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [selectedCity, setSelectedCity] = useState<CityCode>('jeddah');
  const [selectedDate, setSelectedDate] = useState(getTodayIsoDate());
  const [blockedSlots, setBlockedSlots] = useState<string[]>([]);
  const [isDayBlocked, setIsDayBlocked] = useState(false);
  const [maxPerSlot, setMaxPerSlot] = useState(1);

  const [newStaffName, setNewStaffName] = useState('');
  const [newStaffRole, setNewStaffRole] = useState('مفتشة بوابة');
  const [newStaffCity, setNewStaffCity] = useState<CityCode | 'both'>('both');

  const loadData = useCallback(async () => {
    try {
      const [b, s] = await Promise.all([fetchAllBookings(), fetchAllStaff()]);
      setBookings(b);
      setStaff(s);
    } catch (err) {
      console.error('Admin calendar load error:', err);
    }
  }, []);

  useEffect(() => {
    void loadData();
    let cleanup: (() => void) | null = null;
    void (async () => {
      const supabase = await initSupabaseClient();
      if (!supabase) return;
      const channel = supabase
        .channel('admin-calendar-live')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
          void loadData();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'staff' }, () => {
          void loadData();
        })
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    })();
    return () => cleanup?.();
  }, [loadData]);

  const currentAvail = useMemo(() => {
    return availability.find((a) => a.city === selectedCity && a.date === selectedDate) || null;
  }, [availability, selectedCity, selectedDate]);

  useEffect(() => {
    if (currentAvail) {
      setBlockedSlots(currentAvail.blockedSlots || []);
      setIsDayBlocked(currentAvail.isBlocked);
      setMaxPerSlot(currentAvail.maxBookingsPerSlot || 1);
    } else {
      setBlockedSlots([]);
      setIsDayBlocked(false);
      setMaxPerSlot(1);
    }
  }, [currentAvail]);

  const visibleBookings = useMemo(() => {
    const base = new Date(selectedDate + 'T00:00:00');
    return bookings.filter((b) => {
      if (!b.eventDate) return false;
      if (viewMode === 'daily') return b.eventDate === selectedDate;
      const d = new Date(b.eventDate + 'T00:00:00');
      if (viewMode === 'weekly') {
        const diff = (d.getTime() - base.getTime()) / (1000 * 60 * 60 * 24);
        return diff >= 0 && diff < 7;
      }
      return b.eventDate.slice(0, 7) === selectedDate.slice(0, 7);
    });
  }, [bookings, selectedDate, viewMode]);

  const handleSaveAvailability = async () => {
    if (!user) return;
    await adminSaveAvailability(
      {
        id: `${selectedCity}_${selectedDate}`,
        date: selectedDate,
        city: selectedCity,
        isBlocked: isDayBlocked,
        blockedSlots,
        bookedSlots: currentAvail?.bookedSlots || [],
        maxBookingsPerSlot: Number(maxPerSlot) || 1,
      },
      user.uid,
      user.email || 'admin'
    );
    await refreshCatalog();
    showToast('تم تحديث جدول التوفر والأوقات');
  };

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !newStaffName.trim()) return;
    await adminSaveStaff(
      {
        id: generateId('staff'),
        name: newStaffName.trim(),
        role: newStaffRole.trim(),
        city: newStaffCity,
        isActive: true,
      },
      true,
      user.uid,
      user.email || 'admin'
    );
    await loadData();
    setNewStaffName('');
    showToast('تمت إضافة الموظفة إلى جدول الموارد');
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-[#1E162B]">إدارة جدول العمل والتوفر والموارد</h1>
        <p className="text-sm text-[#5A4E6E]">
          تحديد الأيام والأوقات المتاحة للحجز، متابعة الحجوزات اليومية والأسبوعية والشهرية، وإدارة فريق العمل.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Availability Editor */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-5">
          <h2 className="text-base font-bold text-[#1E162B]">إعداد التوفر حسب المدينة والتاريخ</h2>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">المدينة</label>
              <select
                value={selectedCity}
                onChange={(e) => setSelectedCity(e.target.value as CityCode)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
              >
                <option value="makkah">مكة المكرمة</option>
                <option value="jeddah">جدة</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">التاريخ</label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
              />
            </div>
          </div>

          <div className="flex items-center justify-between bg-[#FCFBFD] border border-[#E9DFF5] rounded-xl p-3">
            <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={isDayBlocked}
                onChange={(e) => setIsDayBlocked(e.target.checked)}
              />
              <span>إغلاق هذا اليوم بالكامل</span>
            </label>
            <div className="flex items-center gap-2 text-xs">
              <span>الحد الأقصى لكل وقت:</span>
              <input
                type="number"
                min={1}
                max={10}
                value={maxPerSlot}
                onChange={(e) => setMaxPerSlot(Number(e.target.value))}
                className="w-14 px-2 py-1 rounded-lg border border-[#D4C2EB] text-center tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#1E162B]">
              اضغطي على الوقت لإغلاقه أو فتحه ({CITY_LABELS[selectedCity]}):
            </p>
            <div className="grid grid-cols-4 gap-2">
              {TIME_SLOTS.map((slot) => {
                const blocked = blockedSlots.includes(slot);
                const bookedCount = (currentAvail?.bookedSlots || []).filter((s) => s === slot).length;
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() =>
                      setBlockedSlots((prev) =>
                        blocked ? prev.filter((x) => x !== slot) : [...prev, slot]
                      )
                    }
                    className={`py-2 px-2 rounded-xl border text-xs font-semibold tabular-nums ${
                      blocked
                        ? 'bg-red-50 border-red-300 text-red-700'
                        : bookedCount > 0
                          ? 'bg-[#FAF6EC] border-[#C49A45] text-[#1E162B]'
                          : 'bg-white border-[#D4C2EB] text-[#1E162B]'
                    }`}
                  >
                    {slot}
                    {bookedCount > 0 && <span className="block text-[10px]">محجوز ({bookedCount})</span>}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSaveAvailability()}
            className="w-full py-2.5 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold hover:bg-[#5B3A8C]"
          >
            حفظ إعدادات التوفر
          </button>
        </section>

        {/* Calendar Schedule View */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-[#1E162B]">جدول الحجوزات</h2>
            <div className="flex gap-1 p-1 bg-[#F4EFF9] rounded-xl">
              {[
                { id: 'daily', label: 'يومي' },
                { id: 'weekly', label: 'أسبوعي' },
                { id: 'monthly', label: 'شهري' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setViewMode(m.id as typeof viewMode)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    viewMode === m.id ? 'bg-white text-[#1E162B] shadow-sm' : 'text-[#5A4E6E]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {visibleBookings.length === 0 ? (
            <p className="text-sm text-[#6E6282] py-8 text-center">
              لا توجد حجوزات في النطاق الزمني المحدد.
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleBookings.map((b) => (
                <div
                  key={b.id}
                  className="p-3.5 rounded-xl border border-[#E9DFF5] flex items-center justify-between text-sm"
                >
                  <div>
                    <div className="font-bold text-[#1E162B]">
                      {b.hallName} · {CITY_LABELS[b.city]}
                    </div>
                    <div className="text-xs text-[#5A4E6E] tabular-nums">
                      {b.eventDate} ({b.startTime}) · {b.customerName}
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-[#6D4C9E]">
                    {BOOKING_STATUS_LABELS[b.status]}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Staff / Resources Management */}
      <section className="bg-white rounded-2xl border border-[#E9DFF5] p-6 space-y-4">
        <h2 className="text-base font-bold text-[#1E162B]">الموظفات والموارد الميدانية</h2>
        <form onSubmit={handleAddStaff} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            required
            placeholder="اسم الموظفة / المشرفة"
            value={newStaffName}
            onChange={(e) => setNewStaffName(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
          />
          <input
            type="text"
            required
            placeholder="الدور (مثال: مفتشة / وصيفة)"
            value={newStaffRole}
            onChange={(e) => setNewStaffRole(e.target.value)}
            className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm"
          />
          <select
            value={newStaffCity}
            onChange={(e) => setNewStaffCity(e.target.value as CityCode | 'both')}
            className="px-3 py-2 rounded-xl border border-[#D4C2EB] text-sm bg-white"
          >
            <option value="both">مكة وجدة</option>
            <option value="makkah">مكة المكرمة</option>
            <option value="jeddah">جدة</option>
          </select>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-[#6D4C9E] text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة موظفة</span>
          </button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
          {staff.map((m) => (
            <div
              key={m.id}
              className="p-3.5 rounded-xl border border-[#E9DFF5] flex items-center justify-between text-sm"
            >
              <div>
                <p className="font-bold text-[#1E162B]">{m.name}</p>
                <p className="text-xs text-[#5A4E6E]">
                  {m.role} ·{' '}
                  {m.city === 'both' ? 'مكة وجدة' : CITY_LABELS[m.city]}
                </p>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (user) {
                    await adminDeleteStaff(m.id, user.uid, user.email || 'admin');
                    await loadData();
                  }
                }}
                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

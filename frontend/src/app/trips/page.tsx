'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Fuel, Trash2 } from 'lucide-react';
import { useData } from '@/components/DataProvider';
import { useAuth } from '@/components/AuthProvider';
import { PageTitle, card, inputCls, labelCls } from '@/components/ui';
import { api } from '@/lib/api';
import { dayOffset, fmtDate } from '@/lib/date';
import type { FleetSummary, Trip } from '@/lib/types';

const nf = (n: number) => n.toLocaleString('vi-VN');
const vnd = (n: number) => `${nf(Math.round(n))} đ`;
const empty = () => ({ weaponCode: '', date: dayOffset(0), driver: '', purpose: '', km: '', fuelLiters: '', fuelPrice: '', note: '' });

export default function TripsPage() {
  return (
    <Suspense fallback={null}>
      <Trips />
    </Suspense>
  );
}

function Trips() {
  const params = useSearchParams();
  const { weapons, busy, run, setFlash, reload } = useData();
  const { isAdmin } = useAuth();
  const [form, setForm] = useState(empty);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [summary, setSummary] = useState<FleetSummary | null>(null);
  const [from, setFrom] = useState(dayOffset(-30));
  const [to, setTo] = useState(dayOffset(0));

  useEffect(() => {
    const w = params.get('weapon');
    if (w) setForm((f) => ({ ...f, weaponCode: w }));
  }, [params]);

  const load = useCallback(async () => {
    try {
      const [t, s] = await Promise.all([api.trips({ from, to, limit: 100 }), api.tripSummary({ from, to })]);
      setTrips(t);
      setSummary(s);
    } catch (e) {
      setFlash({ kind: 'error', text: (e as Error).message });
    }
  }, [from, to, setFlash]);
  useEffect(() => {
    load();
  }, [load]);

  const w = useMemo(() => weapons.find((x) => x.code === form.weaponCode), [weapons, form.weaponCode]);
  const km = Number(form.km);
  const price = Number(form.fuelPrice) || 0;
  const actual = form.fuelLiters !== '' && Number(form.fuelLiters) > 0;
  const liters = actual ? Number(form.fuelLiters) : km > 0 && w?.fuelRate ? Math.round(((km * w.fuelRate) / 100) * 10) / 10 : 0;

  const submit = async () => {
    if (!form.weaponCode || !form.driver.trim() || !(km > 0)) {
      setFlash({ kind: 'error', text: 'Chọn xe, nhập người lái và quãng đường (km) lớn hơn 0.' });
      return;
    }
    const r = await run(
      () =>
        api.createTrip({
          weaponCode: form.weaponCode, date: form.date, driver: form.driver, purpose: form.purpose, note: form.note,
          km, fuelLiters: form.fuelLiters === '' ? '' : Number(form.fuelLiters), fuelPrice: form.fuelPrice === '' ? '' : Number(form.fuelPrice),
        }),
      (t) => `Đã ghi chuyến ${t.weaponCode}: ${nf(t.km)} km, ${nf(t.fuelLiters)} lít ${t.fuelActual ? '(thực đổ)' : '(ước tính)'}.`,
    );
    if (r) {
      setForm({ ...empty(), weaponCode: form.weaponCode, fuelPrice: form.fuelPrice });
      load();
    }
  };

  const remove = async (t: Trip) => {
    if (!confirm(`Xoá chuyến ${t.weaponCode} ngày ${fmtDate(t.date)} (${nf(t.km)} km)? Số km đồng hồ sẽ được trừ lại.`)) return;
    const r = await run(() => api.deleteTrip(t.id).then(() => true), () => 'Đã xoá chuyến.');
    if (r) {
      load();
      reload();
    }
  };

  const tot = summary?.totals;
  return (
    <section>
      <PageTitle title="Chạy xe - Nhiên liệu" sub="Nhập quãng đường xe chạy, hệ thống tự ước lượng số dầu theo mức tiêu hao của xe; có số lít thực đổ thì nhập vào để thay thế." />

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={`${card} mt-4 grid gap-3 p-4 md:grid-cols-3`}
      >
        <label className={`${labelCls} md:col-span-2`}>
          Xe
          <select value={form.weaponCode} onChange={(e) => setForm({ ...form, weaponCode: e.target.value })} className={inputCls}>
            <option value="">— Chọn xe —</option>
            {weapons.map((x) => (
              <option key={x.id} value={x.code}>
                {x.name} • {x.serial} • {x.code}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Ngày chạy
          <input type="date" value={form.date} max={dayOffset(0)} onChange={(e) => setForm({ ...form, date: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Người lái
          <input value={form.driver} onChange={(e) => setForm({ ...form, driver: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Nhiệm vụ / mục đích
          <input value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} placeholder="Đưa đón cán bộ, vận chuyển…" className={inputCls} />
        </label>
        <label className={labelCls}>
          Quãng đường (km)
          <input type="number" min={0} step="any" value={form.km} onChange={(e) => setForm({ ...form, km: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Số lít thực đổ <span className="font-normal text-[var(--muted)]">(không bắt buộc)</span>
          <input type="number" min={0} step="any" value={form.fuelLiters} onChange={(e) => setForm({ ...form, fuelLiters: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Giá nhiên liệu (đồng/lít) <span className="font-normal text-[var(--muted)]">(để tính tiền)</span>
          <input type="number" min={0} step={100} value={form.fuelPrice} onChange={(e) => setForm({ ...form, fuelPrice: e.target.value })} placeholder="21000" className={inputCls} />
        </label>
        <div className="flex items-center gap-2 rounded-xl bg-[var(--green-soft)] p-3 text-sm font-bold">
          <Fuel size={20} />
          <span>
            {km > 0 && w ? (
              <>
                {actual ? 'Thực đổ' : 'Ước lượng'}: {nf(liters)} lít
                {price > 0 && ` ≈ ${vnd(liters * price)}`}
                {!actual && !w.fuelRate && <span className="block text-xs font-normal text-[var(--red)]">Xe chưa có mức tiêu hao — vào “Sửa thông tin” để nhập (lít/100km).</span>}
                {!actual && !!w.fuelRate && <span className="block text-xs font-normal">{nf(km)} km × {w.fuelRate} lít/100km</span>}
              </>
            ) : (
              'Nhập xe và số km để xem ước lượng dầu'
            )}
          </span>
        </div>
        <label className={`${labelCls} md:col-span-3`}>
          Ghi chú
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={inputCls} />
        </label>
        <button disabled={busy} type="submit" className="rounded-xl bg-[var(--green)] px-5 py-3 font-bold text-white disabled:opacity-50 md:col-span-3">
          Lưu chuyến chạy
        </button>
      </form>

      <div className={`${card} mt-4 p-4`}>
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="mr-auto font-display text-lg font-bold uppercase">Tổng hợp tự động</h2>
          <label className="text-xs font-bold">
            Từ
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="ml-1 rounded-lg border p-1.5" />
          </label>
          <label className="text-xs font-bold">
            Đến
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="ml-1 rounded-lg border p-1.5" />
          </label>
        </div>
        {tot && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Số chuyến', nf(tot.trips)],
              ['Quãng đường', `${nf(tot.km)} km`],
              ['Nhiên liệu', `${nf(tot.liters)} lít`],
              ['Tiền nhiên liệu', vnd(tot.fuelCost)],
              ['Chi phí bảo dưỡng', vnd(tot.maintCost)],
              ['Tổng chi phí', vnd(tot.totalCost)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-[var(--green-soft)] p-2">
                <div className="text-xs text-[var(--muted)]">{k}</div>
                <div className="font-bold">{v}</div>
              </div>
            ))}
          </div>
        )}
        {summary && summary.perVehicle.length > 0 && (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-[var(--muted)]">
                  <th className="py-2">Xe</th>
                  <th>Chuyến</th>
                  <th>Km</th>
                  <th>Lít</th>
                  <th>L/100km</th>
                  <th>Nhiên liệu</th>
                  <th>Bảo dưỡng</th>
                  <th>Tổng</th>
                </tr>
              </thead>
              <tbody>
                {summary.perVehicle.map((v) => (
                  <tr key={v.code} className="border-b">
                    <td className="py-2">
                      <b>{v.name}</b> <span className="text-xs text-[var(--muted)]">{v.serial}</span>
                    </td>
                    <td>{nf(v.trips)}</td>
                    <td>{nf(v.km)}</td>
                    <td>{nf(v.liters)}</td>
                    <td>{v.avgLPer100 ?? '—'}</td>
                    <td>{vnd(v.fuelCost)}</td>
                    <td>{vnd(v.maintCost)}</td>
                    <td className="font-bold">{vnd(v.totalCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mt-4 grid gap-2">
        <h2 className="font-display text-lg font-bold uppercase">Các chuyến gần đây</h2>
        {trips.map((t) => (
          <article key={t.id} className={`${card} flex flex-wrap items-center gap-3 p-3`}>
            <div className="min-w-[220px] flex-1">
              <b>{t.weaponName}</b> <span className="text-sm text-[var(--muted)]">• {t.weaponSerial}</span>
              <div className="text-sm">
                {fmtDate(t.date)} • {t.driver}
                {t.purpose && ` • ${t.purpose}`}
              </div>
              {t.recordedBy && <div className="text-xs text-[var(--muted)]">Ghi bởi: {t.recordedBy}</div>}
            </div>
            <span className="rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-sm font-bold">
              {nf(t.km)} km • {nf(t.fuelLiters)} lít {t.fuelActual ? '(thực)' : '(ước tính)'}
              {t.fuelCost > 0 && ` • ${vnd(t.fuelCost)}`}
            </span>
            {isAdmin && (
              <button onClick={() => remove(t)} disabled={busy} title="Xoá chuyến" className="rounded-lg border border-red-300 p-2 text-[var(--red)] disabled:opacity-50">
                <Trash2 size={15} />
              </button>
            )}
          </article>
        ))}
        {trips.length === 0 && <p className="rounded-xl bg-[var(--surface)] p-4 text-center">Chưa có chuyến chạy nào trong khoảng này.</p>}
      </div>
    </section>
  );
}

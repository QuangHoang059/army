'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import { useData } from '@/components/DataProvider';
import { PageTitle, card, inputCls, labelCls } from '@/components/ui';
import { api } from '@/lib/api';
import { addDays, dayOffset, fmtDate } from '@/lib/date';
import { MAINT_RESULTS } from '@/lib/types';

const empty = () => ({ weaponCode: '', date: dayOffset(0), content: '', worker: '', result: 'Đạt', cost: '', odometer: '' });

export default function MaintenancePage() {
  return (
    <Suspense fallback={null}>
      <Maintenance />
    </Suspense>
  );
}

function Maintenance() {
  const params = useSearchParams();
  const { weapons, maintenance, busy, run, setFlash, maintIntervalDays: MAINT_INTERVAL_DAYS } = useData();
  const [form, setForm] = useState(empty);

  useEffect(() => {
    const w = params.get('weapon');
    if (w) setForm((f) => ({ ...f, weaponCode: w }));
  }, [params]);

  const submit = async () => {
    if (!form.weaponCode || !form.content.trim() || !form.worker.trim()) {
      setFlash({ kind: 'error', text: 'Chọn xe, nhập nội dung và người làm.' });
      return;
    }
    const r = await run(
      () => api.createMaintenance({ ...form, cost: form.cost === '' ? 0 : Number(form.cost), odometer: form.odometer === '' ? '' : Number(form.odometer) }),
      (m) => `Đã ghi bảo dưỡng ${m.weaponCode}. Hạn bảo dưỡng tiếp theo: ${fmtDate(m.nextDate)}${m.odometer ? ` hoặc sau chu kỳ km kể từ ${m.odometer.toLocaleString('vi-VN')} km` : ''}.`,
    );
    if (r) setForm(empty());
  };

  return (
    <section>
      <PageTitle title="Sổ Bảo dưỡng" sub={`Hạn tiếp theo tự động = ngày bảo dưỡng + ${MAINT_INTERVAL_DAYS} ngày, hoặc đến chu kỳ km của xe (cái nào tới trước).`} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className={`${card} mt-4 grid gap-3 p-4 md:grid-cols-2`}
      >
        <label className={labelCls}>
          Xe
          <select value={form.weaponCode} onChange={(e) => setForm({ ...form, weaponCode: e.target.value })} className={inputCls}>
            <option value="">— Chọn xe —</option>
            {weapons.map((w) => (
              <option key={w.id} value={w.code}>
                {w.name} • {w.serial} • {w.code}
              </option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Ngày bảo dưỡng
          <input
            type="date"
            value={form.date}
            max={dayOffset(0)}
            onChange={(e) => setForm({ ...form, date: e.target.value })}
            className={inputCls}
          />
        </label>
        <label className={`${labelCls} md:col-span-2`}>
          Nội dung bảo dưỡng
          <textarea
            value={form.content}
            onChange={(e) => setForm({ ...form, content: e.target.value })}
            rows={3}
            placeholder="Ví dụ: Thay dầu máy, lọc dầu, kiểm tra phanh, lốp…"
            className={inputCls}
          />
        </label>
        <label className={labelCls}>
          Người làm
          <input value={form.worker} onChange={(e) => setForm({ ...form, worker: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Kết quả
          <select value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })} className={inputCls}>
            {MAINT_RESULTS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
        <label className={labelCls}>
          Số km đồng hồ lúc bảo dưỡng <span className="font-normal text-[var(--muted)]">(để trống = dùng số km hiện tại)</span>
          <input type="number" min={0} step="any" value={form.odometer} onChange={(e) => setForm({ ...form, odometer: e.target.value })} className={inputCls} />
        </label>
        <label className={labelCls}>
          Chi phí (đồng)
          <input type="number" min={0} step={1000} value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} placeholder="0" className={inputCls} />
        </label>
        <div className="rounded-xl bg-[var(--green-soft)] p-3 text-sm font-bold">
          Ngày bảo dưỡng tiếp theo (tự động): {form.date ? fmtDate(addDays(form.date, MAINT_INTERVAL_DAYS)) : '—'}
        </div>
        <button
          disabled={busy}
          type="submit"
          className="rounded-xl bg-[var(--green)] px-5 py-3 font-bold text-white disabled:opacity-50"
        >
          Lưu phiếu bảo dưỡng
        </button>
      </form>

      <div className="mt-4 grid gap-2">
        {maintenance.map((m) => (
          <article key={m.id} className={`${card} flex flex-wrap items-center gap-3 p-4`}>
            <div className="min-w-[220px] flex-1">
              <b>{m.weaponName}</b> <span className="text-sm text-[var(--muted)]">• {m.weaponCode}</span>
              <div className="mt-1 text-sm">{m.content}</div>
              <div className="mt-1 flex items-center gap-1 text-xs text-[var(--muted)]">
                <CalendarDays size={13} /> {fmtDate(m.date)} • Người làm: {m.worker} • Kết quả: {m.result}
              </div>
              {(m.cost ?? 0) > 0 || m.odometer ? (
                <div className="text-xs text-[var(--muted)]">
                  {m.odometer ? `Tại ${m.odometer.toLocaleString('vi-VN')} km` : ''}
                  {m.odometer && (m.cost ?? 0) > 0 ? ' • ' : ''}
                  {(m.cost ?? 0) > 0 ? `Chi phí: ${m.cost!.toLocaleString('vi-VN')} đ` : ''}
                </div>
              ) : null}
              {m.recordedBy && <div className="text-xs text-[var(--muted)]">Ghi bởi: {m.recordedBy}</div>}
            </div>
            <span className="rounded-lg bg-[var(--amber-soft)] px-3 py-2 text-sm font-bold">
              Hạn tiếp theo: {fmtDate(m.nextDate)}
            </span>
          </article>
        ))}
      </div>
      {maintenance.length === 0 && <p className="mt-3 rounded-xl bg-[var(--surface)] p-4 text-center">Chưa có phiếu bảo dưỡng.</p>}
    </section>
  );
}

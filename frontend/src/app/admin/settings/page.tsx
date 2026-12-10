'use client';

import { useEffect, useState } from 'react';
import { AdminOnly } from '@/components/AuthProvider';
import { useData } from '@/components/DataProvider';
import { PageTitle, card, inputCls, labelCls } from '@/components/ui';
import { api } from '@/lib/api';

export default function SettingsPage() {
  return (
    <AdminOnly>
      <Settings />
    </AdminOnly>
  );
}

function Settings() {
  const { maintIntervalDays, busy, run } = useData();
  const [days, setDays] = useState(String(maintIntervalDays));
  useEffect(() => setDays(String(maintIntervalDays)), [maintIntervalDays]);

  return (
    <section>
      <PageTitle title="Cài đặt" sub="Các thông số chung của hệ thống (chỉ admin chỉnh)." />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => api.saveSettings({ maintIntervalDays: Number(days) }), `Đã lưu: chu kỳ bảo dưỡng ${Number(days)} ngày.`);
        }}
        className={`${card} mt-4 max-w-xl p-4`}
      >
        <label className={labelCls}>
          Chu kỳ bảo dưỡng theo thời gian (ngày)
          <input type="number" min={1} max={3650} step={1} value={days} onChange={(e) => setDays(e.target.value)} className={inputCls} />
        </label>
        <p className="mt-2 text-sm text-[var(--muted)]">
          Hạn bảo dưỡng tiếp theo = ngày bảo dưỡng + số ngày này. Chỉ áp dụng cho phiếu bảo dưỡng và xe thêm mới từ giờ; hạn đã tính cho các xe hiện có không bị đổi lại.
        </p>
        <button disabled={busy || !Number(days)} type="submit" className="mt-3 rounded-xl bg-[var(--green)] px-5 py-3 font-bold text-white disabled:opacity-50">
          Lưu cài đặt
        </button>
      </form>
    </section>
  );
}

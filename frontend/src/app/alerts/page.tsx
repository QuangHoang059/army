'use client';

import Link from 'next/link';
import { useData } from '@/components/DataProvider';
import { PageTitle } from '@/components/ui';
import { daysUntil, fmtDate, fmtDateTime } from '@/lib/date';
import type { DocAlert, Weapon } from '@/lib/types';

export default function AlertsPage() {
  const { alerts } = useData();

  return (
    <section>
      <PageTitle
        title="Cảnh báo"
        sub="Bảo dưỡng theo ngày và theo km, giấy tờ (đăng kiểm, bảo hiểm, GPLX) và xe điều đi quá giờ chưa về."
      />

      {(alerts.loansOverdue?.length || 0) > 0 && (
        <div className="mt-4 rounded-2xl border-2 border-[var(--red)] bg-[var(--red-soft)] p-4">
          <h2 className="font-display text-lg font-bold uppercase text-[var(--red)]">
            Mượn quá giờ chưa trả — {alerts.loansOverdue!.length} xe
          </h2>
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {alerts.loansOverdue!.map((l) => (
              <div key={l.id} className="rounded-xl bg-[var(--surface)] p-3">
                <div className="flex justify-between gap-2">
                  <b>{l.weaponName}</b>
                  <span className="text-xs text-[var(--muted)]">{l.weaponCode}</span>
                </div>
                <div className="text-sm">
                  {l.borrower} • {l.purpose}
                </div>
                <div className="text-sm font-bold text-[var(--red)]">
                  Hẹn trả {fmtDateTime(l.dueAt)} • Mượn {fmtDateTime(l.borrowAt)}
                </div>
                <Link
                  href={`/loans?return=${l.weaponCode}`}
                  className="mt-2 inline-block rounded-lg bg-[var(--green)] px-3 py-2 text-sm font-bold text-white"
                >
                  Ghi trả
                </Link>
              </div>
            ))}
          </div>
        </div>
      )}

      <DocBlock title="Giấy tờ đã hết hạn" items={alerts.docsExpired} red />
      <DocBlock title="Giấy tờ sắp hết hạn (30 ngày)" items={alerts.docsSoon} />
      <KmBlock title="Quá km bảo dưỡng" items={alerts.kmOverdue} red />
      <KmBlock title="Sắp tới km bảo dưỡng" items={alerts.kmSoon} />

      <div className="mt-4 rounded-2xl border-2 border-[var(--red)] bg-[var(--red-soft)] p-4">
        <h2 className="font-display text-lg font-bold uppercase text-[var(--red)]">
          Quá hạn bảo dưỡng — {alerts.overdue.length} xe
        </h2>
        {alerts.overdue.length === 0 ? (
          <p className="mt-2 text-sm">Không có xe quá hạn.</p>
        ) : (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {alerts.overdue.map((w) => (
              <AlertCard key={w.id} w={w} overdue />
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 rounded-2xl border border-amber-300 bg-[var(--amber-soft)] p-4">
        <h2 className="font-display text-lg font-bold uppercase text-[var(--amber)]">
          Sắp đến hạn trong 7 ngày — {alerts.soon.length} xe
        </h2>
        {alerts.soon.length === 0 ? (
          <p className="mt-2 text-sm">Không có xe sắp đến hạn.</p>
        ) : (
          <div className="mt-3 grid gap-2 md:grid-cols-2">
            {alerts.soon.map((w) => (
              <AlertCard key={w.id} w={w} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

const boxCls = (red?: boolean) =>
  `mt-4 rounded-2xl p-4 ${red ? 'border-2 border-[var(--red)] bg-[var(--red-soft)]' : 'border border-amber-300 bg-[var(--amber-soft)]'}`;
const headCls = (red?: boolean) => `font-display text-lg font-bold uppercase ${red ? 'text-[var(--red)]' : 'text-[var(--amber)]'}`;

function DocBlock({ title, items, red }: { title: string; items?: DocAlert[]; red?: boolean }) {
  if (!items?.length) return null;
  return (
    <div className={boxCls(red)}>
      <h2 className={headCls(red)}>
        {title} — {items.length}
      </h2>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {items.map((a) => (
          <div key={a.weaponCode + a.doc} className="rounded-xl bg-[var(--surface)] p-3">
            <div className="flex justify-between gap-2">
              <Link href={`/scan?code=${a.weaponCode}`} className="font-bold hover:underline">
                {a.weaponName} • {a.serial}
              </Link>
              <span className={`font-bold ${red ? 'text-[var(--red)]' : 'text-[var(--amber)]'}`}>
                {a.daysLeft < 0 ? `Quá ${Math.abs(a.daysLeft)} ngày` : `Còn ${a.daysLeft} ngày`}
              </span>
            </div>
            <div className="text-sm">
              {a.doc}: hạn {a.due.length === 7 ? `tháng ${a.due.slice(5)}/${a.due.slice(0, 4)}` : fmtDate(a.due)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function KmBlock({ title, items, red }: { title: string; items?: (Weapon & { kmLeft: number })[]; red?: boolean }) {
  if (!items?.length) return null;
  return (
    <div className={boxCls(red)}>
      <h2 className={headCls(red)}>
        {title} — {items.length} xe
      </h2>
      <div className="mt-3 grid gap-2 md:grid-cols-2">
        {items.map((w) => (
          <div key={w.id} className="rounded-xl bg-[var(--surface)] p-3">
            <div className="flex justify-between gap-2">
              <Link href={`/scan?code=${w.code}`} className="font-bold hover:underline">
                {w.name} • {w.serial}
              </Link>
              <span className={`font-bold ${red ? 'text-[var(--red)]' : 'text-[var(--amber)]'}`}>
                {w.kmLeft <= 0 ? `Quá ${Math.abs(w.kmLeft).toLocaleString('vi-VN')} km` : `Còn ${w.kmLeft.toLocaleString('vi-VN')} km`}
              </span>
            </div>
            <div className="text-sm">
              Đồng hồ {(w.odometer ?? 0).toLocaleString('vi-VN')} km • mốc bảo dưỡng {(w.nextMaintKm ?? 0).toLocaleString('vi-VN')} km
            </div>
            <Link
              href={`/maintenance?weapon=${w.code}`}
              className={`mt-2 inline-block rounded-lg px-3 py-2 text-sm font-bold text-white ${red ? 'bg-[var(--red)]' : 'bg-[var(--green)]'}`}
            >
              Ghi bảo dưỡng
            </Link>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlertCard({ w, overdue = false }: { w: Weapon; overdue?: boolean }) {
  const d = daysUntil(w.next);
  return (
    <div className="rounded-xl bg-[var(--surface)] p-3">
      <div className="flex justify-between gap-2">
        <Link href={`/scan?code=${w.code}`} className="font-bold hover:underline">
          {w.name}
        </Link>
        <span className={`font-bold ${overdue ? 'text-[var(--red)]' : 'text-[var(--amber)]'}`}>
          {overdue ? `Quá ${Math.abs(d)} ngày` : `Còn ${d} ngày`}
        </span>
      </div>
      <div className="text-sm text-[var(--muted)]">
        {w.serial} • {w.unit} • {w.responsible}
      </div>
      <div className="text-sm">Hạn: {fmtDate(w.next)}</div>
      <Link
        href={`/maintenance?weapon=${w.code}`}
        className={`mt-2 inline-block rounded-lg px-3 py-2 text-sm font-bold text-white ${overdue ? 'bg-[var(--red)]' : 'bg-[var(--green)]'}`}
      >
        {overdue ? 'Ghi bảo dưỡng ngay' : 'Xếp lịch bảo dưỡng'}
      </Link>
    </div>
  );
}

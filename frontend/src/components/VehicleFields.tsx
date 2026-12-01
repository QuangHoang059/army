'use client';

import { useState } from 'react';
import { inputCls, labelCls } from '@/components/ui';
import { VEHICLE_FIELDS, type VehicleInfo, type VehicleKey } from '@/lib/types';

/** Nhóm ô nhập thông tin xe (thu gọn được) — dùng trong form thêm mới và hộp thoại sửa. */
export function VehicleFields({
  value,
  onChange,
  defaultOpen = false,
}: {
  value: VehicleInfo;
  onChange: (k: VehicleKey, v: string) => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="rounded-xl border border-[var(--line)] p-3 md:col-span-3"
    >
      <summary className="cursor-pointer text-sm font-bold">
        Thông tin xe <span className="font-normal text-[var(--muted)]">(chỉ điền khi trang bị là xe — không bắt buộc)</span>
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {VEHICLE_FIELDS.map((f) => (
          <label key={f.key} className={labelCls}>
            {f.label}
            <input
              type={f.kind}
              value={value[f.key]}
              onChange={(e) => onChange(f.key, e.target.value)}
              placeholder={f.placeholder || undefined}
              maxLength={f.kind === 'text' ? 100 : undefined}
              className={inputCls}
            />
          </label>
        ))}
      </div>
    </details>
  );
}

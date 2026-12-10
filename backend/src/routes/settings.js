import { Router } from 'express';
import { db, maintIntervalDays } from '../db.js';
import { audit } from '../audit.js';
import { requireAdmin } from '../auth.js';
import { HttpError, ah } from '../utils.js';

const r = Router();
const current = () => ({ maintIntervalDays: maintIntervalDays() });

r.get('/', (req, res) => res.json(current()));

// PUT /api/settings { maintIntervalDays } — chỉ admin. Áp dụng cho các lần bảo dưỡng / thêm xe từ giờ về sau.
r.put('/', requireAdmin, ah((req, res) => {
  const n = Number(req.body?.maintIntervalDays);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw new HttpError(400, 'Chu kỳ bảo dưỡng phải là số ngày nguyên từ 1 đến 3650.');
  const old = maintIntervalDays();
  db.prepare("INSERT INTO settings (key,value) VALUES ('maint_interval_days',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(n));
  if (old !== n) audit(req.user, 'settings.update', 'maint_interval_days', `Chu kỳ bảo dưỡng: ${old} → ${n} ngày`);
  res.json(current());
}));

export default r;

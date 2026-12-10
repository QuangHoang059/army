import { Router } from 'express';
import { db, mapWeapon, mapLoan, LOAN_SELECT } from '../db.js';
import { SOON_THRESHOLD_DAYS, SOON_KM, DOC_SOON_DAYS } from '../constants.js';
import { dayOffset, todayStr, nowLocal, daysUntil, ah } from '../utils.js';

const r = Router();

const DOCS = [
  ['inspectDue', 'Đăng kiểm'],
  ['insuranceDue', 'Bảo hiểm'],
  ['licenseDue', 'Giấy phép lái xe'],
];
/** Hạn giấy tờ YYYY-MM → hết hạn vào ngày cuối tháng; YYYY-MM-DD giữ nguyên. */
function dueDate(v) {
  if (/^\d{4}-\d{2}$/.test(v)) {
    const [y, m] = v.split('-').map(Number);
    return todayStr(new Date(y, m, 0));
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
/** Giấy tờ đã quá hạn / sắp hết hạn (trong DOC_SOON_DAYS ngày) của các xe đang dùng. */
function docAlerts() {
  const today = todayStr();
  const soonEnd = dayOffset(DOC_SOON_DAYS);
  const out = { expired: [], soon: [] };
  for (const row of db.prepare('SELECT * FROM weapons WHERE retired_at IS NULL').all()) {
    const w = mapWeapon(row);
    for (const [key, label] of DOCS) {
      const due = dueDate(w[key]);
      if (!due) continue;
      const item = { weaponCode: w.code, weaponName: w.name, serial: w.serial, doc: label, due: w[key], dueDate: due, daysLeft: daysUntil(due) };
      if (due < today) out.expired.push(item);
      else if (due <= soonEnd) out.soon.push(item);
    }
  }
  const byDue = (a, b) => a.dueDate.localeCompare(b.dueDate);
  out.expired.sort(byDue); out.soon.sort(byDue);
  return out;
}
/** Xe sắp / quá kỳ bảo dưỡng theo số km (chỉ xe có đặt chu kỳ km). */
function kmAlerts() {
  const out = { overdue: [], soon: [] };
  for (const row of db.prepare('SELECT * FROM weapons WHERE retired_at IS NULL AND maint_km > 0').all()) {
    const w = mapWeapon(row);
    const left = w.nextMaintKm - w.odometer;
    const item = { ...w, kmLeft: Math.round(left) };
    if (left <= 0) out.overdue.push(item);
    else if (left <= SOON_KM) out.soon.push(item);
  }
  out.overdue.sort((a, b) => a.kmLeft - b.kmLeft); out.soon.sort((a, b) => a.kmLeft - b.kmLeft);
  return out;
}

// GET /api/stats — số liệu Dashboard
r.get('/stats', ah((req, res) => {
  const today = todayStr();
  const soonEnd = dayOffset(SOON_THRESHOLD_DAYS);
  const one = (sql, ...p) => db.prepare(sql).get(...p).n;

  res.json({
    total: one('SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL'),
    using: one("SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND status='Tốt'"),
    maint: one("SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND status='Đang bảo dưỡng'"),
    // Phân cấp 3–5: cần sửa chữa / chờ xử lý, không xuất kho
    broken: one("SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND status IN ('Phân cấp 3','Phân cấp 4','Phân cấp 5')"),
    borrowed: one("SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND status='Đang mượn'"),
    soon: one('SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND next_maint >= ? AND next_maint <= ?', today, soonEnd),
    over: one('SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL AND next_maint < ?', today),
    // Phiếu mượn đã quá giờ hẹn trả mà chưa trả
    loansOverdue: one("SELECT COUNT(*) n FROM loans WHERE status='Đang mượn' AND due_at IS NOT NULL AND due_at < ?", nowLocal()),
    kmOver: kmAlerts().overdue.length,
    kmSoon: kmAlerts().soon.length,
    docsExpired: docAlerts().expired.length,
    docsSoon: docAlerts().soon.length,
    byType: db.prepare('SELECT type, COUNT(*) AS count FROM weapons WHERE retired_at IS NULL GROUP BY type ORDER BY count DESC, type').all(),
  });
}));

// GET /api/alerts — xe quá hạn & sắp đến hạn bảo dưỡng (7 ngày) + phiếu mượn quá giờ trả
r.get('/alerts', ah((req, res) => {
  const today = todayStr();
  const soonEnd = dayOffset(SOON_THRESHOLD_DAYS);
  res.json({
    overdue: db.prepare('SELECT * FROM weapons WHERE retired_at IS NULL AND next_maint < ? ORDER BY next_maint').all(today).map(mapWeapon),
    soon: db.prepare('SELECT * FROM weapons WHERE retired_at IS NULL AND next_maint >= ? AND next_maint <= ? ORDER BY next_maint')
      .all(today, soonEnd).map(mapWeapon),
    loansOverdue: db.prepare(`${LOAN_SELECT} WHERE l.status='Đang mượn' AND l.due_at IS NOT NULL AND l.due_at < ? ORDER BY l.due_at`)
      .all(nowLocal()).map(mapLoan),
    kmOverdue: kmAlerts().overdue,
    kmSoon: kmAlerts().soon,
    docsExpired: docAlerts().expired,
    docsSoon: docAlerts().soon,
  });
}));

export default r;

import { Router } from 'express';
import { db, mapTrip, TRIP_SELECT } from '../db.js';
import { isDate, HttpError, str, ah, todayStr } from '../utils.js';
import { assertActive } from './weapons.js';
import { requireAdmin } from '../auth.js';
import { actorName, audit } from '../audit.js';

const r = Router();
const round1 = (n) => Math.round(n * 10) / 10;

// GET /api/trips?weapon=QRCB-007&from=YYYY-MM-DD&to=YYYY-MM-DD&limit=200
r.get('/', ah((req, res) => {
  const where = [];
  const params = [];
  if (req.query.weapon) { where.push('w.code = ?'); params.push(String(req.query.weapon).toUpperCase()); }
  if (isDate(String(req.query.from || ''))) { where.push('t.date >= ?'); params.push(req.query.from); }
  if (isDate(String(req.query.to || ''))) { where.push('t.date <= ?'); params.push(req.query.to); }
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
  const sql = `${TRIP_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.date DESC, t.id DESC LIMIT ${limit}`;
  res.json(db.prepare(sql).all(...params).map(mapTrip));
}));

// POST /api/trips { weaponCode, date, driver, purpose?, km, fuelLiters?, fuelPrice?, note?, odometerAfter? }
// Không nhập fuelLiters → ước tính = km × mức tiêu hao (L/100km) / 100. fuelPrice = đồng/lít → thành tiền.
r.post('/', ah((req, res) => {
  const b = req.body || {};
  const weaponCode = str(b.weaponCode).toUpperCase();
  const date = str(b.date) || todayStr();
  const driver = str(b.driver);
  const purpose = str(b.purpose);
  const note = str(b.note);
  const km = Number(b.km);
  if (!weaponCode || !driver) throw new HttpError(400, 'Chọn xe và nhập người lái.');
  if (!isDate(date)) throw new HttpError(400, 'Ngày không hợp lệ.');
  if (date > todayStr()) throw new HttpError(400, 'Không ghi chuyến cho ngày chưa tới.');
  if (!Number.isFinite(km) || km <= 0 || km > 100000) throw new HttpError(400, 'Quãng đường (km) phải là số lớn hơn 0.');

  const litersGiven = b.fuelLiters !== undefined && b.fuelLiters !== '' && b.fuelLiters !== null;
  const litersIn = litersGiven ? Number(b.fuelLiters) : NaN;
  if (litersGiven && (!Number.isFinite(litersIn) || litersIn < 0 || litersIn > 100000)) throw new HttpError(400, 'Số lít không hợp lệ.');
  const price = b.fuelPrice === undefined || b.fuelPrice === '' || b.fuelPrice === null ? 0 : Number(b.fuelPrice);
  if (!Number.isFinite(price) || price < 0 || price > 1e7) throw new HttpError(400, 'Giá nhiên liệu (đồng/lít) không hợp lệ.');

  const id = db.transaction(() => {
    const w = db.prepare('SELECT * FROM weapons WHERE code = ?').get(weaponCode);
    if (!w) throw new HttpError(404, 'Không tìm thấy xe.');
    assertActive(w);
    if (w.status === 'Đang bảo dưỡng') throw new HttpError(409, 'Xe đang bảo dưỡng, chưa ghi chuyến được.');

    const actual = litersGiven && litersIn > 0;
    const liters = actual ? litersIn : round1((km * (w.fuel_rate || 0)) / 100);
    const cost = Math.round(liters * price);
    const info = db.prepare(`INSERT INTO trips (weapon_id,date,driver,purpose,km,fuel_liters,fuel_actual,fuel_cost,note,recorded_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(w.id, date, driver, purpose, km, liters, actual ? 1 : 0, cost, note, actorName(req.user));

    // Đồng hồ: cộng dồn km, hoặc đặt theo số người dùng đọc từ đồng hồ nếu lớn hơn.
    let odo = (w.odometer || 0) + km;
    const after = b.odometerAfter === undefined || b.odometerAfter === '' || b.odometerAfter === null ? NaN : Number(b.odometerAfter);
    if (Number.isFinite(after) && after > odo && after <= 10_000_000) odo = after;
    db.prepare("UPDATE weapons SET odometer=?, updated_at=datetime('now') WHERE id=?").run(odo, w.id);

    audit(req.user, 'trip.create', w.code, `${w.code}: chạy ${km} km ngày ${date} (${driver}) — ${actual ? 'đổ' : 'ước tính'} ${liters} lít`);
    return info.lastInsertRowid;
  })();

  res.status(201).json(mapTrip(db.prepare(`${TRIP_SELECT} WHERE t.id = ?`).get(id)));
}));

// DELETE /api/trips/:id — chỉ admin; trừ lại km khỏi đồng hồ.
r.delete('/:id', requireAdmin, ah((req, res) => {
  const t = db.prepare(`${TRIP_SELECT} WHERE t.id = ?`).get(Number(req.params.id));
  if (!t) throw new HttpError(404, 'Không tìm thấy chuyến.');
  db.transaction(() => {
    db.prepare('DELETE FROM trips WHERE id = ?').run(t.id);
    db.prepare("UPDATE weapons SET odometer = MAX(0, odometer - ?), updated_at=datetime('now') WHERE id = ?").run(t.km, t.weapon_id);
    audit(req.user, 'trip.delete', t.weapon_code, `${t.weapon_code}: xoá chuyến ${t.km} km ngày ${t.date}`);
  })();
  res.json({ ok: true });
}));

// GET /api/trips/summary?from=&to= — tổng hợp tự động: km, lít, chi phí, số chuyến (toàn đội, từng xe, theo tháng)
r.get('/summary', ah((req, res) => {
  const from = isDate(String(req.query.from || '')) ? req.query.from : '0000-01-01';
  const to = isDate(String(req.query.to || '')) ? req.query.to : '9999-12-31';
  const tripAgg = db.prepare(`SELECT w.id, COUNT(t.id) trips, COALESCE(SUM(t.km),0) km, COALESCE(SUM(t.fuel_liters),0) liters, COALESCE(SUM(t.fuel_cost),0) fuel_cost
    FROM weapons w LEFT JOIN trips t ON t.weapon_id = w.id AND t.date BETWEEN ? AND ?
    WHERE w.retired_at IS NULL GROUP BY w.id`).all(from, to);
  const maintAgg = new Map(db.prepare(`SELECT weapon_id id, COALESCE(SUM(cost),0) cost FROM maintenance WHERE date BETWEEN ? AND ? GROUP BY weapon_id`).all(from, to).map((x) => [x.id, x.cost]));
  const info = new Map(db.prepare('SELECT id, code, name, serial, type, odometer FROM weapons').all().map((x) => [x.id, x]));

  const perVehicle = tripAgg.map((a) => {
    const w = info.get(a.id);
    const maintCost = maintAgg.get(a.id) || 0;
    return {
      code: w.code, name: w.name, serial: w.serial, type: w.type, odometer: w.odometer,
      trips: a.trips, km: round1(a.km), liters: round1(a.liters), fuelCost: a.fuel_cost, maintCost, totalCost: a.fuel_cost + maintCost,
      avgLPer100: a.km > 0 ? round1((a.liters / a.km) * 100) : null,
    };
  }).sort((x, y) => y.km - x.km);

  const sum = (k) => perVehicle.reduce((s, v) => s + v[k], 0);
  const monthly = db.prepare(`SELECT substr(t.date,1,7) month, COUNT(*) trips, SUM(t.km) km, SUM(t.fuel_liters) liters, SUM(t.fuel_cost) fuel_cost
    FROM trips t JOIN weapons w ON w.id = t.weapon_id WHERE w.retired_at IS NULL AND t.date BETWEEN ? AND ?
    GROUP BY month ORDER BY month DESC LIMIT 12`).all(from, to).reverse()
    .map((m) => ({ month: m.month, trips: m.trips, km: round1(m.km), liters: round1(m.liters), fuelCost: m.fuel_cost }));

  res.json({
    from: req.query.from || null, to: req.query.to || null,
    totals: { trips: sum('trips'), km: round1(sum('km')), liters: round1(sum('liters')), fuelCost: sum('fuelCost'), maintCost: sum('maintCost'), totalCost: sum('totalCost') },
    perVehicle, monthly,
  });
}));

export default r;

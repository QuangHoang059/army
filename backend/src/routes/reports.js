import { Router } from 'express';
import ExcelJS from 'exceljs';
import { db, unitNames } from '../db.js';
import { SOON_THRESHOLD_DAYS, WEAPON_STATUSES } from '../constants.js';
import { addDays, daysUntil, isDate, todayStr, HttpError, ah } from '../utils.js';

// Báo cáo - thống kê: số lượng VKTB theo tuần / tháng, danh sách đến hạn bảo dưỡng, danh sách chưa trả.
// GET /api/reports?period=week|month&date=YYYY-MM-DD           → JSON (xem trên web)
// GET /api/reports/export.xlsx?period=week|month&date=...      → file Excel nộp lên Tiểu đoàn
const r = Router();

const fmt = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '');
const fmtDT = (s) => (s ? `${s.slice(11, 16)} ${fmt(s)}`.trim() : '');

/** Khoảng thời gian báo cáo: tuần (Thứ 2 → Chủ nhật) hoặc tháng chứa ngày `date`. */
function periodOf(period, date) {
  if (period !== 'week' && period !== 'month') throw new HttpError(400, 'Kỳ báo cáo phải là week hoặc month.');
  const d = date || todayStr();
  if (!isDate(d)) throw new HttpError(400, 'Ngày không hợp lệ (YYYY-MM-DD).');
  if (period === 'week') {
    const [y, m, dd] = d.split('-').map(Number);
    const dow = (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() + 6) % 7; // 0 = Thứ 2
    const from = addDays(d, -dow);
    const to = addDays(from, 6);
    return { period, from, to, label: `Tuần ${fmt(from).slice(0, 5)} – ${fmt(to)}` };
  }
  const from = `${d.slice(0, 7)}-01`;
  const [y, m] = d.split('-').map(Number);
  const to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return { period, from, to, label: `Tháng ${d.slice(5, 7)}/${d.slice(0, 4)}` };
}

const level = (left) => (left < 0 ? 'Quá hạn' : left <= SOON_THRESHOLD_DAYS ? 'Sắp đến hạn' : 'Trong hạn');

function buildReport(period, date) {
  const p = periodOf(period, date);
  const statusCols = WEAPON_STATUSES.map((s, i) => `SUM(status = @s${i}) AS s${i}`).join(', ');
  const sp = Object.fromEntries(WEAPON_STATUSES.map((s, i) => [`s${i}`, s]));
  const group = (col) =>
    db
      .prepare(`SELECT ${col} AS name, COUNT(*) AS total, ${statusCols} FROM weapons WHERE retired_at IS NULL GROUP BY ${col} ORDER BY ${col}`)
      .all(sp)
      .map((row) => ({ name: row.name, total: row.total, byStatus: WEAPON_STATUSES.map((_, i) => row[`s${i}`] || 0) }));

  const one = (sql, ...a) => db.prepare(sql).get(...a).n;
  const between = { from: p.from, to: p.to };

  const maintenance = db
    .prepare(
      `SELECT m.date, m.content, m.worker, m.result, m.next_date, w.code, w.name, w.serial, w.type, w.unit
       FROM maintenance m JOIN weapons w ON w.id = m.weapon_id
       WHERE m.date BETWEEN @from AND @to ORDER BY m.date, w.code`,
    )
    .all(between);
  const loans = db
    .prepare(
      `SELECT l.borrower, l.purpose, l.borrow_at, l.return_at, l.return_status, l.status, l.recorded_by, w.code, w.name, w.serial, w.type, w.unit
       FROM loans l JOIN weapons w ON w.id = l.weapon_id
       WHERE substr(l.borrow_at, 1, 10) BETWEEN @from AND @to ORDER BY l.borrow_at`,
    )
    .all(between);

  const due = db
    .prepare('SELECT code, name, serial, type, unit, responsible, status, last_maint, next_maint FROM weapons WHERE retired_at IS NULL ORDER BY next_maint, code')
    .all()
    .map((w) => {
      const left = daysUntil(w.next_maint);
      return { ...w, daysLeft: left, level: level(left) };
    });

  const now = Date.now();
  const unreturned = db
    .prepare(
      `SELECT l.borrower, l.purpose, l.borrow_at, l.recorded_by, w.code, w.name, w.serial, w.type, w.unit, w.responsible
       FROM loans l JOIN weapons w ON w.id = l.weapon_id WHERE l.status = 'Đang mượn' ORDER BY l.borrow_at`,
    )
    .all()
    .map((l) => ({ ...l, hoursOut: Math.max(0, Math.floor((now - new Date(l.borrow_at).getTime()) / 3600000)) }));

  return {
    ...p,
    generatedAt: new Date().toISOString(),
    statuses: WEAPON_STATUSES,
    total: one('SELECT COUNT(*) n FROM weapons WHERE retired_at IS NULL'),
    byType: group('type'),
    byUnit: group('unit'),
    activity: {
      maintenance: maintenance.length,
      maintenanceByResult: db
        .prepare('SELECT result, COUNT(*) AS count FROM maintenance WHERE date BETWEEN @from AND @to GROUP BY result ORDER BY count DESC')
        .all(between),
      borrowed: loans.length,
      returned: one("SELECT COUNT(*) n FROM loans WHERE status = 'Đã trả' AND substr(return_at, 1, 10) BETWEEN ? AND ?", p.from, p.to),
      added: one("SELECT COUNT(*) n FROM weapons WHERE date(created_at, 'localtime') BETWEEN ? AND ?", p.from, p.to),
      retired: one('SELECT COUNT(*) n FROM weapons WHERE substr(retired_at, 1, 10) BETWEEN ? AND ?', p.from, p.to),
    },
    overdue: due.filter((w) => w.daysLeft < 0).length,
    soon: due.filter((w) => w.daysLeft >= 0 && w.daysLeft <= SOON_THRESHOLD_DAYS).length,
    due,
    unreturned,
    maintenance,
    loans,
  };
}

r.get('/', ah((req, res) => res.json(buildReport(req.query.period || 'week', req.query.date))));

// ------------------------------- Excel -------------------------------
const THIN = { style: 'thin', color: { argb: 'FF7F7F7F' } };
const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const HEAD_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6DC' } };
const FILLS = {
  'Quá hạn': { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDE2E2' } },
  'Sắp đến hạn': { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } },
};

/** Tạo 1 sheet có tiêu đề đơn vị, tên báo cáo, bảng số liệu, chỗ ký. */
function addSheet(wb, name, { unitLabel, title, sub, columns, rows, totalRow, author, rowFill }) {
  const ws = wb.addWorksheet(name, {
    pageSetup: { paperSize: 9, orientation: columns.length > 7 ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ showGridLines: false }],
  });
  const n = columns.length;
  ws.columns = columns.map((c) => ({ width: c.width || 14 }));

  const line = (text, opts = {}) => {
    const row = ws.addRow([text]);
    ws.mergeCells(row.number, 1, row.number, n);
    row.getCell(1).font = { name: 'Times New Roman', size: opts.size || 12, bold: !!opts.bold, italic: !!opts.italic };
    row.getCell(1).alignment = { horizontal: opts.align || 'center', vertical: 'middle', wrapText: true };
    if (opts.height) row.height = opts.height;
    return row;
  };
  line(unitLabel.toUpperCase(), { bold: true, align: 'left' });
  ws.addRow([]);
  line(title, { bold: true, size: 14, height: 22 });
  if (sub) line(sub, { italic: true });
  ws.addRow([]);

  const head = ws.addRow(columns.map((c) => c.header));
  head.height = 32;
  head.eachCell((cell) => {
    cell.font = { name: 'Times New Roman', bold: true, size: 11 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = HEAD_FILL;
    cell.border = BORDER;
  });
  ws.views = [{ state: 'frozen', ySplit: head.number, showGridLines: false }];

  rows.forEach((data, i) => {
    const row = ws.addRow(columns.map((c) => (c.key === '#' ? i + 1 : typeof c.key === 'function' ? c.key(data) : data[c.key])));
    const fill = rowFill?.(data);
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      const c = columns[col - 1];
      cell.font = { name: 'Times New Roman', size: 11 };
      cell.alignment = { horizontal: c.align || (typeof cell.value === 'number' ? 'center' : 'left'), vertical: 'middle', wrapText: true };
      cell.border = BORDER;
      if (fill) cell.fill = fill;
    });
  });
  if (!rows.length) line('(Không có)', { italic: true });
  if (totalRow) {
    const row = ws.addRow(totalRow);
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { name: 'Times New Roman', size: 11, bold: true };
      cell.alignment = { horizontal: typeof cell.value === 'number' ? 'center' : 'left', vertical: 'middle' };
      cell.border = BORDER;
      cell.fill = HEAD_FILL;
    });
  }

  // Chỗ ký
  ws.addRow([]);
  const half = Math.max(1, Math.ceil(n / 2));
  const sign = (texts, opts) => {
    const row = ws.addRow([]);
    texts.forEach((t, k) => {
      const c1 = k === 0 ? 1 : half + 1;
      const c2 = k === 0 ? half : n;
      if (c2 > c1) ws.mergeCells(row.number, c1, row.number, c2);
      const cell = row.getCell(c1);
      cell.value = t;
      cell.font = { name: 'Times New Roman', size: 12, ...opts };
      cell.alignment = { horizontal: 'center' };
    });
  };
  const today = todayStr();
  sign(['', `Ngày ${today.slice(8, 10)} tháng ${today.slice(5, 7)} năm ${today.slice(0, 4)}`], { italic: true });
  sign(['CHỈ HUY ĐƠN VỊ', 'NGƯỜI LẬP BÁO CÁO'], { bold: true });
  sign(['(Ký, ghi rõ họ tên)', '(Ký, ghi rõ họ tên)'], { italic: true, size: 10 });
  ws.addRow([]);
  ws.addRow([]);
  ws.addRow([]);
  sign(['', author], { bold: true });
  return ws;
}

// ------------------------- Các mẫu biểu theo quy định -------------------------
const TNR = (o = {}) => ({ name: 'Times New Roman', size: 12, ...o });
const DOTS = '……………………';
/** Phân cấp chất lượng từ tình trạng: Tốt = 1, "Phân cấp N" = N. Đang mượn / đang bảo dưỡng không lưu cấp → tính cấp 1. */
const gradeOf = (status) => (status === 'Tốt' ? 1 : Number(/^Phân cấp (\d)/.exec(status || '')?.[1]) || 1);
/** Đơn vị tính: súng → Khẩu, còn lại → Cái. */
const dvtOf = (w) => (/súng|STV|K54|AK|CKC|B40|B41|RPD|RPK|PK/i.test(`${w.type} ${w.name}`) ? 'Khẩu' : 'Cái');
/** "Họ tên (username)" → "Họ tên" */
const personName = (s) => (s || '').replace(/\s*\([^()]*\)$/, '');
const dateWords = (d) => `ngày ${d.slice(8, 10)} tháng ${d.slice(5, 7)} năm ${d.slice(0, 4)}`;

/** Ghi text vào ô (gộp c1..c2 nếu cần). */
function put(ws, row, c1, c2, value, font = {}, align = {}) {
  if (c2 > c1) ws.mergeCells(row, c1, row, c2);
  const cell = ws.getCell(row, c1);
  cell.value = value;
  cell.font = TNR(font);
  cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true, ...align };
  return cell;
}
/** Kẻ khung + căn giữa một vùng ô (bảng). */
function boxRange(ws, r1, r2, c1, c2, { head = false } = {}) {
  for (let r = r1; r <= r2; r++)
    for (let c = c1; c <= c2; c++) {
      const cell = ws.getCell(r, c);
      cell.border = BORDER;
      cell.font = TNR({ size: 11, bold: head || cell.font?.bold });
      if (head) cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      else if (!cell.alignment) cell.alignment = { vertical: 'middle', wrapText: true, horizontal: typeof cell.value === 'number' ? 'center' : 'left' };
    }
}
/** Hàng tiêu đề bảng 2 tầng: cols = [{ header, sub?: [..] }]. Trả về số cột. */
function twoRowHead(ws, startRow, cols) {
  let c = 1;
  for (const col of cols) {
    if (col.sub) {
      put(ws, startRow, c, c + col.sub.length - 1, col.header);
      col.sub.forEach((s, k) => put(ws, startRow + 1, c + k, c + k, s));
      c += col.sub.length;
    } else {
      ws.mergeCells(startRow, c, startRow + 1, c);
      put(ws, startRow, c, c, col.header);
      c += 1;
    }
  }
  boxRange(ws, startRow, startRow + 1, 1, c - 1, { head: true });
  ws.getRow(startRow).height = 22;
  ws.getRow(startRow + 1).height = 30;
  return c - 1;
}

/** Mẫu SỔ THEO DÕI THỰC LỰC TRANG BỊ: Mã số | Tên trang bị | ĐVT | Phân cấp | Thực lực đầu kỳ | Tăng | Giảm | Thực lực cuối kỳ | Thực lực ở các đơn vị. */
function sheetThucLuc(wb, rep, { unitLabel, author }) {
  const ws = wb.addWorksheet('Sổ thực lực', {
    pageSetup: { paperSize: 8, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ showGridLines: false }],
  });
  const weapons = db.prepare("SELECT name, type, unit, status, date(created_at, 'localtime') AS created, retired_at FROM weapons").all();
  const units = [...unitNames()];
  const rows = new Map();
  for (const w of weapons) {
    const c = w.created;
    const ret = w.retired_at ? w.retired_at.slice(0, 10) : null;
    const atEnd = c <= rep.to && (!ret || ret > rep.to);
    const inc = c >= rep.from && c <= rep.to;
    const dec = ret && ret >= rep.from && ret <= rep.to;
    if (!atEnd && !inc && !dec) continue;
    const g = gradeOf(w.status);
    const key = `${w.name.normalize('NFC').toLocaleLowerCase('vi')}\u0000${g}`;
    if (!rows.has(key)) rows.set(key, { type: w.type, name: w.name, dvt: dvtOf(w), grade: g, end: 0, inc: 0, dec: 0, byUnit: {} });
    const r0 = rows.get(key);
    if (inc) r0.inc++;
    if (dec) r0.dec++;
    if (atEnd) {
      r0.end++;
      r0.byUnit[w.unit] = (r0.byUnit[w.unit] || 0) + 1;
      if (!units.includes(w.unit)) units.push(w.unit);
    }
  }
  const data = [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.grade - b.grade);

  // Sổ luôn có 3 cột aTT, dBộ, Kho (kể cả khi đơn vị chưa có) — đơn vị trùng nghĩa được dồn vào cột tương ứng.
  const FIXED = [
    { label: 'aTT', re: /^a\s*tt\b|trung đội thông tin/i },
    { label: 'dBộ', re: /tiểu đoàn bộ|^d\s*b[ộo]\b/i },
    { label: 'Kho', re: /^kho\b/i },
  ];
  const fixedOf = (u) => FIXED.find((f) => f.re.test(String(u).normalize('NFC').trim()));
  const unitCols = [
    ...units.filter((u) => !fixedOf(u)).map((u) => ({ label: u, units: [u] })),
    ...FIXED.map((f) => ({ label: f.label, units: units.filter((u) => fixedOf(u) === f) })),
  ];
  for (const x of data) {
    const by = {};
    unitCols.forEach((c) => (by[c.label] = c.units.reduce((s, u) => s + (x.byUnit[u] || 0), 0)));
    x.byUnit = by;
  }
  units.length = 0;
  units.push(...unitCols.map((c) => c.label));

  const cols = [
    { header: 'Mã số', w: 8 },
    { header: 'TÊN TRANG BỊ', w: 30 },
    { header: 'Đơn vị tính', w: 8 },
    { header: 'Phân cấp', w: 8 },
    { header: `Thực lực\n${fmt(rep.from)}`, w: 11 },
    { header: 'Tăng', w: 7 },
    { header: 'Giảm', w: 7 },
    { header: `Thực lực\n${fmt(rep.to)}`, w: 11 },
    { header: 'THỰC LỰC Ở CÁC ĐƠN VỊ', sub: units.length ? units : [''] },
  ];
  const n = 8 + Math.max(1, units.length);
  ws.columns = [...cols.slice(0, 8).map((c) => ({ width: c.w })), ...Array(Math.max(1, units.length)).fill({ width: 11 })];

  put(ws, 1, 1, Math.min(n, 4), unitLabel.toUpperCase(), { bold: true });
  put(ws, 3, 1, n, 'SỔ THEO DÕI THỰC LỰC VŨ KHÍ - TRANG BỊ', { bold: true, size: 14 }, { horizontal: 'center' });
  put(ws, 4, 1, n, `${rep.label} (từ ${fmt(rep.from)} đến ${fmt(rep.to)})`, { italic: true }, { horizontal: 'center' });
  const head = 6;
  twoRowHead(ws, head, cols);
  ws.views = [{ state: 'frozen', ySplit: head + 1, xSplit: 2, showGridLines: false }];

  let r = head + 2;
  const sum = { start: 0, inc: 0, dec: 0, end: 0, byUnit: {} };
  data.forEach((x, i) => {
    const start = x.end - x.inc + x.dec;
    sum.start += start; sum.inc += x.inc; sum.dec += x.dec; sum.end += x.end;
    const vals = [i + 1, x.name, x.dvt, x.grade, start, x.inc || '', x.dec || '', x.end, ...units.map((u) => x.byUnit[u] || '')];
    vals.forEach((v, k) => (ws.getCell(r, k + 1).value = v));
    units.forEach((u) => (sum.byUnit[u] = (sum.byUnit[u] || 0) + (x.byUnit[u] || 0)));
    boxRange(ws, r, r, 1, n);
    for (let k = 1; k <= n; k++) if (k !== 2) ws.getCell(r, k).alignment = { horizontal: 'center', vertical: 'middle' };
    r++;
  });
  // vài dòng trống để ghi tay
  for (let k = 0; k < 3; k++, r++) boxRange(ws, r, r, 1, n);
  [ '', 'Cộng', '', '', sum.start, sum.inc, sum.dec, sum.end, ...units.map((u) => sum.byUnit[u] || 0)].forEach((v, k) => (ws.getCell(r, k + 1).value = v));
  boxRange(ws, r, r, 1, n, { head: true });
  r += 2;
  const half = Math.ceil(n / 2);
  put(ws, r, half + 1, n, `${dateWords(todayStr())}`, { italic: true }, { horizontal: 'center' });
  put(ws, r + 1, 1, half, 'CHỈ HUY ĐƠN VỊ', { bold: true }, { horizontal: 'center' });
  put(ws, r + 1, half + 1, n, 'NGƯỜI LẬP SỔ', { bold: true }, { horizontal: 'center' });
  put(ws, r + 5, half + 1, n, author, { bold: true }, { horizontal: 'center' });
}

/** Mẫu số 29/18/QK-ĐD — LỆNH NHẬP KHO: VKTB trả về kho + nhập mới trong kỳ. */
function sheetNhapKho(wb, rep, { unitLabel, author }) {
  const ws = wb.addWorksheet('Lệnh nhập kho', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ showGridLines: false }],
  });
  ws.columns = [5, 34, 8, 8, 8, 8, 8, 16].map((width) => ({ width }));
  const returned = db
    .prepare(
      `SELECT w.name, w.type, w.status, w.unit FROM loans l JOIN weapons w ON w.id = l.weapon_id
       WHERE l.status = 'Đã trả' AND substr(l.return_at, 1, 10) BETWEEN ? AND ?`,
    )
    .all(rep.from, rep.to);
  const added = db
    .prepare("SELECT name, type, status, unit FROM weapons WHERE date(created_at, 'localtime') BETWEEN ? AND ?")
    .all(rep.from, rep.to);
  const groups = new Map();
  const addTo = (list, note) =>
    list.forEach((w) => {
      const g = gradeOf(w.status);
      const key = `${note}\u0000${w.name.normalize('NFC').toLocaleLowerCase('vi')}\u0000${g}`;
      if (!groups.has(key)) groups.set(key, { name: w.name, dvt: dvtOf(w), grade: g, qty: 0, note, units: new Set() });
      const x = groups.get(key);
      x.qty++;
      x.units.add(w.unit);
    });
  addTo(returned, 'Thu hồi sau mượn');
  addTo(added, 'Nhập mới');
  const items = [...groups.values()];
  const fromUnits = [...new Set(returned.map((w) => w.unit))].join(', ');

  put(ws, 1, 1, 4, unitLabel.toUpperCase(), { bold: true }, { horizontal: 'center' });
  put(ws, 1, 5, 8, 'Mẫu số: 29/18/QK-ĐD', { bold: true }, { horizontal: 'right' });
  put(ws, 2, 5, 8, 'Khổ giấy: 19 x 27', {}, { horizontal: 'right' });
  put(ws, 3, 1, 4, 'LỆNH NHẬP KHO', { bold: true, size: 16 }, { horizontal: 'right' });
  put(ws, 3, 5, 8, 'Số: ………………', {}, { horizontal: 'right' });
  ws.getRow(3).height = 26;
  put(ws, 5, 1, 5, `Căn cứ: ${DOTS}${DOTS}`);
  put(ws, 5, 6, 8, 'Đơn vị nhập: Kho');
  put(ws, 6, 1, 5, `Về việc: Thu hồi / nhập mới vũ khí - trang bị ${rep.label.toLowerCase()}`);
  put(ws, 6, 6, 8, `Đơn vị xuất: ${fromUnits || '…………'}`);
  put(ws, 7, 1, 5, `Giá trị đến ngày: ${dateWords(rep.to)}`);
  put(ws, 7, 6, 8, 'Đơn vị vận chuyển: …………');
  put(ws, 8, 6, 8, 'Phương tiện vận chuyển: …………');

  const head = 10;
  twoRowHead(ws, head, [
    { header: 'TT' },
    { header: 'TÊN VẬT PHẨM' },
    { header: 'Đơn vị tính' },
    { header: 'Phải nhập', sub: ['Phân cấp', 'Số lượng'] },
    { header: 'Thực nhập', sub: ['Phân cấp', 'Số lượng'] },
    { header: 'Ghi chú' },
  ]);
  let r = head + 2;
  const totalRows = Math.max(items.length + 2, 10);
  for (let i = 0; i < totalRows; i++, r++) {
    const x = items[i];
    if (x) [i + 1, x.name, x.dvt, x.grade, x.qty, x.grade, x.qty, x.note].forEach((v, k) => (ws.getCell(r, k + 1).value = v));
    boxRange(ws, r, r, 1, 8);
    [1, 3, 4, 5, 6, 7].forEach((c) => (ws.getCell(r, c).alignment = { horizontal: 'center', vertical: 'middle' }));
  }
  // Người viết lệnh (góc dưới bảng)
  put(ws, r, 4, 8, 'NGƯỜI VIẾT LỆNH', { bold: true }, { horizontal: 'center' });
  put(ws, r + 4, 4, 8, author, { bold: true }, { horizontal: 'center' });
  r += 6;
  put(ws, r++, 1, 8, 'Tiếp theo tờ: ……………………………………………………');
  put(ws, r, 1, 5, `Tổng số khoản trong tờ phiếu này: ${String(items.length).padStart(2, '0')} khoản.`);
  put(ws, r++, 6, 8, `Tổng số lượng: ${items.reduce((a, x) => a + x.qty, 0)}`);
  put(ws, r++, 1, 8, 'Ghi chú: ………………………………………………………………………………');
  r++;
  put(ws, r, 1, 4, 'Đơn vị nhập: Đã thực hiện xong ngày ……/……/………', { bold: true });
  put(ws, r++, 5, 8, `Ngày …… tháng …… năm ${todayStr().slice(0, 4)}`, { italic: true }, { horizontal: 'center' });
  put(ws, r, 1, 2, 'Họ tên, cấp bậc người giao', { bold: true }, { horizontal: 'center' });
  put(ws, r, 3, 5, 'Người nhận phiếu', { bold: true }, { horizontal: 'center' });
  put(ws, r, 6, 8, 'CHỈ HUY ĐƠN VỊ', { bold: true }, { horizontal: 'center' });
}

/** Mẫu số 11/18/QK-VK — BIÊN BẢN BÀN GIAO VŨ KHÍ, KHÍ TÀI: mỗi lần giao (người nhận + ngày) trong kỳ là 1 biên bản (1 trang). */
function sheetBanGiao(wb, rep, { unitLabel, author }) {
  const ws = wb.addWorksheet('Biên bản bàn giao', {
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ showGridLines: false }],
  });
  ws.columns = [6, 30, 8, 9, 9, 13, 30].map((width) => ({ width }));
  const n = 7;
  const groups = new Map();
  for (const l of rep.loans) {
    const key = `${l.borrower}\u0000${l.borrow_at.slice(0, 10)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(l);
  }
  const list = groups.size ? [...groups.values()] : [[]]; // không có lượt giao nào → in 1 mẫu trống
  const status = new Map(db.prepare('SELECT serial, status FROM weapons').all().map((w) => [w.serial, w.status]));

  let r = 1;
  list.forEach((loans, idx) => {
    const first = loans[0];
    const day = first ? first.borrow_at.slice(0, 10) : '';
    put(ws, r, 1, 2, unitLabel.toUpperCase(), { bold: true, size: 11 }, { horizontal: 'center' });
    put(ws, r, 3, 6, 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', { bold: true, size: 11 }, { horizontal: 'center' });
    put(ws, r, 7, 7, 'Mẫu số: 11/18/QK-VK', { bold: true, size: 11 }, { horizontal: 'right' });
    r++;
    put(ws, r, 3, 6, 'Độc lập – Tự do – Hạnh phúc', { bold: true, size: 11, underline: true }, { horizontal: 'center' });
    put(ws, r, 7, 7, 'Khổ giấy: 21x29,7', { size: 11 }, { horizontal: 'right' });
    r++;
    put(ws, r, 1, 2, 'Số: …………', { size: 11 }, { horizontal: 'center' });
    put(ws, r, 3, 7, day ? `………, ${dateWords(day)}` : '………, ngày …… tháng …… năm ………', { italic: true, size: 11 }, { horizontal: 'center' });
    r += 2;
    put(ws, r++, 1, n, 'BIÊN BẢN', { bold: true, size: 14 }, { horizontal: 'center' });
    put(ws, r++, 1, n, 'Bàn giao vũ khí, khí tài', { bold: true, underline: true }, { horizontal: 'center' });
    r++;
    put(ws, r++, 1, n, `Theo lệnh ${DOTS}${DOTS}`);
    put(ws, r++, 1, n, `${day ? dateWords(day).replace(/^n/, 'N') : 'Ngày …… tháng …… năm ………'} về việc: ${first?.purpose || DOTS}`);
    put(ws, r, 1, 4, `- Họ và tên người giao: ${personName(first?.recorded_by) || author}`);
    put(ws, r++, 5, n, `Cấp bậc: ${DOTS}`);
    put(ws, r, 1, 4, `   Chức vụ: ${DOTS}`);
    put(ws, r++, 5, n, `Đơn vị: ${unitLabel}`);
    put(ws, r, 1, 4, `- Họ và tên người nhận: ${first?.borrower || DOTS}`);
    put(ws, r++, 5, n, `Cấp bậc: ${DOTS}`);
    put(ws, r, 1, 4, `   Chức vụ: ${DOTS}`);
    put(ws, r++, 5, n, `Đơn vị: ${first ? [...new Set(loans.map((l) => l.unit))].join(', ') : DOTS}`);
    r++;
    put(ws, r++, 1, n, '1. NỘI DUNG BÀN GIAO VÀ TÌNH HÌNH SỐ LƯỢNG, CHẤT LƯỢNG', { bold: true }, { horizontal: 'center' });
    ['STT', 'TÊN VŨ KHÍ, KHÍ TÀI', 'ĐVT', 'SỐ LƯỢNG', 'PHÂN CẤP', 'SỐ HIỆU', 'TÌNH TRẠNG CHẤT LƯỢNG\n(Tốt, xấu, hư hỏng, thiếu, đủ các chi tiết, bộ phận của vũ khí, khí tài)'].forEach(
      (h, k) => put(ws, r, k + 1, k + 1, h),
    );
    boxRange(ws, r, r, 1, n, { head: true });
    ws.getRow(r).height = 48;
    r++;
    const lines = Math.max(loans.length + 2, 12);
    for (let i = 0; i < lines; i++, r++) {
      const l = loans[i];
      if (l)
        [i + 1, l.name, dvtOf(l), 1, gradeOf(status.get(l.serial)), l.serial, l.return_status || 'Tốt, đủ phụ kiện'].forEach(
          (v, k) => (ws.getCell(r, k + 1).value = v),
        );
      boxRange(ws, r, r, 1, n);
      [1, 3, 4, 5, 6].forEach((c) => (ws.getCell(r, c).alignment = { horizontal: 'center', vertical: 'middle' }));
    }
    r++;
    put(ws, r, 1, 3, 'NGƯỜI GIAO', { bold: true }, { horizontal: 'center' });
    put(ws, r, 4, 5, 'ĐẠI DIỆN CHỈ HUY', { bold: true }, { horizontal: 'center' });
    put(ws, r++, 6, 7, 'NGƯỜI NHẬN', { bold: true }, { horizontal: 'center' });
    put(ws, r, 1, 3, '(Ký, ghi rõ họ tên)', { italic: true, size: 10 }, { horizontal: 'center' });
    put(ws, r, 4, 5, '(Ký, ghi rõ họ tên)', { italic: true, size: 10 }, { horizontal: 'center' });
    put(ws, r++, 6, 7, '(Ký, ghi rõ họ tên)', { italic: true, size: 10 }, { horizontal: 'center' });
    r += 3;
    put(ws, r, 1, 3, personName(first?.recorded_by), { bold: true }, { horizontal: 'center' });
    put(ws, r, 6, 7, first?.borrower || '', { bold: true }, { horizontal: 'center' });
    if (idx < list.length - 1) {
      ws.getRow(r).addPageBreak();
      r += 2;
    }
  });
}

r.get('/export.xlsx', ah(async (req, res) => {
  const rep = buildReport(req.query.period || 'week', req.query.date);
  const unitLabel = req.user.unitLabel || 'Đơn vị';
  const author = req.user.fullName || req.user.username;
  const kind = rep.period === 'week' ? 'TUẦN' : 'THÁNG';
  const sub = `${rep.label} (từ ${fmt(rep.from)} đến ${fmt(rep.to)})`;
  const base = { unitLabel, author };

  const wb = new ExcelJS.Workbook();
  wb.creator = author;
  wb.created = new Date();

  const statusCols = rep.statuses.map((s) => ({ header: s, width: 12 }));
  const groupSheet = (rows, label) => ({
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: label, key: 'name', width: 26 },
      { header: 'Tổng số', key: 'total', width: 10 },
      ...statusCols.map((c, i) => ({ ...c, key: (x) => x.byStatus[i] })),
    ],
    rows,
    totalRow: ['', 'Cộng', rep.total, ...rep.statuses.map((_, i) => rows.reduce((a, x) => a + x.byStatus[i], 0))],
  });

  addSheet(wb, 'Tổng hợp theo loại', {
    ...base,
    title: `BÁO CÁO SỐ LƯỢNG VŨ KHÍ - TRANG BỊ ${kind}`,
    sub: `${sub} — số liệu tại thời điểm lập: ${fmtDT(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString())}`,
    ...groupSheet(rep.byType, 'Loại vũ khí - trang bị'),
  });
  addSheet(wb, 'Tổng hợp theo đơn vị', {
    ...base,
    title: `SỐ LƯỢNG VŨ KHÍ - TRANG BỊ THEO ĐƠN VỊ ${kind}`,
    sub,
    ...groupSheet(rep.byUnit, 'Đơn vị quản lý'),
  });

  const a = rep.activity;
  addSheet(wb, 'Hoạt động trong kỳ', {
    ...base,
    title: `TÌNH HÌNH BẢO DƯỠNG - MƯỢN TRẢ ${kind}`,
    sub,
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: 'Nội dung', key: 'k', width: 46 },
      { header: 'Số lượng', key: 'v', width: 12 },
    ],
    rows: [
      { k: 'Lượt bảo dưỡng đã thực hiện', v: a.maintenance },
      ...a.maintenanceByResult.map((x) => ({ k: `   – Kết quả "${x.result}"`, v: x.count })),
      { k: 'Lượt mượn / bàn giao', v: a.borrowed },
      { k: 'Lượt trả', v: a.returned },
      { k: 'Vũ khí quá hạn bảo dưỡng (hiện tại)', v: rep.overdue },
      { k: `Vũ khí sắp đến hạn bảo dưỡng trong ${SOON_THRESHOLD_DAYS} ngày (hiện tại)`, v: rep.soon },
      { k: 'Vũ khí đang mượn chưa trả (hiện tại)', v: rep.unreturned.length },
      { k: 'Vũ khí nhập mới', v: a.added },
      { k: 'Vũ khí thanh lý', v: a.retired },
    ],
  });

  addSheet(wb, 'Đến hạn bảo dưỡng', {
    ...base,
    title: 'DANH SÁCH VŨ KHÍ - TRANG BỊ THEO HẠN BẢO DƯỠNG',
    sub: `Sắp xếp theo hạn bảo dưỡng tiếp theo, quá hạn lên đầu — tính đến ${fmt(todayStr())}`,
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: 'Mã QR', key: 'code', width: 12 },
      { header: 'Tên vũ khí', key: 'name', width: 24 },
      { header: 'Loại', key: 'type', width: 14 },
      { header: 'Số hiệu', key: 'serial', width: 12 },
      { header: 'Đơn vị', key: 'unit', width: 14 },
      { header: 'Người chịu trách nhiệm', key: 'responsible', width: 22 },
      { header: 'Bảo dưỡng gần nhất', key: (w) => fmt(w.last_maint), width: 13, align: 'center' },
      { header: 'Hạn tiếp theo', key: (w) => fmt(w.next_maint), width: 13, align: 'center' },
      { header: 'Còn (ngày)', key: 'daysLeft', width: 9 },
      { header: 'Mức', key: 'level', width: 13, align: 'center' },
    ],
    rows: rep.due,
    rowFill: (w) => FILLS[w.level],
  });

  addSheet(wb, 'Chưa trả', {
    ...base,
    title: 'DANH SÁCH VŨ KHÍ - TRANG BỊ ĐANG MƯỢN, CHƯA TRẢ',
    sub: `Tính đến ${fmtDT(new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString())}`,
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: 'Mã QR', key: 'code', width: 12 },
      { header: 'Tên vũ khí', key: 'name', width: 24 },
      { header: 'Số hiệu', key: 'serial', width: 12 },
      { header: 'Đơn vị', key: 'unit', width: 14 },
      { header: 'Người mượn', key: 'borrower', width: 22 },
      { header: 'Mục đích', key: 'purpose', width: 14 },
      { header: 'Thời gian mượn', key: (l) => fmtDT(l.borrow_at), width: 17, align: 'center' },
      { header: 'Đã mượn', key: (l) => (l.hoursOut >= 24 ? `${Math.floor(l.hoursOut / 24)} ngày ${l.hoursOut % 24} giờ` : `${l.hoursOut} giờ`), width: 14, align: 'center' },
      { header: 'Người ghi', key: 'recorded_by', width: 18 },
    ],
    rows: rep.unreturned,
  });

  addSheet(wb, 'Sổ bảo dưỡng trong kỳ', {
    ...base,
    title: `SỔ BẢO DƯỠNG ${kind}`,
    sub,
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: 'Ngày', key: (m) => fmt(m.date), width: 12, align: 'center' },
      { header: 'Mã QR', key: 'code', width: 12 },
      { header: 'Tên vũ khí', key: 'name', width: 22 },
      { header: 'Số hiệu', key: 'serial', width: 12 },
      { header: 'Nội dung', key: 'content', width: 30 },
      { header: 'Người thực hiện', key: 'worker', width: 20 },
      { header: 'Kết quả', key: 'result', width: 13 },
      { header: 'Hạn tiếp theo', key: (m) => fmt(m.next_date), width: 13, align: 'center' },
    ],
    rows: rep.maintenance,
  });

  addSheet(wb, 'Mượn - trả trong kỳ', {
    ...base,
    title: `SỔ MƯỢN - TRẢ ${kind}`,
    sub,
    columns: [
      { header: 'STT', key: '#', width: 6 },
      { header: 'Mã QR', key: 'code', width: 12 },
      { header: 'Tên vũ khí', key: 'name', width: 22 },
      { header: 'Số hiệu', key: 'serial', width: 12 },
      { header: 'Người mượn', key: 'borrower', width: 20 },
      { header: 'Mục đích', key: 'purpose', width: 14 },
      { header: 'Mượn lúc', key: (l) => fmtDT(l.borrow_at), width: 17, align: 'center' },
      { header: 'Trả lúc', key: (l) => fmtDT(l.return_at), width: 17, align: 'center' },
      { header: 'Tình trạng khi trả', key: 'return_status', width: 16 },
      { header: 'Trạng thái', key: 'status', width: 12 },
    ],
    rows: rep.loans,
  });

  // Các mẫu biểu theo quy định
  sheetThucLuc(wb, rep, base);
  sheetNhapKho(wb, rep, base);
  sheetBanGiao(wb, rep, base);

  const file = `BaoCao_VKTB_${rep.period === 'week' ? 'Tuan' : 'Thang'}_${rep.from}_${rep.to}.xlsx`;
  res.set({
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${file}"`,
    'Cache-Control': 'no-store',
  });
  await wb.xlsx.write(res);
  res.end();
}));

export default r;

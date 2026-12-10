import { BACKEND_DIR } from './env.js';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_WEAPON_TYPES, MAINT_INTERVAL_DAYS, UNITS } from './constants.js';

export const DB_PATH = path.resolve(BACKEND_DIR, process.env.DB_PATH || './data/army.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS weapons (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,           -- mã QR, vd QRCB-001
  name         TEXT NOT NULL,
  serial       TEXT NOT NULL UNIQUE,           -- số hiệu, vd VN-001
  type         TEXT NOT NULL,
  unit         TEXT NOT NULL,
  responsible  TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'Tốt',
  last_maint   TEXT NOT NULL,                  -- YYYY-MM-DD
  next_maint   TEXT NOT NULL,                  -- YYYY-MM-DD
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS maintenance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  weapon_id   INTEGER NOT NULL REFERENCES weapons(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,
  content     TEXT NOT NULL,
  worker      TEXT NOT NULL,
  result      TEXT NOT NULL,
  next_date   TEXT NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_maint_weapon ON maintenance(weapon_id, date);

CREATE TABLE IF NOT EXISTS loans (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  weapon_id      INTEGER NOT NULL REFERENCES weapons(id) ON DELETE CASCADE,
  borrower       TEXT NOT NULL,
  purpose        TEXT NOT NULL,
  borrow_at      TEXT NOT NULL,                -- YYYY-MM-DDTHH:MM
  return_at      TEXT,
  return_status  TEXT,
  status         TEXT NOT NULL DEFAULT 'Đang mượn',
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_loans_weapon ON loans(weapon_id, borrow_at);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
`);

// ---- Migration: cột ảnh minh hoạ (DB cũ chưa có) ----
if (!db.prepare('PRAGMA table_info(weapons)').all().some((c) => c.name === 'photo')) {
  db.exec('ALTER TABLE weapons ADD COLUMN photo TEXT');
}

// ---- Migration: thanh lý (thay cho xoá hẳn), người ghi phiếu ----
const addColumns = (table, cols) => {
  const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
  for (const [name, def] of cols) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${def}`);
};
addColumns('weapons', [['retired_at', 'TEXT'], ['retired_reason', 'TEXT']]);
addColumns('maintenance', [['recorded_by', 'TEXT']]);
addColumns('loans', [['recorded_by', 'TEXT'], ['returned_by', 'TEXT']]);

// ---- Nhật ký thao tác ----
db.exec(`
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  at         TEXT NOT NULL DEFAULT (datetime('now')),   -- UTC
  user_id    INTEGER,                                  -- không FK: giữ nhật ký kể cả khi xoá tài khoản
  actor      TEXT NOT NULL,                            -- "Họ tên (username)" tại thời điểm thao tác
  action     TEXT NOT NULL,                            -- vd weapon.update, loan.return
  entity     TEXT,                                     -- mã xe / tên đăng nhập / tên loại
  summary    TEXT NOT NULL,
  detail     TEXT                                      -- JSON (vd các trường đã đổi)
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
`);

// ---- Tài khoản, phiên đăng nhập, danh mục loại xe ----
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  password_hash TEXT NOT NULL,                  -- scrypt$<salt hex>$<hash hex>
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,                 -- sha256 của token trong cookie (DB lộ cũng không dùng lại được)
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,                    -- ISO
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS weapon_types (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Lần đầu: nạp danh mục loại từ danh sách mặc định + các loại đang có trong bảng weapons.
if (db.prepare('SELECT COUNT(*) AS n FROM weapon_types').get().n === 0) {
  const ins = db.prepare('INSERT OR IGNORE INTO weapon_types (name) VALUES (?)');
  db.transaction(() => {
    for (const t of DEFAULT_WEAPON_TYPES) ins.run(t);
    for (const { type } of db.prepare('SELECT DISTINCT type FROM weapons').all()) ins.run(type);
  })();
}

/** Danh sách tên loại xe hiện có (theo thứ tự tạo). */
export const weaponTypeNames = () => db.prepare('SELECT name FROM weapon_types ORDER BY id').pluck().all();
// SQLite NOCASE chỉ gộp hoa/thường cho chữ ASCII → so sánh tiếng Việt (Ố/ố, Á/á…) làm ở JS.
export const typeKey = (s) => String(s).normalize('NFC').toLocaleLowerCase('vi');
/** Loại trong danh mục trùng tên (không phân biệt hoa thường, kể cả chữ có dấu) → { id, name }, hoặc undefined. */
export const findWeaponTypeRow = (name) =>
  db.prepare('SELECT id, name FROM weapon_types').all().find((t) => typeKey(t.name) === typeKey(name));
/** Trả về tên loại đúng như trong danh mục, hoặc undefined. */
export const findWeaponType = (name) => findWeaponTypeRow(name)?.name;

// ---- Danh mục đơn vị quản lý (admin thêm / đổi tên / xoá ở trang "Đơn vị") ----
db.exec(`
CREATE TABLE IF NOT EXISTS units (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
// Lần đầu tạo bảng: nạp danh sách mặc định (constants.UNITS). Đơn vị cũ đang gán cho xe vẫn giữ nguyên trên xe đó.
if (db.prepare('SELECT COUNT(*) AS n FROM units').get().n === 0) {
  const ins = db.prepare('INSERT OR IGNORE INTO units (name) VALUES (?)');
  db.transaction(() => UNITS.forEach((u) => ins.run(u)))();
}
/** Tên các đơn vị trong danh mục (theo thứ tự tạo). */
export const unitNames = () => db.prepare('SELECT name FROM units ORDER BY id').pluck().all();
/** Đơn vị trùng tên (không phân biệt hoa thường, kể cả chữ có dấu) → { id, name }, hoặc undefined. */
export const findUnitRow = (name) => db.prepare('SELECT id, name FROM units').all().find((u) => typeKey(u.name) === typeKey(name));

// ---- Thư mục lưu ảnh xe ----
export const UPLOAD_DIR = path.resolve(BACKEND_DIR, process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads'));
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

/** Xoá 1 file ảnh trong UPLOAD_DIR (bỏ qua nếu không có). */
export const removePhoto = (name) => {
  if (name) fs.rmSync(path.join(UPLOAD_DIR, path.basename(name)), { force: true });
};
/** Xoá toàn bộ ảnh đã upload. */
export const clearUploads = () => {
  for (const f of fs.readdirSync(UPLOAD_DIR)) fs.rmSync(path.join(UPLOAD_DIR, f), { force: true });
};

// ---- Thông tin riêng của xe (không bắt buộc; xe thường để trống). Tên trường API → tên cột ----
export const EXTRA_FIELDS = {
  model: 'model',                    // kiểu xe, vd URAL 432007-10
  frameNo: 'frame_no',               // số khung
  engineNo: 'engine_no',             // số máy
  usageState: 'usage_state',         // trạng thái sử dụng
  recordNo: 'record_no',             // số lý lịch xe
  inspectNo: 'inspect_no',           // số giấy kiểm định
  inspectDue: 'inspect_due',         // hạn kiểm định, YYYY-MM
  inspectUnit: 'inspect_unit',       // đơn vị kiểm định
  licenseNo: 'license_no',           // số GPLX
  licenseDue: 'license_due',         // hạn GPLX, YYYY-MM
  licensePlace: 'license_place',     // nơi cấp GPLX
  receivedDate: 'received_date',     // ngày nhận xe, YYYY-MM-DD
  decisionNo: 'decision_no',         // số quyết định
  decisionSigner: 'decision_signer', // người ký quyết định
  insuranceNo: 'insurance_no',       // số hợp đồng / giấy bảo hiểm
  insuranceDue: 'insurance_due',     // hạn bảo hiểm, YYYY-MM-DD
};
addColumns('weapons', Object.values(EXTRA_FIELDS).map((c) => [c, "TEXT NOT NULL DEFAULT ''"]));

// ---- Số liệu vận hành của xe (số, mặc định 0). Tên trường API → tên cột ----
export const NUM_FIELDS = {
  odometer: 'odometer',          // số km đồng hồ hiện tại
  fuelRate: 'fuel_rate',         // mức tiêu hao định mức, lít / 100 km (dùng để ước tính dầu)
  maintKm: 'maint_km',           // chu kỳ bảo dưỡng theo km (0 = không theo dõi theo km)
  lastMaintKm: 'last_maint_km',  // số km tại lần bảo dưỡng gần nhất
};
addColumns('weapons', Object.values(NUM_FIELDS).map((c) => [c, 'REAL NOT NULL DEFAULT 0']));
addColumns('maintenance', [['cost', 'REAL NOT NULL DEFAULT 0'], ['odometer', 'REAL']]);

// ---- Nhật ký chạy xe: nhập số km → ước tính nhiên liệu (km × mức tiêu hao / 100) hoặc nhập số lít thực đổ ----
db.exec(`
CREATE TABLE IF NOT EXISTS trips (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  weapon_id     INTEGER NOT NULL REFERENCES weapons(id) ON DELETE CASCADE,
  date          TEXT NOT NULL,                 -- YYYY-MM-DD
  driver        TEXT NOT NULL,
  purpose       TEXT NOT NULL DEFAULT '',
  km            REAL NOT NULL,
  fuel_liters   REAL NOT NULL DEFAULT 0,
  fuel_actual   INTEGER NOT NULL DEFAULT 0,    -- 1 = số lít thực tế, 0 = ước tính theo định mức
  fuel_cost     REAL NOT NULL DEFAULT 0,       -- thành tiền nhiên liệu (đồng), 0 nếu chưa nhập giá
  note          TEXT NOT NULL DEFAULT '',
  recorded_by   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_trips_weapon ON trips(weapon_id, date);
CREATE INDEX IF NOT EXISTS idx_trips_date ON trips(date);
`);

// ---- Cài đặt do admin chỉnh (key/value) ----
db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
/** Chu kỳ bảo dưỡng theo ngày: admin đặt, chưa đặt thì dùng mặc định trong constants. */
export function maintIntervalDays() {
  const v = Number(db.prepare("SELECT value FROM settings WHERE key='maint_interval_days'").pluck().get());
  return Number.isInteger(v) && v >= 1 ? v : MAINT_INTERVAL_DAYS;
}

export const mapTrip = (r) =>
  r && {
    id: r.id,
    weaponId: r.weapon_id,
    weaponCode: r.weapon_code,
    weaponName: r.weapon_name,
    weaponSerial: r.weapon_serial,
    date: r.date,
    driver: r.driver,
    purpose: r.purpose,
    km: r.km,
    fuelLiters: r.fuel_liters,
    fuelActual: !!r.fuel_actual,
    fuelCost: r.fuel_cost,
    note: r.note,
    recordedBy: r.recorded_by || null,
    createdAt: r.created_at,
  };
export const TRIP_SELECT = `
  SELECT t.*, w.code AS weapon_code, w.name AS weapon_name, w.serial AS weapon_serial
  FROM trips t JOIN weapons w ON w.id = t.weapon_id`;

// ---- Row mappers (snake_case DB -> camelCase API) ----
export const mapWeapon = (r) =>
  r && {
    id: r.id,
    code: r.code,
    name: r.name,
    serial: r.serial,
    type: r.type,
    unit: r.unit,
    responsible: r.responsible,
    status: r.status,
    last: r.last_maint,
    next: r.next_maint,
    photo: r.photo ? `/api/uploads/${r.photo}` : null,
    retired: !!r.retired_at,
    retiredAt: r.retired_at || null,
    retiredReason: r.retired_reason || null,
    publicToken: r.public_token || null,
    ...Object.fromEntries(Object.entries(EXTRA_FIELDS).map(([k, c]) => [k, r[c] || ''])),
    ...Object.fromEntries(Object.entries(NUM_FIELDS).map(([k, c]) => [k, r[c] || 0])),
    nextMaintKm: r.maint_km > 0 ? r.last_maint_km + r.maint_km : null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };

export const mapMaint = (r) =>
  r && {
    id: r.id,
    weaponId: r.weapon_id,
    weaponCode: r.weapon_code,
    weaponName: r.weapon_name,
    date: r.date,
    content: r.content,
    worker: r.worker,
    result: r.result,
    nextDate: r.next_date,
    cost: r.cost || 0,
    odometer: r.odometer ?? null,
    recordedBy: r.recorded_by || null,
    createdAt: r.created_at,
  };

export const mapLoan = (r) =>
  r && {
    id: r.id,
    weaponId: r.weapon_id,
    weaponCode: r.weapon_code,
    weaponName: r.weapon_name,
    borrower: r.borrower,
    purpose: r.purpose,
    borrowAt: r.borrow_at,
    returnAt: r.return_at || '',
    returnStatus: r.return_status || '',
    status: r.status,
    recordedBy: r.recorded_by || null,
    returnedBy: r.returned_by || null,
    dueAt: r.due_at || '',
    createdAt: r.created_at,
  };

export const MAINT_SELECT = `
  SELECT m.*, w.code AS weapon_code, w.name AS weapon_name
  FROM maintenance m JOIN weapons w ON w.id = m.weapon_id`;

export const LOAN_SELECT = `
  SELECT l.*, w.code AS weapon_code, w.name AS weapon_name
  FROM loans l JOIN weapons w ON w.id = l.weapon_id`;

// ---- Migration: phiên hiệu đơn vị riêng cho từng tài khoản (hiện trên đầu trang) ----
addColumns('users', [['unit_label', "TEXT NOT NULL DEFAULT ''"]]);

// ---- Migration: mã bí mật cho link công khai trên tem QR (/w/<token>) ----
// Ngẫu nhiên 96 bit → không đoán / dò lần lượt được như QRCB-001, 002...
// Trigger tự cấp mã cho xe mới thêm; đổi mã QRCB không làm đổi link (không cần in lại tem).
addColumns('weapons', [['public_token', 'TEXT']]);
db.exec(`
  UPDATE weapons SET public_token = lower(hex(randomblob(12))) WHERE public_token IS NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS weapons_public_token ON weapons(public_token);
  CREATE TRIGGER IF NOT EXISTS weapons_public_token_ins AFTER INSERT ON weapons WHEN NEW.public_token IS NULL
  BEGIN UPDATE weapons SET public_token = lower(hex(randomblob(12))) WHERE id = NEW.id; END;
`);

// ---- Migration: bỏ tình trạng "Hỏng", thay bằng phân cấp chất lượng (Phân cấp 2–5) ----
db.prepare("UPDATE weapons SET status = 'Phân cấp 5', updated_at = datetime('now') WHERE status = 'Hỏng'").run();

// ---- Migration: hẹn giờ trả cho phiếu mượn (quá giờ → cảnh báo) ----
addColumns('loans', [['due_at', 'TEXT']]);

// ---- Kiểm đếm xe bằng quét QR: mỗi đợt kiểm đếm + danh sách xe tại thời điểm bắt đầu ----
db.exec(`
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  finished_at TEXT,
  started_by TEXT,
  finished_by TEXT
);
CREATE TABLE IF NOT EXISTS check_items (
  check_id INTEGER NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  weapon_id INTEGER NOT NULL REFERENCES weapons(id),
  status_at_start TEXT NOT NULL,
  checked_at TEXT,
  method TEXT,
  checked_by TEXT,
  PRIMARY KEY (check_id, weapon_id)
);
`);

// ---- Tin nhắn giữa các tài khoản (xoá tài khoản → xoá luôn tin nhắn của tài khoản đó) ----
db.exec(`
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(from_id, to_id, id);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(to_id, read_at);
`);

// Bộ dữ liệu mẫu: 16 xe, phiếu bảo dưỡng, phiếu điều xe và nhật ký chạy xe.
// Ngày được tính tương đối so với hôm nay để luôn có cảnh báo (bảo dưỡng, km, đăng kiểm, bảo hiểm).
import { dayOffset, dateTimeOffset } from './utils.js';

const PEOPLE = [
  'Nguyễn Văn An', 'Trần Văn Bình', 'Lê Văn Cường', 'Phạm Văn Dũng', 'Hoàng Văn Em', 'Vũ Văn Phúc',
  'Đỗ Văn Giang', 'Bùi Văn Hưng', 'Ngô Văn Khánh', 'Đặng Văn Long', 'Dương Văn Minh', 'Lý Văn Nam',
];
const ym = (offsetDays) => dayOffset(offsetDays).slice(0, 7);

// [tên, loại, mức tiêu hao L/100km, chu kỳ bảo dưỡng km, hãng, model]
const MODELS = [
  ['Toyota Fortuner', 'Xe con', 11, 5000, 'Toyota', 'Fortuner 2.4G'],
  ['Toyota Innova', 'Xe con', 9, 5000, 'Toyota', 'Innova E'],
  ['Hyundai Solati', 'Xe khách', 13, 7500, 'Hyundai', 'Solati 16 chỗ'],
  ['Thaco Universe', 'Xe khách', 22, 10000, 'Thaco', 'Universe 45 chỗ'],
  ['Hyundai Porter', 'Xe tải', 12, 7500, 'Hyundai', 'Porter H150'],
  ['Isuzu FRR', 'Xe tải', 18, 10000, 'Isuzu', 'FRR90'],
  ['UAZ 469', 'Xe chuyên dùng', 16, 5000, 'UAZ', '469B'],
  ['Honda Wave', 'Xe máy', 2, 3000, 'Honda', 'Wave Alpha'],
];

export function buildSeed() {
  const weapons = [];
  const add = (n, status, nextOffset, odo, sinceMaintKm, docs) => {
    const m = MODELS[(n - 1) % MODELS.length];
    weapons.push({
      code: `QRCB-${String(n).padStart(3, '0')}`,
      name: m[0],
      serial: `29A-${String(100 + n * 7).padStart(3, '0')}.${String(10 + n * 3).padStart(2, '0')}`,
      type: m[1],
      unit: n <= 6 ? 'Trung đội 1' : n <= 11 ? 'Trung đội 2' : 'Khối Đại đội',
      responsible: PEOPLE[(n - 1) % PEOPLE.length],
      status,
      last: dayOffset(-30),
      next: dayOffset(nextOffset),
      odometer: odo,
      fuel_rate: m[2],
      maint_km: m[3],
      last_maint_km: odo - sinceMaintKm,
      inspect_due: docs.inspect,
      insurance_due: docs.insurance,
    });
  };
  const ok = { inspect: ym(200), insurance: dayOffset(240) };
  for (let n = 1; n <= 16; n++) {
    const odo = 12000 + n * 3700;
    let docs = ok;
    let since = 1500 + n * 120;
    let next = 100 + n * 5;
    let status = 'Tốt';
    if (n === 2) since = 5100;                                   // quá km bảo dưỡng
    if (n === 3) since = 7200;                                   // sắp tới km (chu kỳ 7500)
    if (n === 5) docs = { inspect: ym(-40), insurance: dayOffset(240) };  // đăng kiểm quá hạn
    if (n === 6) docs = { inspect: ym(200), insurance: dayOffset(12) };   // bảo hiểm sắp hết
    if (n === 8) docs = { inspect: ym(15), insurance: dayOffset(-5) };    // bảo hiểm quá hạn
    if (n === 9) next = -3;                                       // quá hạn bảo dưỡng theo ngày
    if (n === 10) next = 5;                                       // sắp đến hạn theo ngày
    if (n === 4) { status = 'Đang bảo dưỡng'; next = 2; }
    if (n === 7) status = 'Đang mượn';
    if (n === 12) status = 'Phân cấp 4';
    add(n, status, next, odo, since, docs);
  }

  const maintenance = [
    { weaponCode: 'QRCB-001', date: dayOffset(-30), content: 'Thay dầu động cơ, lọc dầu, lọc gió; kiểm tra phanh', worker: 'Nguyễn Văn An', result: 'Đạt', nextDate: dayOffset(150), cost: 1850000, odometer: 15700 - 1620 },
    { weaponCode: 'QRCB-004', date: dayOffset(-1), content: 'Thay má phanh, kiểm tra hệ thống treo', worker: 'Trần Văn Bình', result: 'Đang theo dõi', nextDate: dayOffset(179), cost: 3200000, odometer: 26800 },
    { weaponCode: 'QRCB-002', date: dayOffset(-60), content: 'Bảo dưỡng 5.000 km: dầu máy, lọc nhiên liệu, đảo lốp', worker: 'Lê Văn Cường', result: 'Đạt', nextDate: dayOffset(120), cost: 2400000, odometer: 19400 - 5100 },
    { weaponCode: 'QRCB-005', date: dayOffset(-20), content: 'Sửa hệ thống điện, thay ắc quy', worker: 'Phạm Văn Dũng', result: 'Đạt', nextDate: dayOffset(160), cost: 2950000, odometer: 30100 - 1700 },
    { weaponCode: 'QRCB-009', date: dayOffset(-190), content: 'Thay dầu hộp số, kiểm tra côn', worker: 'Hoàng Văn Em', result: 'Đạt', nextDate: dayOffset(-3), cost: 1500000, odometer: 45100 - 1900 },
  ];

  const loans = [
    { weaponCode: 'QRCB-007', borrower: 'Trần Văn Bình', purpose: 'Công tác', borrowAt: dateTimeOffset(0, 7), returnAt: null, returnStatus: null, status: 'Đang mượn' },
    { weaponCode: 'QRCB-001', borrower: 'Nguyễn Văn An', purpose: 'Huấn luyện', borrowAt: dateTimeOffset(-2, 6), returnAt: dateTimeOffset(-1, 17), returnStatus: 'Tốt, đủ nhiên liệu', status: 'Đã trả' },
  ];

  // Nhật ký chạy xe 60 ngày gần đây: mỗi xe vài chuyến, nhiên liệu ước tính theo định mức, một số có số lít thực.
  const trips = [];
  const purposes = ['Đưa đón cán bộ', 'Công tác', 'Vận chuyển', 'Huấn luyện', 'Đi họp'];
  for (let n = 1; n <= 16; n++) {
    const w = weapons[n - 1];
    const count = n <= 12 ? 4 + (n % 4) : 2;
    for (let i = 0; i < count; i++) {
      const km = w.type === 'Xe máy' ? 12 + ((n + i) % 5) * 6 : 35 + ((n * 17 + i * 29) % 160);
      const actual = (n + i) % 4 === 0;
      const base = (km * w.fuel_rate) / 100;
      const liters = Math.round((actual ? base * 1.08 : base) * 10) / 10;
      trips.push({
        weaponCode: w.code, date: dayOffset(-(2 + ((i * 13 + n * 3) % 58))), driver: PEOPLE[(n + i) % PEOPLE.length],
        purpose: purposes[(n + i) % purposes.length], km, liters, actual: actual ? 1 : 0, fuelCost: Math.round(liters * 21500), note: '',
      });
    }
  }

  return { weapons, maintenance, loans, trips };
}

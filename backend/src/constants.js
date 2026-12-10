export const MAINT_INTERVAL_DAYS = 180; // chu kỳ bảo dưỡng theo thời gian (ngày) — xe quá hạn khi chưa bảo dưỡng trong ngần ấy ngày
export const DEFAULT_MAINT_KM = 5000; // chu kỳ bảo dưỡng theo số km (đặt riêng được cho từng xe)
export const SOON_KM = 500; // báo sắp đến kỳ bảo dưỡng khi còn dưới ngần ấy km
export const DOC_SOON_DAYS = 30; // báo sắp hết hạn giấy tờ (đăng kiểm, bảo hiểm, GPLX) trước ngần ấy ngày
export const SOON_THRESHOLD_DAYS = 7;

// Chỉ dùng để khởi tạo bảng weapon_types lần đầu — sau đó admin quản lý danh mục loại trên giao diện.
export const DEFAULT_WEAPON_TYPES = ['Xe con', 'Xe khách', 'Xe tải', 'Xe chuyên dùng', 'Xe máy'];
export const UNITS =['Đại đội 7', 'Đại đội 8', 'Đại đội 9', 'Tiểu đoàn 3'];
// Phân cấp chất lượng: Tốt (cấp 1) … Phân cấp 5. Chỉ "Tốt" và "Phân cấp 2" được xuất kho cho mượn.
export const GRADES = ['Phân cấp 2', 'Phân cấp 3', 'Phân cấp 4', 'Phân cấp 5'];
export const WEAPON_STATUSES = ['Tốt', 'Đang bảo dưỡng', ...GRADES, 'Đang mượn'];
export const LOANABLE_STATUSES = ['Tốt', 'Phân cấp 2'];
export const MAINT_RESULTS = ['Đạt', 'Đang theo dõi', 'Chưa đạt'];
export const LOAN_PURPOSES = ['Công tác', 'Huấn luyện', 'Diễn tập', 'Nhiệm vụ khác'];
export const LOAN_STATUSES = ['Đang mượn', 'Đã trả'];

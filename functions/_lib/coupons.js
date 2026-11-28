// Thư viện quản lý mã Coupon (tự tạo bảng D1, phân tích văn bản dán từ clipboard, phân loại 4 ngành hàng)

export const COUPON_CATEGORIES = [
  'Tivi / Loa',
  'Tủ lạnh',
  'Máy giặt / Máy sấy',
  'Gia dụng',
];

export async function ensureCouponsTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS coupons (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      coupon_date TEXT NOT NULL,
      model TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'claimed')),
      claimed_by INTEGER,
      claimed_by_name TEXT,
      claimed_at INTEGER,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (claimed_by) REFERENCES users(id) ON DELETE SET NULL
    )`
  ).run();

  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_coupons_lookup ON coupons(status, category, coupon_date, model)'
  ).run();
}

function normalizeVietnamese(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

export function detectCouponCategory(modelName) {
  const s = normalizeVietnamese(modelName);
  if (/(tivi|\btv\b|qned|oled|qled|mini led|soundbar|\bloa\b|karaoke|amply)/.test(s)) {
    return 'Tivi / Loa';
  }
  if (/(tu lanh|tu dong|tu mat|side by side|inverter.*lit)/.test(s)) {
    return 'Tủ lạnh';
  }
  if (/(may giat|may say|giat say|long ngang|long dung)/.test(s)) {
    return 'Máy giặt / Máy sấy';
  }
  return 'Gia dụng';
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function normalizeDateStr(raw) {
  const m = String(raw || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return 'Không rõ ngày';
  return `${pad2(m[1])}/${pad2(m[2])}/${m[3]}`;
}

/**
 * Phân tích văn bản dán từ clipboard, ví dụ:
 * Ngày 27/11/2026 : Mã Coupon 1 - dùng cho Tivi Mini LED Samsung UA65M8XHA: DMX442F8FTMH6VG
 */
export function parseCouponClipboardText(rawText, forcedCategory = 'AUTO') {
  const lines = String(rawText || '').split(/\r?\n/);
  const items = [];
  const seenCodes = new Set();
  let duplicateInText = 0;

  // Khớp dòng có dạng: Ngày DD/MM/YYYY : ... dùng cho <Model>: <Mã Coupon>
  const lineRegex =
    /Ngày\s+(\d{1,2}\/\d{1,2}\/\d{4})\s*[:\-]?\s*.*?(?:dùng\s+cho|cho)\s+(.+?)\s*:\s*([A-Za-z0-9_-]{6,})\s*$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = line.match(lineRegex);
    if (!match) continue;

    const couponDate = normalizeDateStr(match[1]);
    const model = match[2].trim().replace(/\s+/g, ' ');
    const code = match[3].trim().toUpperCase();

    if (!model || !code) continue;
    if (seenCodes.has(code)) {
      duplicateInText += 1;
      continue;
    }
    seenCodes.add(code);

    const category =
      forcedCategory && COUPON_CATEGORIES.includes(forcedCategory)
        ? forcedCategory
        : detectCouponCategory(model);

    items.push({
      category,
      coupon_date: couponDate,
      model,
      code,
    });
  }

  return { items, duplicateInText };
}

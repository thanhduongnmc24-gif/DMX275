import { jsonResponse, requireAdmin, requireAuth } from '../../_lib/auth.js';
import {
  COUPON_CATEGORIES,
  ensureCouponsTable,
  parseCouponClipboardText,
} from '../../_lib/coupons.js';

/**
 * GET /api/coupons?category=...&date=...
 * Trả về danh sách model còn mã (nhóm theo ngày & ngành) và các mã user hiện tại đã lấy
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const url = new URL(request.url);
  const category = (url.searchParams.get('category') || '').trim();
  const couponDate = (url.searchParams.get('date') || '').trim();

  // Lấy danh sách các ngày đang có mã khả dụng (ưu tiên lọc theo ngành nếu có)
  const dateWhere = category && category !== 'ALL' ? "WHERE status = 'available' AND category = ?" : "WHERE status = 'available'";
  const dateBinds = category && category !== 'ALL' ? [category] : [];
  const { results: dateRows } = await env.DB.prepare(
    `SELECT DISTINCT coupon_date FROM coupons ${dateWhere} ORDER BY coupon_date ASC`
  )
    .bind(...dateBinds)
    .all();

  const availableDates = (dateRows || []).map((r) => r.coupon_date);

  // Đếm tổng số mã còn lại theo từng ngành hàng (để hiện huy hiệu số lượng trên 4 tab)
  const { results: catCounts } = await env.DB.prepare(
    `SELECT category, COUNT(*) AS cnt
     FROM coupons
     WHERE status = 'available'
     GROUP BY category`
  ).all();

  const categoryCounts = {};
  for (const c of COUPON_CATEGORIES) categoryCounts[c] = 0;
  for (const r of catCounts || []) {
    categoryCounts[r.category] = Number(r.cnt || 0);
  }

  // Nhóm các model còn mã
  const where = ["status = 'available'"];
  const binds = [];
  if (category && category !== 'ALL') {
    where.push('category = ?');
    binds.push(category);
  }
  if (couponDate && couponDate !== 'ALL') {
    where.push('coupon_date = ?');
    binds.push(couponDate);
  }

  const { results: modelRows } = await env.DB.prepare(
    `SELECT category, coupon_date, model, COUNT(*) AS available_count
     FROM coupons
     WHERE ${where.join(' AND ')}
     GROUP BY category, coupon_date, model
     ORDER BY coupon_date ASC, model ASC`
  )
    .bind(...binds)
    .all();

  // Lấy 20 mã gần nhất mà tài khoản hiện tại đã nhận
  const { results: myClaimed } = await env.DB.prepare(
    `SELECT id, category, coupon_date, model, code, claimed_at
     FROM coupons
     WHERE status = 'claimed' AND claimed_by = ?
     ORDER BY claimed_at DESC
     LIMIT 20`
  )
    .bind(auth.user.id)
    .all();

  return jsonResponse({
    categories: COUPON_CATEGORIES,
    category_counts: categoryCounts,
    dates: availableDates,
    models: modelRows || [],
    my_claimed: myClaimed || [],
  });
}

/**
 * POST /api/coupons (chỉ Admin)
 * Nhập hàng loạt mã coupon từ văn bản dán clipboard
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const body = await request.json().catch(() => null);
  const rawText = String(body?.raw_text || '');
  const forcedCategory = String(body?.category || 'AUTO').trim();

  const { items: parsed, duplicateInText } = parseCouponClipboardText(rawText, forcedCategory);
  if (parsed.length === 0) {
    return jsonResponse(
      {
        error:
          'Không tìm thấy dòng mã Coupon hợp lệ nào. Đảm bảo mỗi dòng có dạng: Ngày DD/MM/YYYY : ... dùng cho <Tên Model>: <Mã DMX...>',
      },
      400
    );
  }

  const now = Date.now();
  let inserted = 0;
  let duplicateInDb = 0;

  // Chèn theo batch: mã nào đã tồn tại (trùng mã / trùng ngày + model) sẽ tự động bỏ qua, chỉ chèn mã mới
  const stmt = env.DB.prepare(
    `INSERT OR IGNORE INTO coupons (category, coupon_date, model, code, status, created_at)
     VALUES (?, ?, ?, ?, 'available', ?)`
  );

  for (let i = 0; i < parsed.length; i += 50) {
    const chunk = parsed.slice(i, i + 50);
    const results = await env.DB.batch(
      chunk.map((item) => stmt.bind(item.category, item.coupon_date, item.model, item.code, now))
    );
    for (const r of results) {
      if (r.meta && r.meta.changes > 0) inserted += 1;
      else duplicateInDb += 1;
    }
  }

  const totalDuplicate = duplicateInText + duplicateInDb;

  return jsonResponse(
    {
      ok: true,
      parsed_count: parsed.length + duplicateInText,
      inserted_count: inserted,
      skipped_count: totalDuplicate,
      duplicate_in_text: duplicateInText,
      duplicate_in_db: duplicateInDb,
    },
    201
  );
}

/**
 * DELETE /api/coupons?id=... hoặc ?clear_claimed=1 (chỉ Admin)
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const url = new URL(request.url);
  const id = Number(url.searchParams.get('id'));
  const clearClaimed = url.searchParams.get('clear_claimed') === '1';

  if (clearClaimed) {
    const res = await env.DB.prepare("DELETE FROM coupons WHERE status = 'claimed'").run();
    return jsonResponse({ ok: true, deleted: res.meta?.changes || 0 });
  }

  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'Thiếu ID mã cần xóa.' }, 400);
  }

  await env.DB.prepare('DELETE FROM coupons WHERE id = ?').bind(id).run();
  return jsonResponse({ ok: true });
}

import { jsonResponse, requireAdmin } from '../../_lib/auth.js';
import { COUPON_CATEGORIES, ensureCouponsTable } from '../../_lib/coupons.js';

/**
 * GET /api/coupons/history?status=ALL|available|claimed&category=ALL&date=ALL&q=...
 * Dành cho Admin kiểm soát toàn bộ kho mã và lịch sử nhân viên nào nhận mã nào
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const url = new URL(request.url);
  const status = (url.searchParams.get('status') || 'ALL').trim();
  const category = (url.searchParams.get('category') || 'ALL').trim();
  const couponDate = (url.searchParams.get('date') || 'ALL').trim();
  const q = (url.searchParams.get('q') || '').trim();

  const where = [];
  const binds = [];

  if (status === 'available' || status === 'claimed') {
    where.push('status = ?');
    binds.push(status);
  }
  if (category && category !== 'ALL') {
    where.push('category = ?');
    binds.push(category);
  }
  if (couponDate && couponDate !== 'ALL') {
    where.push('coupon_date = ?');
    binds.push(couponDate);
  }
  if (q) {
    where.push('(model LIKE ? OR code LIKE ? OR claimed_by_name LIKE ?)');
    binds.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const [itemsRes, statsRes, datesRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, category, coupon_date, model, code, status, claimed_by, claimed_by_name, claimed_at, created_at
       FROM coupons
       ${whereSql}
       ORDER BY CASE WHEN status = 'claimed' THEN 0 ELSE 1 END, COALESCE(claimed_at, created_at) DESC, id DESC
       LIMIT 300`
    )
      .bind(...binds)
      .all(),
    env.DB.prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END) AS available,
         SUM(CASE WHEN status = 'claimed' THEN 1 ELSE 0 END) AS claimed
       FROM coupons`
    ).first(),
    env.DB.prepare('SELECT DISTINCT coupon_date FROM coupons ORDER BY coupon_date ASC').all(),
  ]);

  return jsonResponse({
    categories: COUPON_CATEGORIES,
    dates: (datesRes.results || []).map((r) => r.coupon_date),
    stats: {
      total: Number(statsRes?.total || 0),
      available: Number(statsRes?.available || 0),
      claimed: Number(statsRes?.claimed || 0),
    },
    items: itemsRes.results || [],
  });
}

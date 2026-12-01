import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import { ensureCouponsTable } from '../../_lib/coupons.js';

/**
 * POST /api/coupons/return
 * Hoàn tác (trả mã về lại kho khả dụng):
 * - Admin: hoàn tác được bất kỳ mã nào đang ở trạng thái claimed
 * - Nhân viên thường: chỉ hoàn tác được mã do chính mình lấy
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID mã Coupon không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT id, code, status, claimed_by FROM coupons WHERE id = ?'
  )
    .bind(id)
    .first();

  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy mã Coupon này.' }, 404);
  }

  if (existing.status !== 'claimed') {
    return jsonResponse({ error: 'Mã này hiện đang nằm sẵn trong kho rồi.' }, 400);
  }

  if (auth.user.role !== 'admin' && existing.claimed_by !== auth.user.id) {
    return jsonResponse({ error: 'Bạn chỉ có thể hoàn tác mã do chính tài khoản của mình đã lấy.' }, 403);
  }

  await env.DB.prepare(
    `UPDATE coupons
     SET status = 'available',
         claimed_by = NULL,
         claimed_by_name = NULL,
         claimed_at = NULL
     WHERE id = ? AND status = 'claimed'`
  )
    .bind(id)
    .run();

  return jsonResponse({ ok: true, code: existing.code });
}

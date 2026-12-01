import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import { ensureCouponsTable } from '../../_lib/coupons.js';

/**
 * POST /api/coupons/claim
 * Nhân viên chọn model + ngày -> lấy 1 mã duy nhất (atomic), xóa khỏi kho khả dụng và lưu lịch sử người nhận
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureCouponsTable(env);

  const body = await request.json().catch(() => null);
  const category = String(body?.category || '').trim();
  const couponDate = String(body?.coupon_date || '').trim();
  const model = String(body?.model || '').trim();

  if (!category || !couponDate || !model) {
    return jsonResponse({ error: 'Thiếu thông tin ngành hàng, ngày hoặc model.' }, 400);
  }

  const displayName = auth.user.display_name
    ? `${auth.user.display_name} (${auth.user.username})`
    : auth.user.username;
  const now = Date.now();

  // Cập nhật nguyên tử (atomic) để tránh 2 nhân viên bấm cùng lúc nhận trùng 1 mã
  const claimed = await env.DB.prepare(
    `UPDATE coupons
     SET status = 'claimed',
         claimed_by = ?,
         claimed_by_name = ?,
         claimed_at = ?
     WHERE id = (
       SELECT id FROM coupons
       WHERE status = 'available' AND category = ? AND coupon_date = ? AND model = ?
       ORDER BY id ASC
       LIMIT 1
     )
     RETURNING id, category, coupon_date, model, code, claimed_by_name, claimed_at`
  )
    .bind(auth.user.id, displayName, now, category, couponDate, model)
    .first();

  if (!claimed) {
    return jsonResponse(
      { error: 'Model này trong ngày đã chọn vừa hết mã Coupon. Vui lòng tải lại danh sách.' },
      409
    );
  }

  return jsonResponse({ coupon: claimed });
}

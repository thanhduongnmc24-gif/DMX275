import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import { ensurePushTable, isAllowedPushEndpoint } from '../../_lib/webpush.js';

const MAX_SUBSCRIPTIONS_PER_USER = 5;

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const publicKey = (env.VAPID_PUBLIC_KEY || '').trim();
  const configured = Boolean(publicKey && (env.VAPID_PRIVATE_KEY || '').trim());

  return jsonResponse({
    configured,
    vapid_public_key: configured ? publicKey : null,
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const endpoint = String(body?.endpoint || '').trim();
  const p256dh = String(body?.keys?.p256dh || '').trim();
  const authKey = String(body?.keys?.auth || '').trim();

  if (!endpoint || !p256dh || !authKey || endpoint.length > 1000) {
    return jsonResponse({ error: 'Dữ liệu đăng ký thông báo không hợp lệ.' }, 400);
  }
  if (!isAllowedPushEndpoint(endpoint)) {
    return jsonResponse({ error: 'Địa chỉ máy chủ thông báo đẩy không được phép.' }, 400);
  }

  await ensurePushTable(env);

  // Không cho chiếm subscription đã thuộc về user khác
  const existing = await env.DB.prepare('SELECT id, user_id FROM push_subscriptions WHERE endpoint = ?')
    .bind(endpoint)
    .first();

  if (existing && existing.user_id !== auth.user.id) {
    // Chỉ cho phép ghi đè nếu tài khoản cũ đã bị khóa, ngược lại tách mới/từ chối
    const oldOwner = await env.DB.prepare('SELECT is_active FROM users WHERE id = ?')
      .bind(existing.user_id)
      .first();
    if (oldOwner && oldOwner.is_active === 1) {
      await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(existing.id).run();
    }
  }

  // Giới hạn tối đa 5 thiết bị/tài khoản (tự xóa thiết bị cũ nhất nếu vượt quá)
  const { results: curList } = await env.DB.prepare(
    'SELECT id FROM push_subscriptions WHERE user_id = ? AND endpoint != ? ORDER BY created_at DESC'
  )
    .bind(auth.user.id, endpoint)
    .all();

  if (curList && curList.length >= MAX_SUBSCRIPTIONS_PER_USER) {
    const staleIds = curList.slice(MAX_SUBSCRIPTIONS_PER_USER - 1).map((r) => r.id);
    const ph = staleIds.map(() => '?').join(',');
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id IN (${ph})`).bind(...staleIds).run();
  }

  await env.DB.prepare(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       user_id = excluded.user_id,
       p256dh = excluded.p256dh,
       auth = excluded.auth`
  )
    .bind(auth.user.id, endpoint, p256dh, authKey, Date.now())
    .run();

  return jsonResponse({ ok: true });
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const endpoint = String(body?.endpoint || '').trim();
  if (!endpoint) {
    return jsonResponse({ error: 'Thiếu endpoint cần hủy.' }, 400);
  }

  await ensurePushTable(env);
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?')
    .bind(endpoint, auth.user.id)
    .run();

  return jsonResponse({ ok: true });
}

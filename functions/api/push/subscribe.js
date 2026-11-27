import { jsonResponse, requireAuth } from '../../_lib/auth.js';
import { ensurePushTable } from '../../_lib/webpush.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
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
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const endpoint = String(body?.endpoint || '').trim();
  const p256dh = String(body?.keys?.p256dh || '').trim();
  const authKey = String(body?.keys?.auth || '').trim();

  if (!endpoint || !p256dh || !authKey) {
    return jsonResponse({ error: 'Dữ liệu đăng ký thông báo không hợp lệ.' }, 400);
  }

  await ensurePushTable(env);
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
  const auth = await requireAuth(request, env);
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

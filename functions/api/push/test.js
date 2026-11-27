import { jsonResponse, requireAuth } from '../../_lib/auth.js';
import { ensurePushTable, sendPushToSubscription } from '../../_lib/webpush.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return jsonResponse({ error: 'Chưa cấu hình VAPID_PUBLIC_KEY hoặc VAPID_PRIVATE_KEY trên Cloudflare.' }, 400);
  }

  await ensurePushTable(env);
  const { results: subs } = await env.DB.prepare(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?'
  )
    .bind(auth.user.id)
    .all();

  if (!subs || subs.length === 0) {
    return jsonResponse({ error: 'Tài khoản này chưa bật thông báo trên thiết bị nào.' }, 400);
  }

  const payload = {
    title: 'Thử nghiệm thông báo DMX275',
    body: 'Thông báo đẩy đang hoạt động tốt trên máy của bạn!',
    url: '/#home',
  };

  const statuses = [];
  for (const sub of subs) {
    try {
      const status = await sendPushToSubscription(env, sub, payload);
      statuses.push({ ok: status >= 200 && status < 300, status });
    } catch (err) {
      statuses.push({ ok: false, error: err.message });
    }
  }

  const anyOk = statuses.some((s) => s.ok);
  if (!anyOk) {
    return jsonResponse(
      {
        error: `Máy chủ Push trả về lỗi: ${JSON.stringify(statuses)}`,
        statuses,
      },
      502
    );
  }

  return jsonResponse({ ok: true, sent: statuses.filter((s) => s.ok).length, statuses });
}

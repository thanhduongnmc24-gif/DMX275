import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import { ensurePushTable, sendPushToSubscription } from '../../_lib/webpush.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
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

  let sentCount = 0;
  for (const sub of subs) {
    try {
      const status = await sendPushToSubscription(env, sub, payload);
      if (status >= 200 && status < 300) sentCount += 1;
    } catch {
      // Không trả chi tiết phản hồi outbound ra client
    }
  }

  if (sentCount === 0) {
    return jsonResponse(
      { error: 'Không gửi được thông báo thử. Hãy thử tắt rồi bật lại thông báo trên thiết bị.' },
      502
    );
  }

  return jsonResponse({ ok: true, sent: sentCount });
}

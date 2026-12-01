import { jsonResponse, requireAdmin } from '../../_lib/auth.js';
import { enforceR2Quota, getR2Limits, getTotalStorageBytes } from '../../_lib/r2.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const { maxBytes, targetBytes } = getR2Limits(env);
  const [usedBytes, imgRow, postRow, userRow] = await Promise.all([
    getTotalStorageBytes(env),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM post_images').first(),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM posts').first(),
    env.DB.prepare('SELECT COUNT(*) AS cnt FROM users').first(),
  ]);

  let checkinImgCount = 0;
  try {
    const ciImg = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM checkins WHERE r2_key != ''").first();
    checkinImgCount = Number(ciImg?.cnt || 0);
  } catch {
    checkinImgCount = 0;
  }

  return jsonResponse({
    used_bytes: usedBytes,
    max_bytes: maxBytes,
    target_bytes: targetBytes,
    usage_percent: maxBytes > 0 ? Math.min(100, Number(((usedBytes / maxBytes) * 100).toFixed(2))) : 0,
    image_count: Number(imgRow?.cnt || 0) + checkinImgCount,
    post_count: Number(postRow?.cnt || 0),
    user_count: Number(userRow?.cnt || 0),
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const result = await enforceR2Quota(env);
  return jsonResponse({
    ok: true,
    ...result,
  });
}

import { jsonResponse, requireAdmin, requireAuth } from '../_lib/auth.js';

const DEFAULT_MARQUEE = 'Chào mừng đến với Cổng Thông Tin Nội Bộ DMX275';

async function ensureSettingsTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    )`
  ).run();
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  // Tài khoản Khách (PG) không đọc cài đặt nội bộ (dòng chữ chạy thông báo nội bộ, cấu hình coupon)
  if (auth.user.role === 'guest' || auth.user.role === 'pg_manager') {
    return jsonResponse({
      marquee_text: 'DMX275 • Cổng Đăng Ký Lịch & Check-in PG',
      show_expired_coupons: false,
    });
  }

  await ensureSettingsTable(env);
  const { results } = await env.DB.prepare(
    "SELECT key, value FROM app_settings WHERE key IN ('marquee_text', 'show_expired_coupons')"
  ).all();

  const map = {};
  for (const r of results || []) map[r.key] = r.value;

  return jsonResponse({
    marquee_text: typeof map.marquee_text === 'string' ? map.marquee_text : DEFAULT_MARQUEE,
    show_expired_coupons: map.show_expired_coupons === '1',
  });
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Dữ liệu cài đặt không hợp lệ.' }, 400);
  }

  await ensureSettingsTable(env);
  const now = Date.now();
  const resPayload = { ok: true };

  if (typeof body.marquee_text === 'string') {
    const text = body.marquee_text.trim().slice(0, 300);
    await env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('marquee_text', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
      .bind(text, now)
      .run();
    resPayload.marquee_text = text;
  }

  if (typeof body.show_expired_coupons === 'boolean') {
    const val = body.show_expired_coupons ? '1' : '0';
    await env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ('show_expired_coupons', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
      .bind(val, now)
      .run();
    resPayload.show_expired_coupons = body.show_expired_coupons;
  }

  return jsonResponse(resPayload);
}

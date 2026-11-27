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

  await ensureSettingsTable(env);
  const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'marquee_text'").first();

  return jsonResponse({
    marquee_text: row ? row.value : DEFAULT_MARQUEE,
  });
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const text = String(body?.marquee_text ?? '').trim().slice(0, 300);

  await ensureSettingsTable(env);
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ('marquee_text', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(text, Date.now())
    .run();

  return jsonResponse({ ok: true, marquee_text: text });
}

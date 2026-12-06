import { ensureUsersSchema, resolveEffectiveRole } from './auth.js';

const HANDLERS_SETTING_KEY = 'order_handler_ids';
const schemaReadyCache = new WeakMap();

export async function ensureOrdersSchema(env) {
  if (schemaReadyCache.get(env.DB)) return;
  await ensureUsersSchema(env);

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    )`
  ).run();

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS order_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT NOT NULL,
      order_type TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      image_r2_key TEXT NOT NULL DEFAULT '',
      image_size_bytes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
      created_by INTEGER NOT NULL,
      created_by_username TEXT NOT NULL DEFAULT '',
      created_by_name TEXT NOT NULL DEFAULT '',
      assignee_id INTEGER NOT NULL,
      assignee_username TEXT NOT NULL DEFAULT '',
      assignee_name TEXT NOT NULL DEFAULT '',
      handler_note TEXT NOT NULL DEFAULT '',
      handled_by INTEGER,
      handled_by_name TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      handled_at INTEGER,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE CASCADE
    )`
  ).run();

  // Tự động bổ sung cột ảnh cho bảng order_requests đã tạo trước đó (ZERO downtime)
  const { results: cols } = await env.DB.prepare('PRAGMA table_info(order_requests)').all();
  const colNames = new Set((cols || []).map((c) => c.name));
  if (!colNames.has('image_r2_key')) {
    await env.DB.prepare("ALTER TABLE order_requests ADD COLUMN image_r2_key TEXT NOT NULL DEFAULT ''")
      .run()
      .catch(() => {});
  }
  if (!colNames.has('image_size_bytes')) {
    await env.DB.prepare('ALTER TABLE order_requests ADD COLUMN image_size_bytes INTEGER NOT NULL DEFAULT 0')
      .run()
      .catch(() => {});
  }

  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_order_requests_created_at ON order_requests(created_at DESC, id DESC)'
  ).run();
  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_order_requests_assignee ON order_requests(assignee_id, status, created_at DESC)'
  ).run();
  await env.DB.prepare(
    'CREATE INDEX IF NOT EXISTS idx_order_requests_creator ON order_requests(created_by, created_at DESC)'
  ).run();

  schemaReadyCache.set(env.DB, true);
}

export function normalizeOrderCode(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .slice(0, 80);
}

export function normalizeOptionalText(raw, maxLen = 500) {
  return String(raw || '').trim().slice(0, maxLen);
}

export function formatUserLabel(row) {
  if (!row) return '';
  const dn = String(row.display_name || '').trim();
  const un = String(row.username || '').trim();
  return dn || un;
}

export async function getOrderHandlerIds(env) {
  await ensureOrdersSchema(env);
  const row = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?')
    .bind(HANDLERS_SETTING_KEY)
    .first();
  if (!row || !row.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    const out = [];
    for (const v of parsed) {
      const n = Number(v);
      if (Number.isInteger(n) && n > 0 && !seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function listEligibleStaffUsers(env) {
  await ensureOrdersSchema(env);
  const { results } = await env.DB.prepare(
    `SELECT id, username, display_name, role, account_type, is_active
     FROM users
     WHERE is_active = 1
     ORDER BY CASE WHEN role = 'admin' THEN 0 WHEN role = 'manager' OR account_type = 'manager' THEN 1 ELSE 2 END,
              COALESCE(NULLIF(TRIM(display_name), ''), username) COLLATE NOCASE ASC`
  ).all();

  return (results || [])
    .map((u) => ({
      id: u.id,
      username: u.username,
      display_name: u.display_name || '',
      label: formatUserLabel(u),
      role: resolveEffectiveRole(u),
    }))
    .filter((u) => u.role !== 'guest' && u.role !== 'pg_manager');
}

export async function getConfiguredOrderHandlers(env) {
  const [ids, eligible] = await Promise.all([
    getOrderHandlerIds(env),
    listEligibleStaffUsers(env),
  ]);
  if (!ids.length) return [];
  const byId = new Map(eligible.map((u) => [u.id, u]));
  const handlers = [];
  for (const id of ids) {
    const u = byId.get(id);
    if (u) handlers.push(u);
  }
  return handlers;
}

export async function saveOrderHandlerIds(env, rawIds) {
  await ensureOrdersSchema(env);
  const eligible = await listEligibleStaffUsers(env);
  const eligibleSet = new Set(eligible.map((u) => u.id));
  const cleanIds = [];
  const seen = new Set();

  for (const v of Array.isArray(rawIds) ? rawIds : []) {
    const n = Number(v);
    if (Number.isInteger(n) && eligibleSet.has(n) && !seen.has(n)) {
      seen.add(n);
      cleanIds.push(n);
    }
  }

  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
  )
    .bind(HANDLERS_SETTING_KEY, JSON.stringify(cleanIds), now)
    .run();

  const byId = new Map(eligible.map((u) => [u.id, u]));
  return {
    handler_ids: cleanIds,
    handlers: cleanIds.map((id) => byId.get(id)).filter(Boolean),
  };
}

export function formatOrderRow(row) {
  if (!row) return null;
  const r2Key = row.image_r2_key || '';
  return {
    id: row.id,
    order_code: row.order_code,
    order_type: row.order_type || '',
    note: row.note || '',
    image_r2_key: r2Key,
    image_url: r2Key ? `/api/images/${r2Key}` : '',
    status: row.status === 'done' ? 'done' : 'pending',
    created_by: row.created_by,
    created_by_username: row.created_by_username || '',
    created_by_name: row.created_by_name || row.created_by_username || '',
    assignee_id: row.assignee_id,
    assignee_username: row.assignee_username || '',
    assignee_name: row.assignee_name || row.assignee_username || '',
    handler_note: row.handler_note || '',
    handled_by: row.handled_by || null,
    handled_by_name: row.handled_by_name || '',
    created_at: Number(row.created_at || 0),
    handled_at: row.handled_at ? Number(row.handled_at) : null,
    updated_at: Number(row.updated_at || 0),
  };
}

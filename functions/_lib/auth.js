const COOKIE_NAME = 'cf_portal_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 ngày
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 phút
const RATE_LIMIT_MAX_FAILS = 5;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Cache schema check theo từng instance DB để tránh chạy PRAGMA lặp lại mọi request
const schemaStateCache = new WeakMap();

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64UrlEncode(input) {
  const bytes = typeof input === 'string' ? encoder.encode(input) : new Uint8Array(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecodeToBytes(str) {
  let padded = str.replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4 !== 0) padded += '=';
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function generateSaltHex(length = 16) {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return bytesToHex(buf);
}

export async function hashPassword(password, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(derivedBits));
}

export async function verifyPassword(password, saltHex, expectedHash) {
  const actualHash = await hashPassword(password, saltHex);
  return timingSafeEqual(actualHash, expectedHash);
}

async function importHmacKey(secret) {
  if (!secret || secret.length < 12) {
    throw new Error('Thiếu biến môi trường JWT_SECRET (cần ít nhất 12 ký tự).');
  }
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signJwt(payload, secret) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: now,
      exp: now + SESSION_TTL_SECONDS,
    })
  );
  const data = `${header}.${body}`;
  const key = await importHmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return `${data}.${base64UrlEncode(sig)}`;
}

export async function verifyJwt(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const key = await importHmacKey(secret);
  let sigBytes;
  try {
    sigBytes = base64UrlDecodeToBytes(sig);
  } catch {
    return null;
  }
  const valid = await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(`${header}.${body}`));
  if (!valid) return null;

  try {
    const payload = JSON.parse(decoder.decode(base64UrlDecodeToBytes(body)));
    const now = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (!k) continue;
    try {
      cookies[k] = decodeURIComponent(v);
    } catch {
      cookies[k] = v;
    }
  }
  return cookies;
}

export function buildSessionCookie(token, request) {
  const isHttps = request.url.startsWith('https://');
  const attrs = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearSessionCookie(request) {
  const isHttps = request.url.startsWith('https://');
  const attrs = [
    `${COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isHttps) attrs.push('Secure');
  return attrs.join('; ');
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

/**
 * Chuẩn hóa vai trò hiệu lực của tài khoản:
 * - 'admin'  : Admin (Toàn quyền)
 * - 'manager': Quản trị viên (Xem bản đồ khu vực, đối thủ...; KHÔNG xóa tài khoản/tên nhân viên, KHÔNG thêm/xóa mã coupon của người khác)
 * - 'user'   : Tài khoản thường (Nhân viên)
 * - 'guest'  : Tài khoản khách (PG)
 * Tương thích ngược với bảng users D1 cũ có CHECK (role IN ('admin', 'user')) hoặc CHECK (role IN ('admin', 'user', 'guest')).
 */
export function isGuestLikeRole(role) {
  return role === 'guest' || role === 'pg_manager';
}

export function resolveEffectiveRole(row) {
  if (!row) return 'guest';
  if (row.role === 'admin') return 'admin';
  if (row.role === 'manager' || row.account_type === 'manager') return 'manager';
  if (row.account_type === 'pg_manager' || row.role === 'pg_manager') return 'pg_manager';
  if (row.role === 'guest' || row.account_type === 'guest') return 'guest';
  return 'user';
}

export function formatPublicUser(row) {
  const role = resolveEffectiveRole(row);
  return {
    id: row.id,
    username: row.username,
    display_name: row.display_name || '',
    role,
    can_post:
      role === 'admin' || role === 'manager'
        ? 1
        : isGuestLikeRole(role)
        ? 0
        : Number(row.can_post) === 1
        ? 1
        : 0,
    is_active: Number(row.is_active ?? 1),
    created_at: row.created_at,
  };
}

/**
 * Tự động nâng cấp cột account_type & token_version trên bảng users cũ (ZERO downtime, không DROP TABLE).
 */
export async function ensureUsersSchema(env) {
  const cached = schemaStateCache.get(env.DB);
  if (cached) return cached;

  const { results: cols } = await env.DB.prepare('PRAGMA table_info(users)').all();
  const names = new Set((cols || []).map((c) => c.name));

  if (!names.has('account_type')) {
    await env.DB.prepare("ALTER TABLE users ADD COLUMN account_type TEXT NOT NULL DEFAULT ''").run().catch(() => {});
  }
  if (!names.has('token_version')) {
    await env.DB.prepare('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 1').run().catch(() => {});
  }

  const meta = await env.DB.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").first();
  const tableSql = String(meta?.sql || '');
  const supportsGuestInRoleCheck =
    !tableSql.includes('CHECK') || tableSql.includes("'guest'") || tableSql.includes('"guest"');
  const supportsManagerInRoleCheck =
    !tableSql.includes('CHECK') || tableSql.includes("'manager'") || tableSql.includes('"manager"');

  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS login_attempts (
      key TEXT PRIMARY KEY,
      fail_count INTEGER NOT NULL DEFAULT 0,
      window_start INTEGER NOT NULL,
      locked_until INTEGER NOT NULL DEFAULT 0
    )`
  ).run();

  const state = { supportsGuestInRoleCheck, supportsManagerInRoleCheck };
  schemaStateCache.set(env.DB, state);
  return state;
}

/**
 * Chuyển đổi vai trò mong muốn ('admin' | 'manager' | 'user' | 'guest') sang cặp cột lưu an toàn trong D1.
 */
export async function mapRoleForStorage(env, desiredRole, desiredCanPost) {
  const schema = await ensureUsersSchema(env);
  if (desiredRole === 'admin') {
    return { dbRole: 'admin', accountType: 'admin', canPost: 1, effectiveRole: 'admin' };
  }
  if (desiredRole === 'manager') {
    return {
      dbRole: schema.supportsManagerInRoleCheck ? 'manager' : 'user',
      accountType: 'manager',
      canPost: 1,
      effectiveRole: 'manager',
    };
  }
  if (desiredRole === 'pg_manager') {
    return {
      dbRole: schema.supportsGuestInRoleCheck ? 'guest' : 'user',
      accountType: 'pg_manager',
      canPost: 0,
      effectiveRole: 'pg_manager',
    };
  }
  if (desiredRole === 'guest') {
    return {
      dbRole: schema.supportsGuestInRoleCheck ? 'guest' : 'user',
      accountType: 'guest',
      canPost: 0,
      effectiveRole: 'guest',
    };
  }
  return {
    dbRole: 'user',
    accountType: 'user',
    canPost: desiredCanPost === false || desiredCanPost === 0 ? 0 : 1,
    effectiveRole: 'user',
  };
}

export async function bumpTokenVersion(env, userId) {
  await ensureUsersSchema(env);
  await env.DB.prepare('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?')
    .bind(userId)
    .run();
}

export function getClientIp(request) {
  const cfIp = (request.headers.get('CF-Connecting-IP') || '').trim();
  if (cfIp) return cfIp.slice(0, 64);
  const xff = (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim();
  return (xff || 'unknown').slice(0, 64);
}

export async function checkLoginRateLimit(env, ip, username) {
  await ensureUsersSchema(env);
  const key = `${ip}|${String(username || '').trim().toLowerCase().slice(0, 48)}`;
  const now = Date.now();
  const row = await env.DB.prepare(
    'SELECT fail_count, window_start, locked_until FROM login_attempts WHERE key = ?'
  )
    .bind(key)
    .first();

  if (!row) return { blocked: false, key };
  if (Number(row.locked_until || 0) > now) {
    const retrySec = Math.max(1, Math.ceil((Number(row.locked_until) - now) / 1000));
    return { blocked: true, retryAfterSec: retrySec, key };
  }
  return { blocked: false, key };
}

export async function recordLoginFailure(env, key) {
  await ensureUsersSchema(env);
  const now = Date.now();
  const row = await env.DB.prepare('SELECT fail_count, window_start FROM login_attempts WHERE key = ?')
    .bind(key)
    .first();

  let failCount = 1;
  let windowStart = now;
  if (row && now - Number(row.window_start || 0) <= RATE_LIMIT_WINDOW_MS) {
    failCount = Number(row.fail_count || 0) + 1;
    windowStart = Number(row.window_start);
  }
  const lockedUntil = failCount >= RATE_LIMIT_MAX_FAILS ? now + RATE_LIMIT_WINDOW_MS : 0;

  await env.DB.prepare(
    `INSERT INTO login_attempts (key, fail_count, window_start, locked_until)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       fail_count = excluded.fail_count,
       window_start = excluded.window_start,
       locked_until = excluded.locked_until`
  )
    .bind(key, failCount, windowStart, lockedUntil)
    .run();
}

export async function clearLoginFailures(env, key) {
  await env.DB.prepare('DELETE FROM login_attempts WHERE key = ?').bind(key).run().catch(() => {});
}

/**
 * Tự động tạo tài khoản Admin đầu tiên từ biến môi trường ADMIN_USER & ADMIN_PASS
 * nếu bảng users chưa có bất kỳ tài khoản admin nào.
 */
export async function ensureBootstrapAdmin(env) {
  await ensureUsersSchema(env);
  const existing = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
  if (existing) return;

  const adminUser = (env.ADMIN_USER || 'admin').trim();
  const adminPass = (env.ADMIN_PASS || '').trim();
  if (!adminPass) return;

  const salt = generateSaltHex();
  const passwordHash = await hashPassword(adminPass, salt);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO users (username, display_name, password_hash, salt, role, account_type, can_post, is_active, token_version, created_at)
     VALUES (?, ?, ?, ?, 'admin', 'admin', 1, 1, 1, ?)`
  )
    .bind(adminUser, 'Quản trị viên', passwordHash, salt, Date.now())
    .run();
}

export async function getSessionUser(request, env) {
  const cookies = parseCookies(request);
  const token = cookies[COOKIE_NAME];
  if (!token) return null;

  let payload;
  try {
    payload = await verifyJwt(token, env.JWT_SECRET);
  } catch {
    return null;
  }
  if (!payload || !payload.sub) return null;

  await ensureUsersSchema(env);

  const user = await env.DB.prepare(
    'SELECT id, username, display_name, role, account_type, can_post, is_active, token_version, created_at FROM users WHERE id = ?'
  )
    .bind(payload.sub)
    .first();

  if (!user || user.is_active !== 1) return null;

  const dbVersion = Number(user.token_version ?? 1);
  // Token mới có tv; token cũ trước nâng cấp (không có tv) chỉ hợp lệ khi dbVersion === 1
  const tokenVersion = payload.tv === undefined ? 1 : Number(payload.tv);
  if (tokenVersion !== dbVersion) return null;

  return formatPublicUser(user);
}

/** Mọi tài khoản đã đăng nhập (admin, user/Nhân viên, guest/PG) */
export async function requireAuth(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return { error: jsonResponse({ error: 'Vui lòng đăng nhập để tiếp tục.' }, 401) };
  }
  return { user };
}

/** Chỉ tài khoản nội bộ (Admin hoặc Nhân viên thường) — CHẶN tuyệt đối tài khoản Khách (PG) */
export async function requireStaff(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.error) return auth;
  if (isGuestLikeRole(auth.user.role)) {
    return {
      error: jsonResponse(
        { error: 'Tài khoản Khách (PG) chỉ được phép truy cập mục Đăng ký lịch PG, Check-in và Cài đặt giao diện.' },
        403
      ),
    };
  }
  return auth;
}

/** Chỉ Admin, Quản trị viên hoặc Tài khoản thường có chức năng đăng bài (can_post = 1) */
export async function requireStaffCanPost(request, env) {
  const auth = await requireStaff(request, env);
  if (auth.error) return auth;
  if (auth.user.role !== 'admin' && auth.user.role !== 'manager' && auth.user.can_post !== 1) {
    return {
      error: jsonResponse({ error: 'Chỉ Admin, Quản trị viên hoặc tài khoản nhân viên có quyền đăng bài mới thực hiện được thao tác này.' }, 403),
    };
  }
  return auth;
}

/** Chỉ Admin hoặc Quản trị viên (ví dụ: Bản đồ khu vực, quét đối thủ, trường học, chợ...) */
export async function requireManagerOrAdmin(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.error) return auth;
  if (auth.user.role !== 'admin' && auth.user.role !== 'manager') {
    return {
      error: jsonResponse(
        { error: 'Chỉ tài khoản Admin hoặc Quản trị viên mới có quyền xem Bản đồ khu vực.' },
        403
      ),
    };
  }
  return auth;
}

/** Chỉ Admin */
export async function requireAdmin(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.error) return auth;
  if (auth.user.role !== 'admin') {
    return { error: jsonResponse({ error: 'Chỉ tài khoản Admin mới có quyền thực hiện thao tác này.' }, 403) };
  }
  return auth;
}

const COOKIE_NAME = 'cf_portal_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 ngày

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
  const sigBytes = base64UrlDecodeToBytes(sig);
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
    if (k) cookies[k] = decodeURIComponent(v);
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
      ...extraHeaders,
    },
  });
}

/**
 * Tự động tạo tài khoản Admin đầu tiên từ biến môi trường ADMIN_USER & ADMIN_PASS
 * nếu bảng users chưa có bất kỳ tài khoản admin nào.
 */
export async function ensureBootstrapAdmin(env) {
  const existing = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
  if (existing) return;

  const adminUser = (env.ADMIN_USER || 'admin').trim();
  const adminPass = (env.ADMIN_PASS || '').trim();
  if (!adminPass) return;

  const salt = generateSaltHex();
  const passwordHash = await hashPassword(adminPass, salt);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO users (username, display_name, password_hash, salt, role, can_post, is_active, created_at)
     VALUES (?, ?, ?, ?, 'admin', 1, 1, ?)`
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

  const user = await env.DB.prepare(
    'SELECT id, username, display_name, role, can_post, is_active, created_at FROM users WHERE id = ?'
  )
    .bind(payload.sub)
    .first();

  if (!user || user.is_active !== 1) return null;
  return user;
}

export async function requireAuth(request, env) {
  const user = await getSessionUser(request, env);
  if (!user) {
    return { error: jsonResponse({ error: 'Vui lòng đăng nhập để tiếp tục.' }, 401) };
  }
  return { user };
}

export async function requireAdmin(request, env) {
  const auth = await requireAuth(request, env);
  if (auth.error) return auth;
  if (auth.user.role !== 'admin') {
    return { error: jsonResponse({ error: 'Chỉ tài khoản Admin mới có quyền thực hiện thao tác này.' }, 403) };
  }
  return auth;
}

import { jsonResponse } from './auth.js';

const encoder = new TextEncoder();

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

export function getSyncSecret(env) {
  return String(env?.DMX_SYNC_SECRET || '').trim();
}

export function getImageSignSecret(env) {
  return String(env?.JWT_SECRET || env?.DMX_SYNC_SECRET || '').trim();
}

/**
 * Xác thực request đồng bộ máy chủ <-> máy chủ từ Cloudflare Worker `dmx-line-bot`.
 */
export function requireSyncAuth(request, env) {
  const secret = getSyncSecret(env);
  if (!secret || secret.length < 16) {
    return {
      error: jsonResponse(
        { error: 'DMX275 chưa cấu hình biến bí mật DMX_SYNC_SECRET (tối thiểu 16 ký tự).' },
        503
      ),
    };
  }
  const authHeader = String(request.headers.get('Authorization') || '');
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const token = match ? match[1].trim() : '';
  if (!token || !timingSafeEqual(token, secret)) {
    return { error: jsonResponse({ error: 'Khóa đồng bộ DMX_SYNC_SECRET không hợp lệ.' }, 401) };
  }
  return { ok: true };
}

/**
 * Tạo chữ ký tạm thời (mặc định 1 giờ) để App iOS DMX-V2 tải ảnh check-in trực tiếp từ Cloudflare R2.
 * Chỉ ký riêng cho thư mục `checkins/` (tuyệt đối không ký `posts/`).
 */
export async function signCheckinImageUrl(origin, r2Key, env, ttlSeconds = 3600) {
  const cleanKey = String(r2Key || '').replace(/^\/+/, '');
  if (!cleanKey.startsWith('checkins/') || cleanKey.includes('..') || cleanKey.includes('\\')) {
    return '';
  }
  const secret = getImageSignSecret(env);
  if (!secret || secret.length < 12) return '';

  const exp = Math.floor(Date.now() / 1000) + Math.max(60, Math.min(86400, Number(ttlSeconds) || 3600));
  const sig = await hmacHex(secret, `checkin-img:${cleanKey}:${exp}`);
  const encodedPath = cleanKey.split('/').map(encodeURIComponent).join('/');
  return `${String(origin || '').replace(/\/+$/, '')}/api/images/${encodedPath}?exp=${exp}&sig=${sig}`;
}

/**
 * Kiểm tra chữ ký tạm thời cho ảnh check-in R2 trong `/api/images/[[key]]`.
 */
export async function verifyCheckinImageSignature(r2Key, expParam, sigParam, env) {
  const cleanKey = String(r2Key || '').replace(/^\/+/, '');
  if (!cleanKey.startsWith('checkins/') || cleanKey.includes('..') || cleanKey.includes('\\')) {
    return false;
  }
  const secret = getImageSignSecret(env);
  if (!secret || secret.length < 12) return false;

  const exp = Number(expParam);
  const sig = String(sigParam || '').trim().toLowerCase();
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(exp) || exp < now || exp > now + 86400 + 60) return false;
  if (!/^[0-9a-f]{64}$/.test(sig)) return false;

  const expected = await hmacHex(secret, `checkin-img:${cleanKey}:${exp}`);
  return timingSafeEqual(sig, expected);
}

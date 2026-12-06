// Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID ES256) thuần Web Crypto API cho Cloudflare Pages Functions

const encoder = new TextEncoder();

function base64UrlEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i++) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  let padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (padded.length % 4 !== 0) padded += '=';
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hmacSha256(keyBytes, dataBytes) {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, dataBytes);
  return new Uint8Array(sig);
}

async function importVapidPrivateKey(publicKeyB64Url, privateKeyB64Url) {
  const pubBytes = base64UrlDecode(publicKeyB64Url);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('VAPID_PUBLIC_KEY không hợp lệ (phải là 65 bytes P-256 uncompressed).');
  }
  const x = base64UrlEncode(pubBytes.slice(1, 33));
  const y = base64UrlEncode(pubBytes.slice(33, 65));
  const d = privateKeyB64Url.trim();

  return crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: false },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

export async function buildVapidAuthHeader(endpoint, env) {
  const pubKey = (env.VAPID_PUBLIC_KEY || '').trim();
  const privKey = (env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (env.VAPID_SUBJECT || 'mailto:admin@dmx275.pages.dev').trim();

  if (!pubKey || !privKey) {
    throw new Error('Chưa cấu hình VAPID_PUBLIC_KEY và VAPID_PRIVATE_KEY.');
  }

  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;

  const headerB64 = base64UrlEncode(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify({ aud, exp, sub: subject })));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await importVapidPrivateKey(pubKey, privKey);
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(signingInput)
  );
  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuf))}`;

  return `vapid t=${jwt}, k=${pubKey}`;
}

export async function encryptWebPushPayload(p256dhB64, authB64, payloadObj) {
  const uaPublicBytes = base64UrlDecode(p256dhB64);
  const authSecret = base64UrlDecode(authB64);
  const plaintext = encoder.encode(JSON.stringify(payloadObj));

  // Tạo khóa ECDH tạm cho từng thông báo
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  // RFC 8291 Section 3.3 Key Derivation
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    encoder.encode('WebPush: info\0'),
    uaPublicBytes,
    asPublicBytes,
    new Uint8Array([0x01])
  );
  const ikm = await hmacSha256(prkKey, keyInfo);

  const prk = await hmacSha256(salt, ikm);
  const cekFull = await hmacSha256(
    prk,
    concatBytes(encoder.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([0x01]))
  );
  const cek = cekFull.slice(0, 16);

  const nonceFull = await hmacSha256(
    prk,
    concatBytes(encoder.encode('Content-Encoding: nonce\0'), new Uint8Array([0x01]))
  );
  const nonce = nonceFull.slice(0, 12);

  // Mã hóa AES-128-GCM kèm delimiter cuối bản ghi 0x02 (RFC 8188)
  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, paddedPlaintext)
  );

  // Header chuẩn aes128gcm: salt(16) + rs(4) + idlen(1) + keyid(65) + ciphertext
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);

  return concatBytes(salt, rsBytes, new Uint8Array([asPublicBytes.length]), asPublicBytes, ciphertext);
}

export async function ensurePushTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`
  ).run();
}

export function isAllowedPushEndpoint(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl || '').trim());
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  if (
    host === 'fcm.googleapis.com' ||
    host === 'android.googleapis.com' ||
    host === 'web.push.apple.com' ||
    host.endsWith('.push.apple.com') ||
    host === 'updates.push.services.mozilla.com' ||
    host.endsWith('.push.services.mozilla.com') ||
    host.endsWith('.notify.windows.com')
  ) {
    return true;
  }
  return false;
}

export async function sendPushToSubscription(env, sub, payload) {
  if (!isAllowedPushEndpoint(sub.endpoint)) {
    throw new Error('Endpoint Push không nằm trong danh sách máy chủ hợp lệ.');
  }
  const authHeader = await buildVapidAuthHeader(sub.endpoint, env);
  const encryptedBody = await encryptWebPushPayload(sub.p256dh, sub.auth, payload);

  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      TTL: '86400',
      Urgency: 'high',
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
    },
    body: encryptedBody,
  });

  // Nếu thiết bị đã gỡ app hoặc hủy quyền (404/410) -> tự xóa subscription khỏi D1
  if (res.status === 404 || res.status === 410) {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(sub.endpoint).run();
  }
  return res.status;
}

export async function notifyNewPost(env, post, authorId) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;

  await ensurePushTable(env);
  const { results: subs } = await env.DB.prepare(
    `SELECT ps.endpoint, ps.p256dh, ps.auth
     FROM push_subscriptions ps
     INNER JOIN users u ON u.id = ps.user_id
     WHERE u.is_active = 1
       AND u.role != 'guest'
       AND COALESCE(u.account_type, '') NOT IN ('guest', 'pg_manager')
       AND ps.user_id != ?`
  )
    .bind(authorId)
    .all();

  if (!subs || subs.length === 0) return;

  const snippet = (post.content || '').replace(/\s+/g, ' ').trim().slice(0, 95);
  const payload = {
    title: `Bài mới: ${post.title}`,
    body: snippet || 'Bấm để xem chi tiết bài viết.',
    url: `/#post-${post.id}`,
    postId: post.id,
  };

  await Promise.allSettled(subs.map((sub) => sendPushToSubscription(env, sub, payload)));
}

export async function sendPushToUser(env, targetUserId, payload) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return 0;
  const uid = Number(targetUserId);
  if (!Number.isInteger(uid) || uid <= 0) return 0;

  await ensurePushTable(env);
  const { results: subs } = await env.DB.prepare(
    `SELECT ps.endpoint, ps.p256dh, ps.auth
     FROM push_subscriptions ps
     INNER JOIN users u ON u.id = ps.user_id
     WHERE u.is_active = 1
       AND ps.user_id = ?`
  )
    .bind(uid)
    .all();

  if (!subs || subs.length === 0) return 0;
  await Promise.allSettled(subs.map((sub) => sendPushToSubscription(env, sub, payload)));
  return subs.length;
}

export async function notifyOrderAssigned(env, order) {
  if (!order || !order.assignee_id) return 0;
  const creator = order.created_by_name || order.created_by_username || 'Nhân viên';
  const lines = [order.order_code];
  const detail = [`Từ: ${creator}`];
  if (order.order_type) detail.push(order.order_type);
  lines.push(detail.join(' • '));
  if (order.note) lines.push(`Ghi chú: ${String(order.note).slice(0, 110)}`);

  return sendPushToUser(env, order.assignee_id, {
    title: 'Cần xử lý đơn',
    body: lines.join('\n'),
    url: '/#orders-list',
    tag: `order-assigned-${order.id}`,
  });
}

export async function notifyOrderCompleted(env, order) {
  if (!order || !order.created_by) return 0;
  const handlerName = order.handled_by_name || order.assignee_name || 'Người xử lý';
  const lines = [
    order.order_code,
    `${handlerName} đã đánh dấu hoàn tất`,
  ];
  if (order.handler_note) {
    lines.push(`Ghi chú: ${String(order.handler_note).slice(0, 120)}`);
  }

  return sendPushToUser(env, order.created_by, {
    title: 'Đã xử lý đơn',
    body: lines.join('\n'),
    url: '/#orders-list',
    tag: `order-done-${order.id}`,
  });
}

export async function notifyOrderHandlerNote(env, order, actorName = '') {
  if (!order || !order.created_by || !order.handler_note) return 0;
  const sender = actorName || order.handled_by_name || order.assignee_name || 'Người xử lý';
  return sendPushToUser(env, order.created_by, {
    title: 'Phản hồi đơn',
    body: `${order.order_code}\n${sender}: ${String(order.handler_note).slice(0, 140)}`,
    url: '/#orders-list',
    tag: `order-note-${order.id}-${Date.now()}`,
  });
}

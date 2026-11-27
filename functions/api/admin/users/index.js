import { generateSaltHex, hashPassword, jsonResponse, requireAdmin } from '../../../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const { results } = await env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.role, u.can_post, u.is_active, u.created_at,
            (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count
     FROM users u
     ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.created_at DESC`
  ).all();

  return jsonResponse({ users: results || [] });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const username = (body?.username || '').trim();
  const displayName = (body?.display_name || username).trim();
  const password = body?.password || '';
  const role = body?.role === 'admin' ? 'admin' : 'user';
  const canPost = body?.can_post === false || body?.can_post === 0 ? 0 : 1;

  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    return jsonResponse(
      { error: 'Tên đăng nhập dài 3–32 ký tự, chỉ gồm chữ, số, dấu chấm, gạch dưới hoặc gạch ngang.' },
      400
    );
  }
  if (password.length < 6) {
    return jsonResponse({ error: 'Mật khẩu phải có ít nhất 6 ký tự.' }, 400);
  }

  const exists = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
  if (exists) {
    return jsonResponse({ error: 'Tên đăng nhập này đã tồn tại.' }, 409);
  }

  const salt = generateSaltHex();
  const passwordHash = await hashPassword(password, salt);
  const now = Date.now();

  const res = await env.DB.prepare(
    `INSERT INTO users (username, display_name, password_hash, salt, role, can_post, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  )
    .bind(username, displayName, passwordHash, salt, role, role === 'admin' ? 1 : canPost, now)
    .run();

  return jsonResponse(
    {
      user: {
        id: res.meta.last_row_id,
        username,
        display_name: displayName,
        role,
        can_post: role === 'admin' ? 1 : canPost,
        is_active: 1,
        created_at: now,
        post_count: 0,
      },
    },
    201
  );
}

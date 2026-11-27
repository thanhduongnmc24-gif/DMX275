import {
  buildSessionCookie,
  ensureBootstrapAdmin,
  jsonResponse,
  signJwt,
  verifyPassword,
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    await ensureBootstrapAdmin(env);

    const body = await request.json().catch(() => null);
    const username = (body?.username || '').trim();
    const password = body?.password || '';

    if (!username || !password) {
      return jsonResponse({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' }, 400);
    }

    const user = await env.DB.prepare(
      'SELECT id, username, display_name, password_hash, salt, role, can_post, is_active FROM users WHERE username = ?'
    )
      .bind(username)
      .first();

    if (!user) {
      return jsonResponse({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }, 401);
    }

    if (user.is_active !== 1) {
      return jsonResponse({ error: 'Tài khoản này đã bị Admin khóa.' }, 403);
    }

    const valid = await verifyPassword(password, user.salt, user.password_hash);
    if (!valid) {
      return jsonResponse({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }, 401);
    }

    const token = await signJwt({ sub: user.id, role: user.role }, env.JWT_SECRET);
    const cookie = buildSessionCookie(token, request);

    return jsonResponse(
      {
        user: {
          id: user.id,
          username: user.username,
          display_name: user.display_name,
          role: user.role,
          can_post: user.can_post,
        },
      },
      200,
      { 'Set-Cookie': cookie }
    );
  } catch (err) {
    return jsonResponse({ error: err.message || 'Lỗi đăng nhập hệ thống.' }, 500);
  }
}

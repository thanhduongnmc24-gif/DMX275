import {
  buildSessionCookie,
  checkLoginRateLimit,
  clearLoginFailures,
  ensureBootstrapAdmin,
  formatPublicUser,
  getClientIp,
  jsonResponse,
  recordLoginFailure,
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

    const ip = getClientIp(request);
    const limitCheck = await checkLoginRateLimit(env, ip, username);
    if (limitCheck.blocked) {
      const mins = Math.max(1, Math.ceil(limitCheck.retryAfterSec / 60));
      return jsonResponse(
        { error: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau khoảng ${mins} phút.` },
        429,
        { 'Retry-After': String(limitCheck.retryAfterSec) }
      );
    }

    const user = await env.DB.prepare(
      'SELECT id, username, display_name, password_hash, salt, role, account_type, can_post, is_active, token_version, created_at FROM users WHERE username = ?'
    )
      .bind(username)
      .first();

    if (!user) {
      await recordLoginFailure(env, limitCheck.key);
      return jsonResponse({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }, 401);
    }

    const valid = await verifyPassword(password, user.salt, user.password_hash);
    if (!valid) {
      await recordLoginFailure(env, limitCheck.key);
      return jsonResponse({ error: 'Sai tên đăng nhập hoặc mật khẩu.' }, 401);
    }

    if (user.is_active !== 1) {
      return jsonResponse({ error: 'Tài khoản này đã bị Admin khóa.' }, 403);
    }

    await clearLoginFailures(env, limitCheck.key);

    const publicUser = formatPublicUser(user);
    const token = await signJwt(
      {
        sub: publicUser.id,
        role: publicUser.role,
        tv: Number(user.token_version ?? 1),
      },
      env.JWT_SECRET
    );
    const cookie = buildSessionCookie(token, request);

    return jsonResponse(
      { user: publicUser },
      200,
      { 'Set-Cookie': cookie }
    );
  } catch (err) {
    console.error('Login error', err);
    return jsonResponse({ error: 'Không thể đăng nhập lúc này. Vui lòng thử lại sau.' }, 500);
  }
}

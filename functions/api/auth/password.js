import {
  generateSaltHex,
  hashPassword,
  jsonResponse,
  requireAuth,
  verifyPassword,
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const currentPassword = body?.current_password || '';
  const newPassword = body?.new_password || '';

  if (!currentPassword || newPassword.length < 6) {
    return jsonResponse(
      { error: 'Vui lòng nhập mật khẩu hiện tại và mật khẩu mới (tối thiểu 6 ký tự).' },
      400
    );
  }

  const record = await env.DB.prepare('SELECT password_hash, salt FROM users WHERE id = ?')
    .bind(auth.user.id)
    .first();

  const valid = await verifyPassword(currentPassword, record.salt, record.password_hash);
  if (!valid) {
    return jsonResponse({ error: 'Mật khẩu hiện tại không đúng.' }, 400);
  }

  const newSalt = generateSaltHex();
  const newHash = await hashPassword(newPassword, newSalt);

  await env.DB.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?')
    .bind(newHash, newSalt, auth.user.id)
    .run();

  return jsonResponse({ ok: true, message: 'Đổi mật khẩu thành công.' });
}

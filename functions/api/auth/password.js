import {
  buildSessionCookie,
  ensureUsersSchema,
  generateSaltHex,
  hashPassword,
  jsonResponse,
  requireStaff,
  signJwt,
  verifyPassword,
} from '../../_lib/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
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

  await ensureUsersSchema(env);
  const record = await env.DB.prepare('SELECT password_hash, salt, token_version FROM users WHERE id = ?')
    .bind(auth.user.id)
    .first();

  if (!record) {
    return jsonResponse({ error: 'Không tìm thấy tài khoản.' }, 404);
  }

  const valid = await verifyPassword(currentPassword, record.salt, record.password_hash);
  if (!valid) {
    return jsonResponse({ error: 'Mật khẩu hiện tại không đúng.' }, 400);
  }

  const newSalt = generateSaltHex();
  const newHash = await hashPassword(newPassword, newSalt);
  const nextVersion = Number(record.token_version ?? 1) + 1;

  await env.DB.prepare(
    'UPDATE users SET password_hash = ?, salt = ?, token_version = ? WHERE id = ?'
  )
    .bind(newHash, newSalt, nextVersion, auth.user.id)
    .run();

  // Cấp cookie JWT phiên bản mới cho thiết bị hiện tại, đồng thời vô hiệu hóa toàn bộ phiên cũ trên thiết bị khác
  const newToken = await signJwt(
    { sub: auth.user.id, role: auth.user.role, tv: nextVersion },
    env.JWT_SECRET
  );
  const cookie = buildSessionCookie(newToken, request);

  return jsonResponse(
    { ok: true, message: 'Đổi mật khẩu thành công. Các thiết bị cũ đã tự động đăng xuất.' },
    200,
    { 'Set-Cookie': cookie }
  );
}

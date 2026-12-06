import {
  ensureUsersSchema,
  generateSaltHex,
  hashPassword,
  jsonResponse,
  mapRoleForStorage,
  requireAdmin,
  resolveEffectiveRole,
} from '../../../_lib/auth.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensureUsersSchema(env);

  const targetId = Number(params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return jsonResponse({ error: 'ID tài khoản không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy tài khoản.' }, 404);
  }

  const body = await request.json().catch(() => null);
  if (!body) return jsonResponse({ error: 'Dữ liệu không hợp lệ.' }, 400);

  const currentRole = resolveEffectiveRole(existing);

  // Chặn admin tự khóa hoặc tự hạ quyền chính mình
  if (targetId === auth.user.id) {
    if (body.is_active === 0 || body.is_active === false) {
      return jsonResponse({ error: 'Không thể tự khóa tài khoản Admin đang đăng nhập.' }, 400);
    }
    if (body.role && body.role !== 'admin') {
      return jsonResponse({ error: 'Không thể tự hạ quyền tài khoản Admin đang đăng nhập.' }, 400);
    }
  }

  const displayName =
    typeof body.display_name === 'string' && body.display_name.trim()
      ? body.display_name.trim()
      : existing.display_name;

  const desiredRole =
    body.role === 'admin' || body.role === 'manager' || body.role === 'user' || body.role === 'guest' || body.role === 'pg_manager'
      ? body.role
      : currentRole;

  const desiredCanPost =
    typeof body.can_post === 'boolean' || body.can_post === 0 || body.can_post === 1
      ? body.can_post
        ? 1
        : 0
      : existing.can_post;

  const mapped = await mapRoleForStorage(env, desiredRole, desiredCanPost);

  const isActive =
    typeof body.is_active === 'boolean' || body.is_active === 0 || body.is_active === 1
      ? body.is_active
        ? 1
        : 0
      : existing.is_active;

  const hasNewPassword = typeof body.password === 'string' && body.password.length > 0;
  if (hasNewPassword && body.password.length < 6) {
    return jsonResponse({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' }, 400);
  }

  // Tăng token_version khi đổi mật khẩu, khóa tài khoản hoặc thay đổi vai trò để thu hồi mọi JWT cũ
  const shouldRevokeSessions =
    hasNewPassword || isActive !== existing.is_active || mapped.effectiveRole !== currentRole;
  const nextTokenVersion = Number(existing.token_version ?? 1) + (shouldRevokeSessions ? 1 : 0);

  if (hasNewPassword) {
    const newSalt = generateSaltHex();
    const newHash = await hashPassword(body.password, newSalt);
    await env.DB.prepare(
      `UPDATE users
       SET display_name = ?, role = ?, account_type = ?, can_post = ?, is_active = ?, password_hash = ?, salt = ?, token_version = ?
       WHERE id = ?`
    )
      .bind(
        displayName,
        mapped.dbRole,
        mapped.accountType,
        mapped.canPost,
        isActive,
        newHash,
        newSalt,
        nextTokenVersion,
        targetId
      )
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE users
       SET display_name = ?, role = ?, account_type = ?, can_post = ?, is_active = ?, token_version = ?
       WHERE id = ?`
    )
      .bind(
        displayName,
        mapped.dbRole,
        mapped.accountType,
        mapped.canPost,
        isActive,
        nextTokenVersion,
        targetId
      )
      .run();
  }

  // Nếu chuyển xuống Khách (PG) hoặc khóa tài khoản -> xóa push subscription để không nhận thông báo bài viết nội bộ
  if (mapped.effectiveRole === 'guest' || mapped.effectiveRole === 'pg_manager' || isActive === 0) {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?')
      .bind(targetId)
      .run()
      .catch(() => {});
  }

  return jsonResponse({
    user: {
      id: targetId,
      username: existing.username,
      display_name: displayName,
      role: mapped.effectiveRole,
      can_post: mapped.canPost,
      is_active: isActive,
      created_at: existing.created_at,
    },
  });
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  const targetId = Number(params.id);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return jsonResponse({ error: 'ID tài khoản không hợp lệ.' }, 400);
  }
  if (targetId === auth.user.id) {
    return jsonResponse({ error: 'Không thể tự xóa tài khoản Admin đang đăng nhập.' }, 400);
  }

  const { results: imgs } = await env.DB.prepare(
    `SELECT pi.r2_key FROM post_images pi
     INNER JOIN posts p ON p.id = pi.post_id
     WHERE p.author_id = ?`
  )
    .bind(targetId)
    .all();

  if (imgs && imgs.length > 0) {
    const keys = imgs.map((i) => i.r2_key);
    for (let i = 0; i < keys.length; i += 100) {
      await env.BUCKET.delete(keys.slice(i, i + 100));
    }
  }

  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(targetId).run();
  return jsonResponse({ ok: true });
}

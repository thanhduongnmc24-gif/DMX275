import { generateSaltHex, hashPassword, jsonResponse, requireAdmin } from '../../../_lib/auth.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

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
  const role = body.role === 'admin' || body.role === 'user' ? body.role : existing.role;
  const canPost =
    role === 'admin'
      ? 1
      : typeof body.can_post === 'boolean' || body.can_post === 0 || body.can_post === 1
      ? body.can_post
        ? 1
        : 0
      : existing.can_post;
  const isActive =
    typeof body.is_active === 'boolean' || body.is_active === 0 || body.is_active === 1
      ? body.is_active
        ? 1
        : 0
      : existing.is_active;

  if (typeof body.password === 'string' && body.password.length > 0) {
    if (body.password.length < 6) {
      return jsonResponse({ error: 'Mật khẩu mới phải có ít nhất 6 ký tự.' }, 400);
    }
    const newSalt = generateSaltHex();
    const newHash = await hashPassword(body.password, newSalt);
    await env.DB.prepare(
      `UPDATE users
       SET display_name = ?, role = ?, can_post = ?, is_active = ?, password_hash = ?, salt = ?
       WHERE id = ?`
    )
      .bind(displayName, role, canPost, isActive, newHash, newSalt, targetId)
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE users
       SET display_name = ?, role = ?, can_post = ?, is_active = ?
       WHERE id = ?`
    )
      .bind(displayName, role, canPost, isActive, targetId)
      .run();
  }

  return jsonResponse({
    user: {
      id: targetId,
      username: existing.username,
      display_name: displayName,
      role,
      can_post: canPost,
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

  // Xóa ảnh trên R2 của các bài thuộc user này trước khi xóa user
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

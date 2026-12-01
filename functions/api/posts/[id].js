import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import {
  deleteImagesByIds,
  deleteImagesByPostId,
  enforceR2Quota,
  MAX_IMAGES_PER_POST,
  uploadValidatedPostImage,
  validateImageFile,
} from '../../_lib/r2.js';

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const postId = Number(params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return jsonResponse({ error: 'ID bài viết không hợp lệ.' }, 400);
  }

  const post = await env.DB.prepare(
    `SELECT p.id, p.title, p.content, p.category, p.author_id, p.created_at, p.updated_at,
            u.username AS author_username, u.display_name AS author_name
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     WHERE p.id = ?`
  )
    .bind(postId)
    .first();

  if (!post) {
    return jsonResponse({ error: 'Không tìm thấy bài viết.' }, 404);
  }

  const { results: imgs } = await env.DB.prepare(
    `SELECT id, post_id, r2_key, filename, content_type, size_bytes, created_at
     FROM post_images
     WHERE post_id = ?
     ORDER BY created_at ASC, id ASC`
  )
    .bind(postId)
    .all();

  return jsonResponse({
    post: {
      ...post,
      images: (imgs || []).map((img) => ({
        ...img,
        url: `/api/images/${img.r2_key}`,
      })),
    },
  });
}

export async function onRequestPut(context) {
  const { request, env, params } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const postId = Number(params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return jsonResponse({ error: 'ID bài viết không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT * FROM posts WHERE id = ?').bind(postId).first();
  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy bài viết.' }, 404);
  }

  if (auth.user.role !== 'admin' && existing.author_id !== auth.user.id) {
    return jsonResponse({ error: 'Bạn không có quyền sửa bài viết này.' }, 403);
  }

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Dữ liệu gửi lên phải là multipart/form-data.' }, 400);
  }

  const title = String(formData.get('title') || '').trim();
  const content = String(formData.get('content') || '').trim();
  const category = String(formData.get('category') || existing.category || 'Chung').trim() || 'Chung';

  if (!title || !content) {
    return jsonResponse({ error: 'Tiêu đề và nội dung không được để trống.' }, 400);
  }

  const imageFiles = formData
    .getAll('images')
    .filter((item) => item && typeof item === 'object' && typeof item.arrayBuffer === 'function' && item.size > 0);

  if (imageFiles.length > MAX_IMAGES_PER_POST) {
    return jsonResponse({ error: `Chỉ cho phép tải thêm tối đa ${MAX_IMAGES_PER_POST} ảnh mỗi lần.` }, 400);
  }

  const validatedImages = [];
  try {
    for (const file of imageFiles) {
      validatedImages.push(await validateImageFile(file));
    }
  } catch (err) {
    return jsonResponse({ error: err.message || 'File ảnh không hợp lệ.' }, 400);
  }

  const removeRaw = String(formData.get('remove_image_ids') || '').trim();
  if (removeRaw) {
    const removeIds = removeRaw
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
    await deleteImagesByIds(env, postId, removeIds);
  }

  for (const imgData of validatedImages) {
    await uploadValidatedPostImage(env, postId, imgData);
  }

  const now = Date.now();
  await env.DB.prepare(
    'UPDATE posts SET title = ?, content = ?, category = ?, updated_at = ? WHERE id = ?'
  )
    .bind(title, content, category, now, postId)
    .run();

  const quota = await enforceR2Quota(env);

  const { results: imgs } = await env.DB.prepare(
    `SELECT id, post_id, r2_key, filename, content_type, size_bytes, created_at
     FROM post_images
     WHERE post_id = ?
     ORDER BY created_at ASC, id ASC`
  )
    .bind(postId)
    .all();

  return jsonResponse({
    post: {
      ...existing,
      title,
      content,
      category,
      updated_at: now,
      images: (imgs || []).map((img) => ({
        ...img,
        url: `/api/images/${img.r2_key}`,
      })),
    },
    storage: quota,
  });
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const postId = Number(params.id);
  if (!Number.isInteger(postId) || postId <= 0) {
    return jsonResponse({ error: 'ID bài viết không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT id, author_id FROM posts WHERE id = ?')
    .bind(postId)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy bài viết.' }, 404);
  }

  if (auth.user.role !== 'admin' && existing.author_id !== auth.user.id) {
    return jsonResponse({ error: 'Bạn không có quyền xóa bài viết này.' }, 403);
  }

  await deleteImagesByPostId(env, postId);
  await env.DB.prepare('DELETE FROM posts WHERE id = ?').bind(postId).run();

  return jsonResponse({ ok: true });
}

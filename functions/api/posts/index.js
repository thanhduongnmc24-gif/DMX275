import { jsonResponse, requireStaff, requireStaffCanPost } from '../../_lib/auth.js';
import {
  enforceR2Quota,
  MAX_IMAGES_PER_POST,
  uploadValidatedPostImage,
  validateImageFile,
} from '../../_lib/r2.js';
import { notifyNewPost } from '../../_lib/webpush.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const category = (url.searchParams.get('category') || '').trim();
  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 20)));
  const offset = (page - 1) * limit;

  const where = [];
  const binds = [];

  if (q) {
    where.push('(p.title LIKE ? OR p.content LIKE ?)');
    binds.push(`%${q}%`, `%${q}%`);
  }
  if (category && category !== 'ALL') {
    where.push('p.category = ?');
    binds.push(category);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

  const countRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM posts p ${whereSql}`)
    .bind(...binds)
    .first();
  const total = Number(countRow?.total || 0);

  const { results: posts } = await env.DB.prepare(
    `SELECT p.id, p.title, p.content, p.category, p.author_id, p.created_at, p.updated_at,
            u.username AS author_username, u.display_name AS author_name
     FROM posts p
     LEFT JOIN users u ON u.id = p.author_id
     ${whereSql}
     ORDER BY p.created_at DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...binds, limit, offset)
    .all();

  const postList = posts || [];
  let imagesByPost = {};

  if (postList.length > 0) {
    const ids = postList.map((p) => p.id);
    const placeholders = ids.map(() => '?').join(',');
    const { results: imgs } = await env.DB.prepare(
      `SELECT id, post_id, r2_key, filename, content_type, size_bytes, created_at
       FROM post_images
       WHERE post_id IN (${placeholders})
       ORDER BY created_at ASC, id ASC`
    )
      .bind(...ids)
      .all();

    for (const img of imgs || []) {
      if (!imagesByPost[img.post_id]) imagesByPost[img.post_id] = [];
      imagesByPost[img.post_id].push({
        ...img,
        url: `/api/images/${img.r2_key}`,
      });
    }
  }

  const { results: catRows } = await env.DB.prepare(
    'SELECT DISTINCT category FROM posts ORDER BY category ASC'
  ).all();

  return jsonResponse({
    posts: postList.map((p) => ({
      ...p,
      images: imagesByPost[p.id] || [],
    })),
    categories: (catRows || []).map((c) => c.category),
    pagination: {
      page,
      limit,
      total,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaffCanPost(request, env);
  if (auth.error) return auth.error;

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Dữ liệu gửi lên phải là multipart/form-data.' }, 400);
  }

  const title = String(formData.get('title') || '').trim();
  const content = String(formData.get('content') || '').trim();
  const category = String(formData.get('category') || 'Chung').trim() || 'Chung';

  if (!title) {
    return jsonResponse({ error: 'Vui lòng nhập tiêu đề bài viết.' }, 400);
  }
  if (!content) {
    return jsonResponse({ error: 'Vui lòng nhập nội dung bài viết.' }, 400);
  }

  const imageFiles = formData
    .getAll('images')
    .filter((item) => item && typeof item === 'object' && typeof item.arrayBuffer === 'function' && item.size > 0);

  if (imageFiles.length > MAX_IMAGES_PER_POST) {
    return jsonResponse({ error: `Mỗi bài viết chỉ cho phép tối đa ${MAX_IMAGES_PER_POST} ảnh.` }, 400);
  }

  // Kiểm tra magic bytes tất cả ảnh TRƯỚC khi chèn bài viết để không tạo bài rỗng khi ảnh lỗi/SVG
  const validatedImages = [];
  try {
    for (const file of imageFiles) {
      validatedImages.push(await validateImageFile(file));
    }
  } catch (err) {
    return jsonResponse({ error: err.message || 'File ảnh không hợp lệ.' }, 400);
  }

  const now = Date.now();
  const insertRes = await env.DB.prepare(
    `INSERT INTO posts (title, content, category, author_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(title, content, category, auth.user.id, now, now)
    .run();

  const postId = insertRes.meta.last_row_id;
  const uploadedImages = [];

  try {
    for (const imgData of validatedImages) {
      const img = await uploadValidatedPostImage(env, postId, imgData);
      uploadedImages.push(img);
    }
  } catch (err) {
    return jsonResponse(
      {
        error: `Đã tạo bài viết nhưng có lỗi khi tải ảnh: ${err.message}`,
        post_id: postId,
      },
      400
    );
  }

  const quota = await enforceR2Quota(env);

  const createdPost = {
    id: postId,
    title,
    content,
    category,
    author_id: auth.user.id,
    author_username: auth.user.username,
    author_name: auth.user.display_name,
    created_at: now,
    updated_at: now,
    images: uploadedImages,
  };

  context.waitUntil(notifyNewPost(env, createdPost, auth.user.id).catch(() => {}));

  return jsonResponse(
    {
      post: createdPost,
      storage: quota,
    },
    201
  );
}

// Giới hạn mặc định: 2 GB (2,147,483,648 bytes)
// Khi vượt ngưỡng 2 GB, hệ thống xóa ảnh cũ nhất trước (FIFO) cho đến khi còn ~1.8 GB
export const DEFAULT_R2_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_R2_TARGET_BYTES = Math.floor(1.8 * 1024 * 1024 * 1024);
export const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB / ảnh

export function getR2Limits(env) {
  const parsedMax = Number(env.R2_MAX_BYTES);
  const maxBytes = Number.isFinite(parsedMax) && parsedMax > 0 ? parsedMax : DEFAULT_R2_MAX_BYTES;

  const parsedTarget = Number(env.R2_TARGET_BYTES);
  const targetBytes =
    Number.isFinite(parsedTarget) && parsedTarget > 0 && parsedTarget <= maxBytes
      ? parsedTarget
      : Math.floor(maxBytes * 0.9);

  return { maxBytes, targetBytes };
}

function getExtension(filename, contentType) {
  const map = {
    'image/webp': 'webp',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/avif': 'avif',
  };
  if (contentType && map[contentType.toLowerCase()]) {
    return map[contentType.toLowerCase()];
  }
  const match = (filename || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  if (match && ['webp', 'jpg', 'jpeg', 'png', 'gif', 'avif'].includes(match[1])) {
    return match[1] === 'jpeg' ? 'jpg' : match[1];
  }
  return 'webp';
}

function randomHex(len = 6) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function uploadImageToR2(env, postId, file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('File ảnh không hợp lệ.');
  }
  const contentType = file.type || 'image/webp';
  if (!contentType.startsWith('image/')) {
    throw new Error(`Chỉ hỗ trợ file ảnh (nhận được: ${contentType}).`);
  }

  const buffer = await file.arrayBuffer();
  const sizeBytes = buffer.byteLength;
  if (sizeBytes === 0) {
    throw new Error('File ảnh bị rỗng.');
  }
  if (sizeBytes > MAX_SINGLE_FILE_BYTES) {
    throw new Error('Mỗi ảnh tải lên không được vượt quá 15 MB.');
  }

  const ext = getExtension(file.name, contentType);
  const now = Date.now();
  const r2Key = `posts/${postId}/${now}-${randomHex(6)}.${ext}`;

  await env.BUCKET.put(r2Key, buffer, {
    httpMetadata: {
      contentType,
      cacheControl: 'private, max-age=86400',
    },
    customMetadata: {
      postId: String(postId),
      originalName: (file.name || '').slice(0, 120),
    },
  });

  const result = await env.DB.prepare(
    `INSERT INTO post_images (post_id, r2_key, filename, content_type, size_bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(postId, r2Key, (file.name || `image.${ext}`).slice(0, 180), contentType, sizeBytes, now)
    .run();

  return {
    id: result.meta.last_row_id,
    post_id: postId,
    r2_key: r2Key,
    url: `/api/images/${r2Key}`,
    filename: file.name || `image.${ext}`,
    size_bytes: sizeBytes,
    created_at: now,
  };
}

export async function getTotalStorageBytes(env) {
  const row = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM post_images').first();
  return Number(row?.total || 0);
}

/**
 * Kiểm tra tổng dung lượng ảnh trong R2.
 * Nếu vượt ngưỡng 2 GB, tự động xóa các ảnh cũ nhất (FIFO) cho đến khi xuống dưới mức target (1.8 GB).
 */
export async function enforceR2Quota(env) {
  const { maxBytes, targetBytes } = getR2Limits(env);
  let totalBytes = await getTotalStorageBytes(env);

  if (totalBytes <= maxBytes) {
    return {
      prunedCount: 0,
      freedBytes: 0,
      totalBytes,
      maxBytes,
      targetBytes,
    };
  }

  let prunedCount = 0;
  let freedBytes = 0;

  // Vòng lặp an toàn tối đa 10 đợt (mỗi đợt 100 ảnh)
  for (let round = 0; round < 10 && totalBytes > targetBytes; round++) {
    const { results } = await env.DB.prepare(
      'SELECT id, r2_key, size_bytes FROM post_images ORDER BY created_at ASC, id ASC LIMIT 100'
    ).all();

    if (!results || results.length === 0) break;

    const keysToDelete = [];
    const idsToDelete = [];

    for (const img of results) {
      if (totalBytes <= targetBytes) break;
      keysToDelete.push(img.r2_key);
      idsToDelete.push(img.id);
      totalBytes -= Number(img.size_bytes || 0);
      freedBytes += Number(img.size_bytes || 0);
      prunedCount += 1;
    }

    if (keysToDelete.length === 0) break;

    // Xóa đồng loạt trên R2
    await env.BUCKET.delete(keysToDelete);

    // Xóa bản ghi tương ứng trong D1
    const placeholders = idsToDelete.map(() => '?').join(',');
    await env.DB.prepare(`DELETE FROM post_images WHERE id IN (${placeholders})`)
      .bind(...idsToDelete)
      .run();
  }

  return {
    prunedCount,
    freedBytes,
    totalBytes: Math.max(0, totalBytes),
    maxBytes,
    targetBytes,
  };
}

export async function deleteImagesByPostId(env, postId) {
  const { results } = await env.DB.prepare('SELECT id, r2_key FROM post_images WHERE post_id = ?')
    .bind(postId)
    .all();

  if (results && results.length > 0) {
    const keys = results.map((r) => r.r2_key);
    await env.BUCKET.delete(keys);
    await env.DB.prepare('DELETE FROM post_images WHERE post_id = ?').bind(postId).run();
  }
}

export async function deleteImagesByIds(env, postId, imageIds) {
  const cleanIds = imageIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
  if (cleanIds.length === 0) return;

  const placeholders = cleanIds.map(() => '?').join(',');
  const { results } = await env.DB.prepare(
    `SELECT id, r2_key FROM post_images WHERE post_id = ? AND id IN (${placeholders})`
  )
    .bind(postId, ...cleanIds)
    .all();

  if (results && results.length > 0) {
    const keys = results.map((r) => r.r2_key);
    await env.BUCKET.delete(keys);
    await env.DB.prepare(
      `DELETE FROM post_images WHERE post_id = ? AND id IN (${placeholders})`
    )
      .bind(postId, ...cleanIds)
      .run();
  }
}

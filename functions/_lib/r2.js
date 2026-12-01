// Giới hạn mặc định: 2 GB (2,147,483,648 bytes)
// Khi vượt ngưỡng 2 GB, hệ thống xóa ảnh cũ nhất trước (FIFO) cho đến khi còn ~1.8 GB
export const DEFAULT_R2_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const DEFAULT_R2_TARGET_BYTES = Math.floor(1.8 * 1024 * 1024 * 1024);
export const MAX_SINGLE_FILE_BYTES = 15 * 1024 * 1024; // 15 MB / ảnh
export const MAX_IMAGES_PER_POST = 12;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const MIME_TO_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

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

/**
 * Kiểm tra magic bytes thực tế của file ảnh để chặn tuyệt đối SVG / HTML / JS giả mạo MIME.
 * Trả về MIME chuẩn đã xác minh hoặc null nếu không hợp lệ.
 */
export function detectSafeImageMime(buffer) {
  if (!buffer || buffer.byteLength < 12) return null;
  const b = new Uint8Array(buffer, 0, Math.min(24, buffer.byteLength));

  // JPEG: FF D8 FF
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return 'image/png';
  }
  // GIF: GIF87a hoặc GIF89a
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) {
    return 'image/gif';
  }
  // WebP: RIFF....WEBP
  if (
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'image/webp';
  }
  // AVIF: ....ftypavif hoặc ....ftypavis
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return 'image/avif';
    }
  }
  return null;
}

export async function validateImageFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') {
    throw new Error('File ảnh không hợp lệ.');
  }
  const declaredType = String(file.type || '').toLowerCase();
  if (declaredType === 'image/svg+xml' || /\.svg$/i.test(String(file.name || ''))) {
    throw new Error('Không cho phép tải lên ảnh SVG vì lý do bảo mật.');
  }

  const buffer = await file.arrayBuffer();
  const sizeBytes = buffer.byteLength;
  if (sizeBytes === 0) {
    throw new Error('File ảnh bị rỗng.');
  }
  if (sizeBytes > MAX_SINGLE_FILE_BYTES) {
    throw new Error('Mỗi ảnh tải lên không được vượt quá 15 MB.');
  }

  const detectedMime = detectSafeImageMime(buffer);
  if (!detectedMime || !ALLOWED_IMAGE_MIMES.has(detectedMime)) {
    throw new Error('Định dạng ảnh không được hỗ trợ. Chỉ chấp nhận JPG, PNG, WebP, GIF, AVIF.');
  }

  return {
    buffer,
    sizeBytes,
    contentType: detectedMime,
    ext: MIME_TO_EXT[detectedMime] || 'jpg',
    filename: String(file.name || `image.${MIME_TO_EXT[detectedMime] || 'jpg'}`).slice(0, 180),
  };
}

function randomHex(len = 6) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function uploadValidatedPostImage(env, postId, validated) {
  const now = Date.now();
  const r2Key = `posts/${postId}/${now}-${randomHex(6)}.${validated.ext}`;

  await env.BUCKET.put(r2Key, validated.buffer, {
    httpMetadata: {
      contentType: validated.contentType,
      cacheControl: 'private, max-age=86400',
    },
    customMetadata: {
      postId: String(postId),
      originalName: validated.filename.slice(0, 120),
    },
  });

  const result = await env.DB.prepare(
    `INSERT INTO post_images (post_id, r2_key, filename, content_type, size_bytes, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(postId, r2Key, validated.filename, validated.contentType, validated.sizeBytes, now)
    .run();

  return {
    id: result.meta.last_row_id,
    post_id: postId,
    r2_key: r2Key,
    url: `/api/images/${r2Key}`,
    filename: validated.filename,
    size_bytes: validated.sizeBytes,
    created_at: now,
  };
}

export async function uploadImageToR2(env, postId, file) {
  const validated = await validateImageFile(file);
  return uploadValidatedPostImage(env, postId, validated);
}

export async function uploadCheckinImageToR2(env, file, ymFolder = '') {
  const validated = await validateImageFile(file);
  const now = Date.now();
  const folder = /^\d{4}-\d{2}$/.test(ymFolder) ? ymFolder : new Date(now + 7 * 3600 * 1000).toISOString().slice(0, 7);
  const r2Key = `checkins/${folder}/${now}-${randomHex(6)}.${validated.ext}`;

  await env.BUCKET.put(r2Key, validated.buffer, {
    httpMetadata: {
      contentType: validated.contentType,
      cacheControl: 'private, max-age=86400',
    },
    customMetadata: {
      kind: 'checkin',
      originalName: validated.filename.slice(0, 120),
    },
  });

  return {
    r2_key: r2Key,
    url: `/api/images/${r2Key}`,
    content_type: validated.contentType,
    size_bytes: validated.sizeBytes,
    buffer: validated.buffer,
  };
}

export async function getTotalStorageBytes(env) {
  const postRow = await env.DB.prepare('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM post_images').first();
  let checkinTotal = 0;
  try {
    const ciRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(photo_size_bytes), 0) AS total FROM checkins WHERE r2_key != ''"
    ).first();
    checkinTotal = Number(ciRow?.total || 0);
  } catch {
    checkinTotal = 0;
  }
  return Number(postRow?.total || 0) + checkinTotal;
}

/**
 * Kiểm tra tổng dung lượng ảnh trong R2 (bao gồm cả ảnh bài viết & ảnh check-in).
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

  for (let round = 0; round < 10 && totalBytes > targetBytes; round++) {
    const { results: postImgs } = await env.DB.prepare(
      'SELECT id, r2_key, size_bytes, created_at FROM post_images ORDER BY created_at ASC, id ASC LIMIT 80'
    ).all();

    let checkinImgs = [];
    try {
      const ciRes = await env.DB.prepare(
        "SELECT id, r2_key, photo_size_bytes AS size_bytes, created_at FROM checkins WHERE r2_key != '' ORDER BY created_at ASC, id ASC LIMIT 80"
      ).all();
      checkinImgs = ciRes.results || [];
    } catch {
      checkinImgs = [];
    }

    const combined = [
      ...(postImgs || []).map((x) => ({ ...x, kind: 'post' })),
      ...checkinImgs.map((x) => ({ ...x, kind: 'checkin' })),
    ].sort((a, b) => Number(a.created_at || 0) - Number(b.created_at || 0));

    if (combined.length === 0) break;

    const keysToDelete = [];
    const postIdsToDelete = [];
    const checkinIdsToClear = [];

    for (const img of combined) {
      if (totalBytes <= targetBytes) break;
      keysToDelete.push(img.r2_key);
      if (img.kind === 'post') postIdsToDelete.push(img.id);
      else checkinIdsToClear.push(img.id);
      const sz = Number(img.size_bytes || 0);
      totalBytes -= sz;
      freedBytes += sz;
      prunedCount += 1;
    }

    if (keysToDelete.length === 0) break;

    for (let i = 0; i < keysToDelete.length; i += 100) {
      await env.BUCKET.delete(keysToDelete.slice(i, i + 100));
    }

    if (postIdsToDelete.length > 0) {
      const ph = postIdsToDelete.map(() => '?').join(',');
      await env.DB.prepare(`DELETE FROM post_images WHERE id IN (${ph})`).bind(...postIdsToDelete).run();
    }
    if (checkinIdsToClear.length > 0) {
      const ph = checkinIdsToClear.map(() => '?').join(',');
      await env.DB.prepare(`UPDATE checkins SET r2_key = '', photo_size_bytes = 0 WHERE id IN (${ph})`)
        .bind(...checkinIdsToClear)
        .run();
    }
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

import { requireAuth } from '../../_lib/auth.js';

export async function onRequestGet(context) {
  const { request, env, params } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  const keyParam = params.key;
  const r2Key = Array.isArray(keyParam) ? keyParam.join('/') : String(keyParam || '');
  if (!r2Key) {
    return new Response('Not Found', { status: 404 });
  }

  const object = await env.BUCKET.get(r2Key);
  if (!object) {
    return new Response('Ảnh không tồn tại hoặc đã bị dọn dẹp tự động.', { status: 404 });
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'image/webp');
  }
  headers.set('Cache-Control', 'private, max-age=86400');

  return new Response(object.body, { headers });
}

import { requireManagerOrAdmin } from '../../_lib/auth.js';

const ALLOWED_IMAGE_HOSTS = new Set([
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'streetviewpixels-pa.googleapis.com',
  'geo0.ggpht.com',
  'geo1.ggpht.com',
  'geo2.ggpht.com',
  'geo3.ggpht.com',
  'upload.wikimedia.org',
  'th.bing.com',
  'tse1.mm.bing.net',
  'tse2.mm.bing.net',
  'tse3.mm.bing.net',
  'tse4.mm.bing.net',
]);

/**
 * GET /api/map/img-proxy?u=<encoded_url>
 * - Proxy ảnh địa điểm thực tế từ danh sách tên miền cho phép (chống SSRF & chống chặn hotlink trên iOS Safari).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const reqUrl = new URL(request.url);
  const raw = (reqUrl.searchParams.get('u') || '').trim();
  if (!raw || raw.length > 1000) {
    return new Response('Invalid URL', { status: 400 });
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return new Response('Invalid URL', { status: 400 });
  }

  if (parsed.protocol !== 'https:' || !ALLOWED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) {
    return new Response('Host not allowed', { status: 403 });
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const upstream = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return new Response('Image unavailable', { status: upstream.status });
    }
    const ct = upstream.headers.get('Content-Type') || 'image/jpeg';
    if (!ct.toLowerCase().startsWith('image/')) {
      return new Response('Not an image', { status: 415 });
    }

    const buf = await upstream.arrayBuffer();
    if (!buf || buf.byteLength < 1000) {
      return new Response('Empty placeholder image', { status: 404 });
    }

    const headers = new Headers();
    headers.set('Content-Type', ct);
    headers.set('Cache-Control', 'private, max-age=86400');
    return new Response(buf, { status: 200, headers });
  } catch {
    return new Response('Image fetch failed', { status: 502 });
  }
}

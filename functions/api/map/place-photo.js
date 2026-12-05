import { requireManagerOrAdmin } from '../../_lib/auth.js';
import { getGooglePlacesApiKey } from '../../_lib/area-map.js';

/**
 * GET /api/map/place-photo?ref=<google_photo_reference>
 * - Proxy bảo mật ảnh Google Places để không lộ API Key ra trình duyệt.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const ref = (url.searchParams.get('ref') || '').trim().slice(0, 500);
  if (!ref) {
    return new Response('Missing photo reference', { status: 400 });
  }

  const googleKey = await getGooglePlacesApiKey(env).catch(() => '');
  if (!googleKey) {
    return new Response('Google API key not configured', { status: 404 });
  }

  const targetUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=480&photo_reference=${encodeURIComponent(ref)}&key=${encodeURIComponent(googleKey)}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const upstream = await fetch(targetUrl, { redirect: 'follow', signal: controller.signal });
    clearTimeout(timer);
    if (!upstream.ok) {
      return new Response('Photo unavailable', { status: upstream.status });
    }
    const headers = new Headers();
    headers.set('Content-Type', upstream.headers.get('Content-Type') || 'image/jpeg');
    headers.set('Cache-Control', 'private, max-age=86400');
    return new Response(upstream.body, { status: 200, headers });
  } catch {
    return new Response('Photo fetch failed', { status: 502 });
  }
}

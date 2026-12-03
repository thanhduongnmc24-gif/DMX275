import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import { parseDirectCoords } from '../../_lib/area-map.js';

/**
 * GET /api/map/geocode?q=<địa chỉ hoặc tọa độ>
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Hỗ trợ nhập tọa độ/link Google Maps trực tiếp hoặc tìm địa chỉ qua Nominatim OSM (Việt Nam).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim().slice(0, 240);
  if (!q) {
    return jsonResponse({ error: 'Vui lòng nhập tên siêu thị, địa chỉ hoặc tọa độ.' }, 400);
  }

  const direct = parseDirectCoords(q);
  if (direct) {
    return jsonResponse({
      results: [
        {
          short_name: `Tọa độ (${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)})`,
          display_name: `${direct.lat.toFixed(6)}, ${direct.lng.toFixed(6)}`,
          lat: direct.lat,
          lng: direct.lng,
        },
      ],
    });
  }

  const queryText = q.toLowerCase().includes('việt nam') || q.toLowerCase().includes('vietnam') ? q : `${q}, Việt Nam`;
  const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=vn&limit=6&q=${encodeURIComponent(queryText)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    const res = await fetch(nomUrl, {
      headers: {
        'User-Agent': 'DMX275-Portal/1.0 (https://dmx275.pages.dev)',
        'Accept-Language': 'vi,en;q=0.8',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return jsonResponse({ error: 'Dịch vụ tìm địa chỉ tạm thời bận, thử lại sau vài giây.' }, 502);
    }

    const raw = await res.json().catch(() => []);
    const results = (Array.isArray(raw) ? raw : [])
      .map((item) => {
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const displayName = String(item.display_name || '').trim();
        const shortName = String(item.name || displayName.split(',')[0] || q).trim();
        return { short_name: shortName, display_name: displayName, lat, lng };
      })
      .filter(Boolean);

    return jsonResponse({ results });
  } catch {
    return jsonResponse({ error: 'Không kết nối được dịch vụ tìm địa chỉ. Bạn có thể dán tọa độ (vd: 15.1214, 108.7922).' }, 504);
  }
}

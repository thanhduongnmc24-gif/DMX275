import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import { haversineMeters, parseDirectCoords } from '../../_lib/area-map.js';

/**
 * GET /api/map/geocode?q=<địa chỉ hoặc tọa độ>
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Hỗ trợ nhập tọa độ/link Google Maps trực tiếp hoặc tìm song song ArcGIS World Geocoder + Nominatim (Việt Nam).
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

  const arcPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const arcUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&SingleLine=${encodeURIComponent(queryText)}&countryCode=VNM&maxLocations=6&outFields=PlaceName,Place_addr`;
      const res = await fetch(arcUrl, {
        headers: { 'User-Agent': 'DMX275-Portal/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = await res.json().catch(() => null);
      return (Array.isArray(json?.candidates) ? json.candidates : [])
        .map((c) => {
          const lat = Number(c?.location?.y);
          const lng = Number(c?.location?.x);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const displayName = String(c.address || c.attributes?.Place_addr || '').trim();
          const shortName = String(c.attributes?.PlaceName || displayName.split(',')[0] || q).trim();
          return { short_name: shortName, display_name: displayName || shortName, lat, lng };
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  })();

  const nomPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=vn&limit=5&q=${encodeURIComponent(queryText)}`;
      const res = await fetch(nomUrl, {
        headers: {
          'User-Agent': 'DMX275-Portal/1.0 (https://dmx275.pages.dev)',
          'Accept-Language': 'vi,en;q=0.8',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const raw = await res.json().catch(() => []);
      return (Array.isArray(raw) ? raw : [])
        .map((item) => {
          const lat = Number(item.lat);
          const lng = Number(item.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          const displayName = String(item.display_name || '').trim();
          const shortName = String(item.name || displayName.split(',')[0] || q).trim();
          return { short_name: shortName, display_name: displayName, lat, lng };
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  })();

  const [arcRes, nomRes] = await Promise.all([arcPromise, nomPromise]);
  const combined = [];
  for (const item of [...arcRes, ...nomRes]) {
    const dup = combined.some((x) => haversineMeters(x.lat, x.lng, item.lat, item.lng) < 40);
    if (!dup) combined.push(item);
    if (combined.length >= 8) break;
  }

  return jsonResponse({ results: combined });
}

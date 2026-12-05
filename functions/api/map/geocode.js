import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import {
  extractFirstUrl,
  extractPlaceNameFromMapUrl,
  getGooglePlacesApiKey,
  haversineMeters,
  isMapShortOrShareUrl,
  parseDirectCoords,
  resolveMapLink,
} from '../../_lib/area-map.js';

/**
 * GET /api/map/geocode?q=<địa chỉ, tên siêu thị, tọa độ hoặc link Google Maps>&lat=...&lng=...
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Hỗ trợ:
 *   1) Tọa độ trực tiếp (15.126, 108.802 hoặc DMS)
 *   2) Link Google Maps / Apple Maps đầy đủ HOẶC link rút gọn (maps.app.goo.gl, goo.gl/maps, g.co)
 *   3) Tìm kiếm địa điểm ưu tiên theo vị trí hiện tại (Google Places nếu có Key + ArcGIS + Photon + Nominatim)
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const url = new URL(request.url);
  const rawQ = (url.searchParams.get('q') || '').trim().slice(0, 600);
  if (!rawQ) {
    return jsonResponse({ error: 'Vui lòng nhập tên siêu thị, địa chỉ, tọa độ hoặc dán link Google Maps.' }, 400);
  }

  const biasLat = Number(url.searchParams.get('lat'));
  const biasLng = Number(url.searchParams.get('lng'));
  const hasBias = Number.isFinite(biasLat) && Number.isFinite(biasLng) && Math.abs(biasLat) <= 90 && Math.abs(biasLng) <= 180;

  // 1. Tọa độ trực tiếp hoặc link Maps đầy đủ đã chứa sẵn tọa độ
  const direct = parseDirectCoords(rawQ);
  if (direct) {
    const extractedName = extractPlaceNameFromMapUrl(rawQ);
    // Nếu người dùng dán cả khối share từ Google Maps ("Tên siêu thị\nhttps://..."), lấy dòng đầu làm tên gợi ý
    const firstLine = rawQ.split(/\r?\n/)[0].trim();
    const textHint = firstLine && !/^https?:\/\//i.test(firstLine) && !parseDirectCoords(firstLine) ? firstLine.slice(0, 120) : '';
    const shortName = extractedName || textHint || `Tọa độ (${direct.lat.toFixed(5)}, ${direct.lng.toFixed(5)})`;
    return jsonResponse({
      direct: true,
      results: [
        {
          short_name: shortName,
          display_name: `${direct.lat.toFixed(6)}, ${direct.lng.toFixed(6)}`,
          lat: direct.lat,
          lng: direct.lng,
          from_link: Boolean(extractFirstUrl(rawQ)),
        },
      ],
    });
  }

  // 2. Link chia sẻ rút gọn từ Google Maps / Apple Maps (maps.app.goo.gl, goo.gl/maps...)
  let searchQuery = rawQ;
  const embeddedUrl = extractFirstUrl(rawQ);
  if (embeddedUrl && isMapShortOrShareUrl(embeddedUrl)) {
    const resolved = await resolveMapLink(rawQ);
    if (resolved && Number.isFinite(resolved.lat) && Number.isFinite(resolved.lng)) {
      const firstLine = rawQ.split(/\r?\n/)[0].trim();
      const textHint = firstLine && !/^https?:\/\//i.test(firstLine) ? firstLine.slice(0, 120) : '';
      const shortName = resolved.name || textHint || `Vị trí từ Google Maps (${resolved.lat.toFixed(5)}, ${resolved.lng.toFixed(5)})`;
      return jsonResponse({
        direct: true,
        results: [
          {
            short_name: shortName,
            display_name: `${resolved.lat.toFixed(6)}, ${resolved.lng.toFixed(6)} • Giải mã từ link Maps`,
            lat: resolved.lat,
            lng: resolved.lng,
            from_link: true,
          },
        ],
      });
    }
    // Nếu link chỉ lấy được tên địa điểm mà chưa có tọa độ -> dùng tên đó để geocode tiếp
    if (resolved?.name) {
      searchQuery = resolved.name;
    } else {
      const nonUrlText = rawQ.replace(embeddedUrl, '').trim();
      if (nonUrlText) {
        searchQuery = nonUrlText;
      } else {
        return jsonResponse({
          results: [],
          warning: 'Không đọc được tọa độ từ link rút gọn này. Hãy mở link trên Google Maps -> copy tọa độ hoặc dán link đầy đủ.',
        });
      }
    }
  }

  const q = searchQuery.slice(0, 220);
  const queryText = q.toLowerCase().includes('việt nam') || q.toLowerCase().includes('vietnam') ? q : `${q}, Việt Nam`;
  const googleKey = await getGooglePlacesApiKey(env).catch(() => '');

  // 3a. Google Places Text Search (nếu đã cấu hình Key GG -> chính xác nhất tại VN)
  const googlePromise = (async () => {
    if (!googleKey) return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const biasQs = hasBias ? `&location=${biasLat.toFixed(5)},${biasLng.toFixed(5)}&radius=35000` : '';
      const ggUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(queryText)}&language=vi&region=vn${biasQs}&key=${encodeURIComponent(googleKey)}`;
      const res = await fetch(ggUrl, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = await res.json().catch(() => null);
      return (Array.isArray(json?.results) ? json.results : [])
        .slice(0, 5)
        .map((item) => {
          const lat = Number(item?.geometry?.location?.lat);
          const lng = Number(item?.geometry?.location?.lng);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          return {
            short_name: String(item.name || q).trim(),
            display_name: String(item.formatted_address || item.name || q).trim(),
            lat,
            lng,
          };
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  })();

  // 3b. ArcGIS World Geocoder (ưu tiên vị trí gần tâm hiện tại)
  const arcPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const locBias = hasBias ? `&location=${biasLng.toFixed(5)},${biasLat.toFixed(5)}` : '';
      const arcUrl = `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?f=json&SingleLine=${encodeURIComponent(queryText)}&countryCode=VNM${locBias}&maxLocations=6&outFields=PlaceName,Place_addr`;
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

  // 3c. Photon OSM (rất nhanh ~300ms, hỗ trợ bias lat/lon)
  const photonPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      const biasQs = hasBias ? `&lat=${biasLat.toFixed(5)}&lon=${biasLng.toFixed(5)}` : '';
      const pUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}${biasQs}&limit=5`;
      const res = await fetch(pUrl, {
        headers: { 'User-Agent': 'DMX275-Portal/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = await res.json().catch(() => null);
      return (Array.isArray(json?.features) ? json.features : [])
        .map((f) => {
          const coords = f?.geometry?.coordinates;
          const props = f?.properties || {};
          if (!Array.isArray(coords) || coords.length < 2) return null;
          const lng = Number(coords[0]);
          const lat = Number(coords[1]);
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
          if (props.countrycode && String(props.countrycode).toUpperCase() !== 'VN') return null;
          const parts = [props.name, props.street, props.district, props.city, props.state].filter(Boolean);
          const shortName = String(props.name || parts[0] || q).trim();
          return { short_name: shortName, display_name: parts.join(', ') || shortName, lat, lng };
        })
        .filter(Boolean);
    } catch {
      return [];
    }
  })();

  // 3d. Nominatim OSM (Việt Nam)
  const nomPromise = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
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

  const [ggRes, arcRes, photonRes, nomRes] = await Promise.all([googlePromise, arcPromise, photonPromise, nomPromise]);
  const combined = [];
  for (const item of [...ggRes, ...arcRes, ...photonRes, ...nomRes]) {
    const dup = combined.some((x) => haversineMeters(x.lat, x.lng, item.lat, item.lng) < 40);
    if (!dup) combined.push(item);
    if (combined.length >= 8) break;
  }

  return jsonResponse({ results: combined });
}

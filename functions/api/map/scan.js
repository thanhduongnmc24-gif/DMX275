import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import {
  DEFAULT_CENTER,
  DEFAULT_RADIUS_METERS,
  computeOptimalRouteWithOsrm,
  countByCategory,
  getGooglePlacesApiKey,
  loadMapWorkspaceState,
  mergeAndDedupePlaces,
  queryGooglePlaces,
  queryOverpassOsm,
  saveMapWorkspaceState,
} from '../../_lib/area-map.js';

/**
 * POST /api/map/scan
 * - CHỈ Admin hoặc Quản trị viên (manager). Chặn tuyệt đối Nhân viên & Khách (HTTP 403).
 * - Quét 1 hoặc nhiều siêu thị (tối đa 5 tâm) qua OpenStreetMap Overpass (+ Google Places nếu có API key).
 * - Phân loại chuẩn VN (Đối thủ, ĐMX/TGDĐ, Trường học, Chợ, Khác), lọc loại trừ đối thủ, tối ưu tuyến phát tờ rơi và lưu D1.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const current = await loadMapWorkspaceState(env);

  const radius = Math.round(
    Math.max(100, Math.min(15000, Number(body?.radius || current.radius || DEFAULT_RADIUS_METERS)))
  );

  let centers = [];
  if (Array.isArray(body?.centers) && body.centers.length > 0) {
    centers = body.centers
      .map((c, idx) => {
        const lat = Number(c?.lat);
        const lng = Number(c?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
          return null;
        }
        return {
          id: String(c.id || `center_${idx}`).slice(0, 80),
          ten: String(c.ten || `Siêu thị #${idx + 1}`).trim().slice(0, 140),
          lat,
          lng,
        };
      })
      .filter(Boolean)
      .slice(0, 5);
  }

  if (!centers.length) {
    centers = [current.center || { ...DEFAULT_CENTER }];
  }

  const excludeKeywords = Array.isArray(body?.exclude_keywords)
    ? body.exclude_keywords.map((k) => String(k || '').trim()).filter(Boolean)
    : current.exclude_keywords;
  const excludedPlaces = Array.isArray(body?.excluded_places) ? body.excluded_places : current.excluded_places;

  const googleKey = body?.use_google === false ? '' : await getGooglePlacesApiKey(env);

  const rawItems = [];
  const sources = new Set();
  const warnings = [];

  // Quét tuần tự nhẹ nhàng nếu nhiều tâm để tránh chạm rate-limit Overpass
  let osmSuccessCount = 0;
  let ggSuccessCount = 0;

  for (const c of centers) {
    const [osmRes, ggRes] = await Promise.all([
      queryOverpassOsm(c, radius, excludeKeywords),
      googleKey ? queryGooglePlaces(c, radius, googleKey, excludeKeywords) : Promise.resolve({ items: [], ok: false }),
    ]);

    if (osmRes.ok) {
      osmSuccessCount += 1;
      sources.add('OpenStreetMap');
      rawItems.push(...osmRes.items);
    }
    if (ggRes.ok) {
      ggSuccessCount += 1;
      sources.add('Google Places');
      rawItems.push(...ggRes.items);
    }
  }

  if (osmSuccessCount === 0 && ggSuccessCount === 0) {
    warnings.push('Máy chủ bản đồ OpenStreetMap đang quá tải hoặc không phản hồi. Hãy thử quét lại sau vài giây.');
  }

  const places = mergeAndDedupePlaces(rawItems, centers, radius, excludeKeywords, excludedPlaces);
  const counts = countByCategory(places);

  const primaryCenter = centers[0];
  const route = await computeOptimalRouteWithOsrm(primaryCenter, primaryCenter.ten, places, radius);
  const scannedAt = Date.now();
  const sourceList = Array.from(sources);

  const saved = await saveMapWorkspaceState(env, auth.user, {
    ...current,
    center: { lat: primaryCenter.lat, lng: primaryCenter.lng, ten: primaryCenter.ten },
    radius,
    exclude_keywords: excludeKeywords,
    excluded_places: excludedPlaces,
    places,
    route,
    sources: sourceList,
    scanned_at: scannedAt,
  });

  return jsonResponse({
    ok: true,
    workspace: saved,
    places,
    counts,
    route,
    sources: sourceList,
    scanned_at: scannedAt,
    warnings,
  });
}

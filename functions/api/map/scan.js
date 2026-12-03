import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import {
  DEFAULT_CENTER,
  DEFAULT_RADIUS_METERS,
  computeOptimalRouteWithOsrm,
  countByCategory,
  getGooglePlacesApiKey,
  loadMapWorkspaceState,
  mergeAndDedupePlaces,
  queryArcGisPlaces,
  queryGooglePlaces,
  queryOverpassOsm,
  queryPhotonOsm,
  saveMapWorkspaceState,
} from '../../_lib/area-map.js';

/**
 * POST /api/map/scan
 * - CHỈ Admin hoặc Quản trị viên (manager). Chặn tuyệt đối Nhân viên & Khách (HTTP 403).
 * - Quét song song đa nguồn miễn phí: ArcGIS World Places + OpenStreetMap Photon + Overpass OSM (+ Google Places nếu có API key).
 * - Tự động giữ tổng subrequests an toàn dưới hạn mức Cloudflare Workers kể cả khi quét 5 siêu thị cùng lúc.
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
  const compactMode = centers.length > 2;
  const runOverpass = centers.length <= 2;

  const rawItems = [];
  const sources = new Set();
  const warnings = [];

  let anySuccess = false;

  // Quét song song tất cả các tâm siêu thị
  await Promise.all(
    centers.map(async (c) => {
      const [arcRes, photonRes, osmRes, ggRes] = await Promise.all([
        queryArcGisPlaces(c, radius, excludeKeywords, fetch, compactMode),
        queryPhotonOsm(c, radius, excludeKeywords),
        runOverpass ? queryOverpassOsm(c, radius, excludeKeywords) : Promise.resolve({ items: [], ok: false }),
        googleKey && centers.length <= 2
          ? queryGooglePlaces(c, radius, googleKey, excludeKeywords)
          : Promise.resolve({ items: [], ok: false }),
      ]);

      if (arcRes.ok) {
        anySuccess = true;
        sources.add('ArcGIS Places');
        rawItems.push(...arcRes.items);
      }
      if (photonRes.ok) {
        anySuccess = true;
        sources.add('OpenStreetMap');
        rawItems.push(...photonRes.items);
      }
      if (osmRes.ok) {
        anySuccess = true;
        sources.add('OpenStreetMap');
        rawItems.push(...osmRes.items);
      }
      if (ggRes.ok) {
        anySuccess = true;
        sources.add('Google Places');
        rawItems.push(...ggRes.items);
      }
    })
  );

  if (!anySuccess) {
    warnings.push('Các máy chủ bản đồ tạm thời không phản hồi. Hãy thử quét lại sau vài giây.');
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

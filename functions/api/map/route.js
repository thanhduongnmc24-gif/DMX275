import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import {
  DEFAULT_CENTER,
  DEFAULT_RADIUS_METERS,
  computeOptimalRouteWithOsrm,
  loadMapWorkspaceState,
  saveMapWorkspaceState,
} from '../../_lib/area-map.js';

/**
 * POST /api/map/route
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Tính lại tuyến đường phát tờ rơi tối ưu (TSP + 2-opt + OSRM) trên tập địa điểm hiện có.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  const current = await loadMapWorkspaceState(env);

  const center =
    body?.center && Number.isFinite(Number(body.center.lat)) && Number.isFinite(Number(body.center.lng))
      ? {
          lat: Number(body.center.lat),
          lng: Number(body.center.lng),
          ten: String(body.center.ten || current.center?.ten || DEFAULT_CENTER.ten).trim().slice(0, 140),
        }
      : current.center || { ...DEFAULT_CENTER };

  const radius = Math.round(
    Math.max(100, Math.min(15000, Number(body?.radius || current.radius || DEFAULT_RADIUS_METERS)))
  );

  const places = Array.isArray(body?.places) ? body.places : current.places;
  const route = await computeOptimalRouteWithOsrm(center, center.ten, places, radius);

  const saved = await saveMapWorkspaceState(env, auth.user, {
    ...current,
    center,
    radius,
    route,
  });

  return jsonResponse({
    ok: true,
    route,
    workspace: saved,
  });
}

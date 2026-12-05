import { jsonResponse, requireManagerOrAdmin } from '../../_lib/auth.js';
import {
  DEFAULT_CENTER,
  countByCategory,
  getGooglePlacesApiKey,
  isExcludedPlace,
  loadMapWorkspaceState,
  sanitizeZones,
  saveGooglePlacesApiKey,
  saveMapWorkspaceState,
} from '../../_lib/area-map.js';
import { ensurePGAndCheckinTables } from '../../_lib/pg-schedule.js';

function sanitizeStore(s, idx) {
  if (!s || typeof s !== 'object') return null;
  const lat = Number(s.lat);
  const lng = Number(s.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const ten = String(s.ten || '').trim().slice(0, 120) || `Siêu thị #${idx + 1}`;
  const id = String(s.id || `store_${Date.now()}_${idx}`).trim().slice(0, 80);
  return { id, ten, lat, lng };
}

function sanitizeExcludedPlace(p) {
  if (!p || typeof p !== 'object') return null;
  const ten = String(p.ten || '').trim().slice(0, 160);
  if (!ten) return null;
  const lat = Number(p.lat);
  const lng = Number(p.lng);
  return {
    id: String(p.id || `ex_${Date.now()}`).trim().slice(0, 120),
    ten,
    dia_chi: String(p.dia_chi || '').trim().slice(0, 200),
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
  };
}

/**
 * GET /api/map/state
 * - CHỈ Admin hoặc Quản trị viên (manager). Chặn tuyệt đối Nhân viên (user) & Khách (guest) (HTTP 403).
 * - Trả toàn bộ trạng thái bản đồ lưu trong D1 + danh sách Check-in GPS & phân công tuyến để hiện chế độ "Trạng thái phát".
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);
  const [workspace, googleKey, ciRes, assignRow] = await Promise.all([
    loadMapWorkspaceState(env),
    getGooglePlacesApiKey(env),
    env.DB.prepare(
      `SELECT id, nhom, ho_ten, bo_phan, tuyen, dia_diem, ghi_chu, lat, lng, accuracy, link_maps, r2_key, created_at
       FROM checkins
       ORDER BY created_at DESC, id DESC
       LIMIT 150`
    ).all(),
    env.DB.prepare('SELECT payload_json FROM flyer_assignments WHERE id = 1').first(),
  ]);

  let flyerPlan = null;
  if (assignRow?.payload_json) {
    try {
      flyerPlan = JSON.parse(assignRow.payload_json);
    } catch {
      flyerPlan = null;
    }
  }

  const checkins = (ciRes?.results || []).map((r) => ({
    id: r.id,
    nhom: r.nhom,
    ho_ten: r.ho_ten,
    bo_phan: r.bo_phan,
    tuyen: r.tuyen,
    dia_diem: r.dia_diem,
    ghi_chu: r.ghi_chu,
    lat: r.lat,
    lng: r.lng,
    accuracy: r.accuracy,
    link_maps: r.link_maps,
    image_url: r.r2_key ? `/api/images/${r.r2_key}` : '',
    created_at: r.created_at,
  }));

  return jsonResponse({
    workspace,
    has_google_key: Boolean(googleKey),
    checkins,
    flyer_plan: flyerPlan,
  });
}

/**
 * PUT /api/map/state
 * - CHỈ Admin hoặc Quản trị viên (manager).
 * - Lưu thay đổi siêu thị, tâm quét, bán kính, bộ lọc loại trừ đối thủ, quy hoạch khối khu vực, và (tùy chọn) Google Places API Key.
 */
export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = await requireManagerOrAdmin(request, env);
  if (auth.error) return auth.error;

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Dữ liệu bản đồ không hợp lệ.' }, 400);
  }

  const current = await loadMapWorkspaceState(env);
  const next = { ...current };

  if (body.center && typeof body.center === 'object') {
    const lat = Number(body.center.lat);
    const lng = Number(body.center.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
      next.center = {
        lat,
        lng,
        ten: String(body.center.ten || current.center?.ten || DEFAULT_CENTER.ten).trim().slice(0, 140),
      };
    }
  }

  if (body.radius !== undefined) {
    const r = Number(body.radius);
    if (Number.isFinite(r)) {
      next.radius = Math.round(Math.max(100, Math.min(15000, r)));
    }
  }

  if (Array.isArray(body.saved_stores)) {
    next.saved_stores = body.saved_stores.map(sanitizeStore).filter(Boolean).slice(0, 30);
  }

  if (Array.isArray(body.selected_store_ids)) {
    const validIds = new Set(next.saved_stores.map((s) => s.id));
    next.selected_store_ids = body.selected_store_ids
      .map((id) => String(id || '').trim())
      .filter((id) => validIds.has(id))
      .slice(0, 5);
  }

  let exclusionsChanged = false;
  if (Array.isArray(body.exclude_keywords)) {
    const seen = new Set();
    next.exclude_keywords = body.exclude_keywords
      .map((k) => String(k || '').trim().slice(0, 80))
      .filter((k) => {
        if (!k) return false;
        const low = k.toLowerCase();
        if (seen.has(low)) return false;
        seen.add(low);
        return true;
      })
      .slice(0, 80);
    exclusionsChanged = true;
  }

  if (Array.isArray(body.excluded_places)) {
    next.excluded_places = body.excluded_places.map(sanitizeExcludedPlace).filter(Boolean).slice(0, 200);
    exclusionsChanged = true;
  }

  if (Array.isArray(body.zones)) {
    next.zones = sanitizeZones(body.zones);
  }

  if (body.zone_origin && typeof body.zone_origin === 'object') {
    const zLat = Number(body.zone_origin.lat);
    const zLng = Number(body.zone_origin.lng);
    if (Number.isFinite(zLat) && Number.isFinite(zLng) && zLat >= -90 && zLat <= 90 && zLng >= -180 && zLng <= 180) {
      next.zone_origin = { lat: zLat, lng: zLng };
    }
  }

  if (body.zone_grid_m !== undefined) {
    const gm = Number(body.zone_grid_m);
    if (Number.isFinite(gm)) {
      next.zone_grid_m = Math.round(Math.max(100, Math.min(800, gm)));
    }
  }

  // Nếu thay đổi danh sách loại trừ -> tự lọc ngay các điểm đang hiển thị
  if (exclusionsChanged && Array.isArray(next.places)) {
    next.places = next.places.filter(
      (p) => !isExcludedPlace(p, next.exclude_keywords, next.excluded_places)
    );
    next.counts = countByCategory(next.places);
  }

  let hasGoogleKey = Boolean(await getGooglePlacesApiKey(env));
  if (typeof body.google_places_api_key === 'string') {
    hasGoogleKey = await saveGooglePlacesApiKey(env, body.google_places_api_key);
  }

  const saved = await saveMapWorkspaceState(env, auth.user, next);
  return jsonResponse({
    ok: true,
    workspace: saved,
    has_google_key: hasGoogleKey,
  });
}

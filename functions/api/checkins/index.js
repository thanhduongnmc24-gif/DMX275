import { jsonResponse, requireAdmin, requireAuth } from '../../_lib/auth.js';
import {
  ensurePGAndCheckinTables,
  isValidAppsScriptUrl,
  pushCheckinToAppsScript,
} from '../../_lib/pg-schedule.js';
import { enforceR2Quota, uploadCheckinImageToR2 } from '../../_lib/r2.js';
import { ensureStaffSchedulesTable } from '../../_lib/staff-schedule.js';

function sanitizeMapsUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' || u.protocol === 'http:') {
      return u.toString().slice(0, 600);
    }
  } catch {
    return '';
  }
  return '';
}

/**
 * GET /api/checkins
 * - guest (PG): CHỈ trả danh sách PG, lịch sử check-in nhóm PG và phần phân công của PG (tuyệt đối KHÔNG lộ danh sách/lịch NV).
 * - user (NV) & admin: Trả đầy đủ cả PG + NV (NV lấy tự động từ lịch làm việc NV gần nhất trong D1) và lịch sử check-in.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);
  const isGuest = auth.user.role === 'guest';

  const { results: pgRows } = await env.DB.prepare(
    'SELECT id, name, department FROM pg_staff WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
  ).all();

  let nvList = [];
  if (!isGuest) {
    await ensureStaffSchedulesTable(env);
    const latestSched = await env.DB.prepare(
      `SELECT rows_json FROM staff_schedules
       ORDER BY CASE WHEN week_key = 'nodate' THEN '0000-00-00' ELSE week_key END DESC, updated_at DESC
       LIMIT 1`
    ).first();
    if (latestSched?.rows_json) {
      try {
        const parsed = JSON.parse(latestSched.rows_json);
        nvList = (Array.isArray(parsed) ? parsed : [])
          .filter((r) => r && r.ho_ten)
          .map((r) => ({ ten: r.ho_ten, boPhan: r.bo_phan || '', userCode: r.user_code || '' }));
      } catch {
        nvList = [];
      }
    }
  }

  const checkinsQuery = isGuest
    ? env.DB.prepare(
        `SELECT id, nhom, ho_ten, bo_phan, tuyen, dia_diem, ghi_chu, lat, lng, accuracy, link_maps, r2_key, sync_drive_url, created_at
         FROM checkins
         WHERE nhom = 'PG'
         ORDER BY created_at DESC, id DESC
         LIMIT 100`
      )
    : env.DB.prepare(
        `SELECT id, nhom, ho_ten, bo_phan, tuyen, dia_diem, ghi_chu, lat, lng, accuracy, link_maps, r2_key, sync_drive_url, created_at
         FROM checkins
         ORDER BY created_at DESC, id DESC
         LIMIT 150`
      );

  const { results: ciRows } = await checkinsQuery.all();

  let schedulePayload = null;
  const assignRow = await env.DB.prepare('SELECT payload_json FROM flyer_assignments WHERE id = 1').first();
  if (assignRow?.payload_json) {
    try {
      const rawSched = JSON.parse(assignRow.payload_json);
      if (isGuest && rawSched && Array.isArray(rawSched.cacPhanCong)) {
        // Ẩn toàn bộ danh sách tên Nhân viên khỏi ma trận phân công khi tài khoản là Khách (PG)
        schedulePayload = {
          ...rawSched,
          cacPhanCong: rawSched.cacPhanCong
            .filter((o) => Array.isArray(o.danhSachPG) && o.danhSachPG.length > 0)
            .map((o) => ({ ...o, danhSachNV: [] })),
        };
      } else {
        schedulePayload = rawSched;
      }
    } catch {
      schedulePayload = null;
    }
  }

  const history = (ciRows || []).map((r) => ({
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
    sync_drive_url: r.sync_drive_url || '',
    created_at: r.created_at,
  }));

  return jsonResponse({
    staff: {
      pg: (pgRows || []).map((p) => ({ ten: p.name, boPhan: p.department || '' })),
      nv: nvList,
    },
    history,
    schedule: schedulePayload,
    guest_only_pg: isGuest,
  });
}

/**
 * POST /api/checkins (multipart/form-data)
 * - Lưu ảnh minh chứng (đã đóng dấu giờ & GPS) vào R2 (`checkins/YYYY-MM/...`), lưu bản ghi vào D1
 * - Đồng bộ ngầm sang Google Apps Script nếu cấu hình APPS_SCRIPT_URL
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  let formData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse({ error: 'Dữ liệu check-in phải là multipart/form-data.' }, 400);
  }

  const isGuest = auth.user.role === 'guest';
  const rawNhom = String(formData.get('nhom') || 'PG').trim().toUpperCase();
  const nhom = isGuest ? 'PG' : rawNhom === 'NV' ? 'NV' : 'PG';

  const hoTen = String(formData.get('ho_ten') || '').trim().slice(0, 100);
  const boPhan = String(formData.get('bo_phan') || '').trim().slice(0, 100);
  const tuyen = String(formData.get('tuyen') || 'Tuyến 1').trim().slice(0, 80);
  const diaDiem = String(formData.get('dia_diem') || '').trim().slice(0, 200);
  const ghiChu = String(formData.get('ghi_chu') || '').trim().slice(0, 300);

  const latVal = formData.get('lat');
  const lngVal = formData.get('lng');
  const lat = latVal !== null && String(latVal).trim() !== '' ? Number(latVal) : null;
  const lng = lngVal !== null && String(lngVal).trim() !== '' ? Number(lngVal) : null;
  const accuracy = Number(formData.get('accuracy') || 0) || 0;

  const hasCoords =
    lat !== null &&
    lng !== null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    (Math.abs(lat) > 0.001 || Math.abs(lng) > 0.001);

  const rawMaps = sanitizeMapsUrl(formData.get('link_maps'));
  const finalMapsUrl = hasCoords
    ? `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`
    : rawMaps;

  if (!hoTen) {
    return jsonResponse({ error: 'Vui lòng chọn hoặc nhập họ tên nhân sự.' }, 400);
  }
  if (!hasCoords && !finalMapsUrl) {
    return jsonResponse({ error: 'Vui lòng lấy vị trí GPS hoặc dán link Google Maps hợp lệ (https://...).' }, 400);
  }

  const photoFile = formData.get('photo');
  if (!photoFile || typeof photoFile.arrayBuffer !== 'function' || photoFile.size <= 0) {
    return jsonResponse({ error: 'Vui lòng chụp hoặc chọn 1 ảnh minh chứng.' }, 400);
  }

  let uploaded;
  try {
    uploaded = await uploadCheckinImageToR2(env, photoFile);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Ảnh minh chứng không hợp lệ.' }, 400);
  }

  const now = Date.now();
  const insertRes = await env.DB.prepare(
    `INSERT INTO checkins (
       user_id, nhom, ho_ten, bo_phan, tuyen, dia_diem, ghi_chu,
       lat, lng, accuracy, link_maps, r2_key, photo_size_bytes, sync_drive_url, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?)`
  )
    .bind(
      auth.user.id,
      nhom,
      hoTen,
      boPhan,
      tuyen,
      diaDiem || 'Tại vị trí GPS',
      ghiChu,
      hasCoords ? lat : null,
      hasCoords ? lng : null,
      accuracy,
      finalMapsUrl,
      uploaded.r2_key,
      uploaded.size_bytes,
      now
    )
    .run();

  const checkinId = insertRes.meta.last_row_id;
  await enforceR2Quota(env);

  if (isValidAppsScriptUrl(env.APPS_SCRIPT_URL) && typeof context.waitUntil === 'function') {
    context.waitUntil(
      pushCheckinToAppsScript(
        env,
        checkinId,
        {
          ho_ten: hoTen,
          nhom,
          bo_phan: boPhan,
          tuyen,
          dia_diem: diaDiem || 'Tại vị trí GPS',
          ghi_chu: ghiChu,
          lat: hasCoords ? lat : null,
          lng: hasCoords ? lng : null,
          accuracy,
          link_maps: finalMapsUrl,
        },
        uploaded.buffer,
        uploaded.content_type
      )
    );
  }

  return jsonResponse(
    {
      ok: true,
      checkin: {
        id: checkinId,
        nhom,
        ho_ten: hoTen,
        bo_phan: boPhan,
        tuyen,
        dia_diem: diaDiem || 'Tại vị trí GPS',
        ghi_chu: ghiChu,
        lat: hasCoords ? lat : null,
        lng: hasCoords ? lng : null,
        accuracy,
        link_maps: finalMapsUrl,
        image_url: uploaded.url,
        created_at: now,
      },
    },
    201
  );
}

/**
 * DELETE /api/checkins?id=<id> (chỉ Admin)
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  const url = new URL(request.url);
  const id = Number(url.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID lượt check-in không hợp lệ.' }, 400);
  }

  const row = await env.DB.prepare('SELECT r2_key FROM checkins WHERE id = ?').bind(id).first();
  if (row?.r2_key) {
    await env.BUCKET.delete(row.r2_key).catch(() => {});
  }
  await env.DB.prepare('DELETE FROM checkins WHERE id = ?').bind(id).run();
  return jsonResponse({ ok: true });
}

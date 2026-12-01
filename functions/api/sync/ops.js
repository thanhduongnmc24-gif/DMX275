import { jsonResponse } from '../../_lib/auth.js';
import { ensurePGAndCheckinTables, getPGTwoWeeksData } from '../../_lib/pg-schedule.js';
import { ensureStaffSchedulesTable } from '../../_lib/staff-schedule.js';
import { requireSyncAuth, signCheckinImageUrl } from '../../_lib/sync-bridge.js';

function formatVNDateTime(ms) {
  const d = new Date(Number(ms || Date.now()) + 7 * 3600 * 1000);
  const pad = (n) => (n < 10 ? `0${n}` : String(n));
  const dd = pad(d.getUTCDate());
  const mm = pad(d.getUTCMonth() + 1);
  const yyyy = d.getUTCFullYear();
  const hh = pad(d.getUTCHours());
  const mi = pad(d.getUTCMinutes());
  return {
    thoiGian: `${hh}:${mi} ${dd}/${mm}/${yyyy}`,
    ngay: `${dd}/${mm}/${yyyy}`,
  };
}

/**
 * GET /api/sync/ops
 * - Cầu nối bảo mật (Bearer DMX_SYNC_SECRET) trả thẳng dữ liệu từ Cloudflare D1 & ảnh R2 ký tạm 1h
 *   cho Worker `dmx-line-bot` -> App iOS DMX-V2 (không cần lưu bản sao ảnh/JSON lên Supabase).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = requireSyncAuth(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);
  await ensureStaffSchedulesTable(env);

  const origin = new URL(request.url).origin;

  const [pgData, staffRes, checkinsRes, flyerRow] = await Promise.all([
    getPGTwoWeeksData(env),
    env.DB.prepare(
      `SELECT week_key, week_label, has_dates, day_headers_json, rows_json, updated_by_name, updated_at
       FROM staff_schedules
       ORDER BY CASE WHEN week_key = 'nodate' THEN '0000-00-00' ELSE week_key END DESC, updated_at DESC
       LIMIT 6`
    ).all(),
    env.DB.prepare(
      `SELECT id, nhom, ho_ten, bo_phan, tuyen, dia_diem, ghi_chu, lat, lng, accuracy, link_maps, r2_key, created_at
       FROM checkins
       ORDER BY created_at DESC, id DESC
       LIMIT 150`
    ).all(),
    env.DB.prepare('SELECT payload_json FROM flyer_assignments WHERE id = 1').first(),
  ]);

  const staffWeeks = (staffRes?.results || []).map((row) => {
    let dayHeaders = [];
    let rows = [];
    try {
      dayHeaders = JSON.parse(row.day_headers_json || '[]');
    } catch {
      dayHeaders = [];
    }
    try {
      rows = JSON.parse(row.rows_json || '[]');
    } catch {
      rows = [];
    }
    return {
      week_key: row.week_key,
      week_label: row.week_label,
      has_dates: row.has_dates === 1,
      day_headers: Array.isArray(dayHeaders) ? dayHeaders : [],
      rows: Array.isArray(rows) ? rows : [],
      updated_by_name: row.updated_by_name || '',
      updated_at: Number(row.updated_at || 0),
    };
  });

  const ciRows = checkinsRes?.results || [];
  const checkins = await Promise.all(
    ciRows.map(async (r, idx) => {
      const dt = formatVNDateTime(r.created_at);
      const hasCoords = r.lat !== null && r.lat !== undefined && r.lng !== null && r.lng !== undefined;
      const linkAnh = r.r2_key ? await signCheckinImageUrl(origin, r.r2_key, env, 3600) : '';
      return {
        stt: ciRows.length - idx,
        thoiGian: dt.thoiGian,
        ngay: dt.ngay,
        nhom: r.nhom || 'PG',
        hoTen: r.ho_ten || '',
        boPhan: r.bo_phan || '',
        tuyen: r.tuyen || '',
        diaDiem: r.dia_diem || '',
        toaDo: hasCoords ? `${Number(r.lat).toFixed(6)}, ${Number(r.lng).toFixed(6)}` : '',
        lat: hasCoords ? Number(r.lat) : null,
        lng: hasCoords ? Number(r.lng) : null,
        linkMaps: r.link_maps || '',
        linkDrive: '',
        linkAnh,
        fileId: '',
        ghiChu: r.ghi_chu || '',
      };
    })
  );

  let flyerPlan = null;
  if (flyerRow?.payload_json) {
    try {
      flyerPlan = JSON.parse(flyerRow.payload_json);
    } catch {
      flyerPlan = null;
    }
  }

  return jsonResponse({
    ok: true,
    storage: 'cloudflare-d1-r2',
    syncedAt: Date.now(),
    pg: {
      staff: pgData.staff,
      weeks: pgData.weeks,
    },
    staff: {
      weeks: staffWeeks,
    },
    checkins,
    flyerPlan,
  });
}

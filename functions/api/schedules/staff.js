import { jsonResponse, requireAdmin, requireStaff, requireStaffCanPost } from '../../_lib/auth.js';
import {
  buildWeekMetaFromMonday,
  ensureStaffSchedulesTable,
  getMondayDateVN,
  getVNNowDate,
  parseStaffScheduleTSV,
} from '../../_lib/staff-schedule.js';

/**
 * GET /api/schedules/staff?week=<week_key>
 * - Chỉ Admin và Tài khoản thường (Nhân viên). CHẶN tuyệt đối Tài khoản Khách (PG) (HTTP 403).
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureStaffSchedulesTable(env);

  const nowVN = getVNNowDate();
  const currentMeta = buildWeekMetaFromMonday(getMondayDateVN(nowVN, 0));
  const nextMeta = buildWeekMetaFromMonday(getMondayDateVN(nowVN, 1));

  const { results: weeksList } = await env.DB.prepare(
    `SELECT week_key, week_label, has_dates, updated_by_name, updated_at
     FROM staff_schedules
     ORDER BY CASE WHEN week_key = 'nodate' THEN '0000-00-00' ELSE week_key END DESC
     LIMIT 24`
  ).all();

  const weeks = weeksList || [];
  const url = new URL(request.url);
  const requestedWeek = (url.searchParams.get('week') || '').trim();

  let selectedKey = requestedWeek;
  if (!selectedKey || !weeks.some((w) => w.week_key === selectedKey)) {
    // Ưu tiên tuần hiện tại, rồi tuần tiếp theo, rồi tuần mới nhất đã đăng
    if (weeks.some((w) => w.week_key === currentMeta.week_key)) {
      selectedKey = currentMeta.week_key;
    } else if (weeks.some((w) => w.week_key === nextMeta.week_key)) {
      selectedKey = nextMeta.week_key;
    } else {
      selectedKey = weeks[0]?.week_key || '';
    }
  }

  let activeSchedule = null;
  if (selectedKey) {
    const row = await env.DB.prepare(
      `SELECT week_key, week_label, has_dates, day_headers_json, rows_json, updated_by_name, updated_at
       FROM staff_schedules
       WHERE week_key = ?`
    )
      .bind(selectedKey)
      .first();

    if (row) {
      activeSchedule = {
        week_key: row.week_key,
        week_label: row.week_label,
        has_dates: row.has_dates === 1,
        day_headers: JSON.parse(row.day_headers_json || '[]'),
        rows: JSON.parse(row.rows_json || '[]'),
        updated_by_name: row.updated_by_name || '',
        updated_at: row.updated_at,
      };
    }
  }

  return jsonResponse({
    weeks,
    active: activeSchedule,
    suggested_weeks: {
      current: { week_key: currentMeta.week_key, week_label: currentMeta.week_label, khoang_ngay: currentMeta.khoang_ngay },
      next: { week_key: nextMeta.week_key, week_label: nextMeta.week_label, khoang_ngay: nextMeta.khoang_ngay },
    },
    can_manage: auth.user.role === 'admin' || auth.user.role === 'manager' || auth.user.can_post === 1,
    can_delete: auth.user.role === 'admin',
  });
}

/**
 * POST /api/schedules/staff
 * - Chỉ Admin hoặc Tài khoản thường có chức năng đăng bài (can_post = 1) mới được dán/cập nhật lịch nhân viên!
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaffCanPost(request, env);
  if (auth.error) return auth.error;

  await ensureStaffSchedulesTable(env);

  const body = await request.json().catch(() => null);
  const rawText = String(body?.raw_text || '');
  const fallbackWeek = String(body?.fallback_week || 'current').trim();
  const customLabel = String(body?.custom_label || '').trim().slice(0, 120);

  if (!rawText.trim()) {
    return jsonResponse({ error: 'Vui lòng dán bảng lịch làm việc nhân viên.' }, 400);
  }
  if (rawText.length > 250000) {
    return jsonResponse({ error: 'Nội dung dán quá lớn (tối đa 250 KB).' }, 400);
  }

  let parsed;
  try {
    parsed = parseStaffScheduleTSV(rawText, { fallbackWeek });
  } catch (err) {
    return jsonResponse({ error: err.message || 'Không phân tích được bảng lịch nhân viên.' }, 400);
  }

  const finalLabel = customLabel || parsed.week_label;
  const now = Date.now();
  const updaterName = auth.user.display_name
    ? `${auth.user.display_name} (${auth.user.username})`
    : auth.user.username;

  await env.DB.prepare(
    `INSERT INTO staff_schedules (
       week_key, week_label, has_dates, day_headers_json, rows_json, raw_tsv, updated_by, updated_by_name, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(week_key) DO UPDATE SET
       week_label = excluded.week_label,
       has_dates = excluded.has_dates,
       day_headers_json = excluded.day_headers_json,
       rows_json = excluded.rows_json,
       raw_tsv = excluded.raw_tsv,
       updated_by = excluded.updated_by,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`
  )
    .bind(
      parsed.week_key,
      finalLabel,
      parsed.has_dates ? 1 : 0,
      JSON.stringify(parsed.day_headers),
      JSON.stringify(parsed.rows),
      rawText.slice(0, 250000),
      auth.user.id,
      updaterName,
      now
    )
    .run();

  return jsonResponse(
    {
      ok: true,
      schedule: {
        week_key: parsed.week_key,
        week_label: finalLabel,
        has_dates: parsed.has_dates,
        day_headers: parsed.day_headers,
        rows: parsed.rows,
        staff_count: parsed.rows.length,
        updated_by_name: updaterName,
        updated_at: now,
      },
    },
    201
  );
}

/**
 * DELETE /api/schedules/staff?week=<week_key>
 * - Chỉ Admin mới được xóa lịch tuần nhân viên (Quản trị viên & Nhân viên không được xóa).
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensureStaffSchedulesTable(env);

  const url = new URL(request.url);
  const weekKey = (url.searchParams.get('week') || '').trim();
  if (!weekKey) {
    return jsonResponse({ error: 'Thiếu mã tuần cần xóa.' }, 400);
  }

  await env.DB.prepare('DELETE FROM staff_schedules WHERE week_key = ?').bind(weekKey).run();
  return jsonResponse({ ok: true });
}

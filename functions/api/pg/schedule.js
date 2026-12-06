import { jsonResponse, requireAuth } from '../../_lib/auth.js';
import {
  ensurePGAndCheckinTables,
  getPGRegistrationLock,
  getPGTwoWeeksData,
  getTwoPGWeekMetas,
  normalizePGShiftValue,
  setPGRegistrationLock,
} from '../../_lib/pg-schedule.js';

/**
 * GET /api/pg/schedule
 * - Cho phép tất cả vai trò (Admin, Quản trị viên, Nhân viên, Khách PG, Quản lý PG).
 * - Trả kèm trạng thái khóa đăng ký lịch PG.
 */
export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  const canManage =
    auth.user.role === 'admin' ||
    auth.user.role === 'manager' ||
    (auth.user.role === 'user' && auth.user.can_post === 1);
  const canDelete = auth.user.role === 'admin';
  const isPGManager = auth.user.role === 'pg_manager';

  const [payload, lock] = await Promise.all([
    getPGTwoWeeksData(env),
    getPGRegistrationLock(env),
  ]);

  return jsonResponse({
    ...payload,
    can_manage_staff: canManage,
    can_delete_staff: canDelete,
    is_pg_manager: isPGManager,
    can_lock_schedule: isPGManager,
    registration_lock: lock,
  });
}

/**
 * PUT /api/pg/schedule
 * - CHỈ Quản lý PG (pg_manager) được phép khóa hoặc mở lại chức năng đăng ký lịch PG.
 */
export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  if (auth.user.role !== 'pg_manager') {
    return jsonResponse(
      { error: 'Chỉ tài khoản Quản lý PG mới có quyền khóa hoặc mở đăng ký lịch PG.' },
      403
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body.locked !== 'boolean') {
    return jsonResponse({ error: 'Dữ liệu khóa lịch không hợp lệ.' }, 400);
  }

  const lock = await setPGRegistrationLock(env, body.locked, auth.user);
  return jsonResponse({
    ok: true,
    registration_lock: lock,
  });
}

/**
 * POST /api/pg/schedule
 * - Lưu đăng ký ca 7 ngày cho 1 PG.
 * - Khi Quản lý PG đã KHÓA đăng ký lịch: CHỈ Quản lý PG mới được sửa & lưu lịch, mọi tài khoản khác bị chặn (403).
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireAuth(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  const lock = await getPGRegistrationLock(env);
  if (lock.locked && auth.user.role !== 'pg_manager') {
    return jsonResponse(
      {
        error: `Quản lý PG (${lock.locked_by_name || 'Quản lý PG'}) đã khóa đăng ký lịch làm việc. Chỉ Quản lý PG mới được sửa lịch.`,
      },
      403
    );
  }

  const body = await request.json().catch(() => null);
  const weekKey = String(body?.week_key || '').trim();
  const staffName = String(body?.staff_name || '').trim();
  const rawShifts = Array.isArray(body?.shifts) ? body.shifts : [];

  if (!staffName) {
    return jsonResponse({ error: 'Vui lòng chọn tên PG cần đăng ký.' }, 400);
  }
  if (rawShifts.length !== 7) {
    return jsonResponse({ error: 'Danh sách ca đăng ký phải gồm đúng 7 ngày (Thứ 2 – Chủ nhật).' }, 400);
  }

  const metas = getTwoPGWeekMetas();
  const validWeekKeys = new Set([metas.current.week_key, metas.next.week_key]);
  if (!validWeekKeys.has(weekKey)) {
    return jsonResponse({ error: 'Chỉ được phép đăng ký cho Tuần hiện tại hoặc Tuần tiếp theo.' }, 400);
  }

  const pgRow = await env.DB.prepare(
    'SELECT id, name, department FROM pg_staff WHERE name = ? AND is_active = 1'
  )
    .bind(staffName)
    .first();

  if (!pgRow) {
    return jsonResponse({ error: `Không tìm thấy PG "${staffName}" trong danh sách PG đang hoạt động.` }, 404);
  }

  const normalizedShifts = [];
  for (let d = 0; d < 7; d++) {
    const item = rawShifts[d];
    const val = typeof item === 'string' ? item : item?.ca || '';
    const customGio = item && typeof item === 'object' ? item.gio || '' : '';
    normalizedShifts.push(normalizePGShiftValue(val, customGio));
  }

  const now = Date.now();
  const updaterName = auth.user.display_name
    ? `${auth.user.display_name} (${auth.user.username})`
    : auth.user.username;

  await env.DB.prepare(
    `INSERT INTO pg_week_shifts (week_key, staff_name, department, shifts_json, updated_by, updated_by_name, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(week_key, staff_name) DO UPDATE SET
       department = excluded.department,
       shifts_json = excluded.shifts_json,
       updated_by = excluded.updated_by,
       updated_by_name = excluded.updated_by_name,
       updated_at = excluded.updated_at`
  )
    .bind(
      weekKey,
      pgRow.name,
      pgRow.department || '',
      JSON.stringify(normalizedShifts),
      auth.user.id,
      updaterName,
      now
    )
    .run();

  const updated = await getPGTwoWeeksData(env);
  return jsonResponse({
    ok: true,
    staff_name: pgRow.name,
    week_key: weekKey,
    updated_at: now,
    registration_lock: lock,
    ...updated,
  });
}

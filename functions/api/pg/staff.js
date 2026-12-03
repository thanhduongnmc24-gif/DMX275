import { jsonResponse, requireAdmin, requireStaffCanPost } from '../../_lib/auth.js';
import { ensurePGAndCheckinTables, getPGTwoWeeksData } from '../../_lib/pg-schedule.js';

/**
 * POST /api/pg/staff
 * - Admin hoặc Tài khoản thường có chức năng đăng bài (can_post = 1) quản lý danh sách PG động.
 * - Hỗ trợ thêm 1 người ({ name, department }) hoặc dán nhiều dòng ({ bulk_text }: "Tên PG\tNgành" hoặc "Tên PG - Ngành").
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaffCanPost(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  const body = await request.json().catch(() => null);
  const bulkText = String(body?.bulk_text || '').trim();
  const now = Date.now();

  const items = [];
  if (bulkText) {
    const lines = bulkText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      let name = '';
      let dept = '';
      if (line.includes('\t')) {
        const parts = line.split('\t').map((p) => p.trim()).filter(Boolean);
        // Nếu dán 2 cột từ Sheet PG: [Ngành, Tên] hoặc [Tên, Ngành]
        if (parts.length >= 2) {
          name = parts[0];
          dept = parts[1];
        } else {
          name = parts[0] || '';
        }
      } else if (line.includes(' - ')) {
        const idx = line.indexOf(' - ');
        name = line.slice(0, idx).trim();
        dept = line.slice(idx + 3).trim();
      } else {
        name = line;
      }
      if (name && name.length <= 80) {
        items.push({ name, department: dept.slice(0, 80) });
      }
    }
  } else {
    const name = String(body?.name || '').trim().slice(0, 80);
    const department = String(body?.department || '').trim().slice(0, 80);
    if (name) items.push({ name, department });
  }

  if (items.length === 0) {
    return jsonResponse({ error: 'Vui lòng nhập ít nhất 1 tên PG hợp lệ.' }, 400);
  }

  const maxOrderRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) AS mx FROM pg_staff').first();
  let nextOrder = Number(maxOrderRow?.mx || 0);

  const stmts = items.map((item) => {
    nextOrder += 1;
    return env.DB.prepare(
      `INSERT INTO pg_staff (name, department, sort_order, is_active, updated_at)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(name) DO UPDATE SET
         department = CASE WHEN excluded.department != '' THEN excluded.department ELSE pg_staff.department END,
         is_active = 1,
         updated_at = excluded.updated_at`
    ).bind(item.name, item.department, nextOrder, now);
  });

  for (let i = 0; i < stmts.length; i += 40) {
    await env.DB.batch(stmts.slice(i, i + 40));
  }

  const updated = await getPGTwoWeeksData(env);
  return jsonResponse({ ok: true, added_count: items.length, ...updated }, 201);
}

/**
 * DELETE /api/pg/staff?id=<id>
 * - Chỉ Admin mới được xóa tên nhân sự PG (Quản trị viên & Nhân viên không được xóa).
 */
export async function onRequestDelete(context) {
  const { request, env } = context;
  const auth = await requireAdmin(request, env);
  if (auth.error) return auth.error;

  await ensurePGAndCheckinTables(env);

  const url = new URL(request.url);
  const id = Number(url.searchParams.get('id'));
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID PG không hợp lệ.' }, 400);
  }

  await env.DB.prepare('UPDATE pg_staff SET is_active = 0, updated_at = ? WHERE id = ?')
    .bind(Date.now(), id)
    .run();

  const updated = await getPGTwoWeeksData(env);
  return jsonResponse({ ok: true, ...updated });
}

import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import {
  ensureOrdersSchema,
  formatOrderRow,
  formatUserLabel,
  normalizeOptionalText,
} from '../../_lib/orders.js';
import { notifyOrderCompleted, notifyOrderHandlerNote } from '../../_lib/webpush.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureOrdersSchema(env);

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID yêu cầu không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare('SELECT * FROM order_requests WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy yêu cầu xử lý đơn này.' }, 404);
  }

  const isAssignee = Number(existing.assignee_id) === auth.user.id;
  const isAdmin = auth.user.role === 'admin';
  if (!isAssignee && !isAdmin) {
    return jsonResponse(
      { error: 'Chỉ người được giao xử lý (hoặc Admin) mới có quyền cập nhật đơn này.' },
      403
    );
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Dữ liệu cập nhật không hợp lệ.' }, 400);
  }

  const action = String(body.action || '').trim(); // 'complete' | 'reopen' | 'notify_note'
  const hasHandlerNote = typeof body.handler_note === 'string';
  const nextHandlerNote = hasHandlerNote
    ? normalizeOptionalText(body.handler_note, 500)
    : existing.handler_note || '';
  const now = Date.now();
  const actorName = formatUserLabel(auth.user);

  let nextStatus = existing.status;
  let nextHandledBy = existing.handled_by;
  let nextHandledByName = existing.handled_by_name || '';
  let nextHandledAt = existing.handled_at || null;
  let pushMode = null;

  if (action === 'complete' || body.status === 'done') {
    nextStatus = 'done';
    nextHandledBy = auth.user.id;
    nextHandledByName = actorName;
    nextHandledAt = now;
    pushMode = 'completed';
  } else if (action === 'reopen' || body.status === 'pending') {
    nextStatus = 'pending';
    nextHandledBy = null;
    nextHandledByName = '';
    nextHandledAt = null;
  } else if (action === 'notify_note') {
    if (!nextHandlerNote) {
      return jsonResponse({ error: 'Vui lòng nhập nội dung ghi chú trước khi gửi thông báo.' }, 400);
    }
    pushMode = 'note';
  } else if (hasHandlerNote) {
    if (nextHandlerNote && nextHandlerNote !== (existing.handler_note || '')) {
      pushMode = 'note';
    }
  } else {
    return jsonResponse({ error: 'Thiếu thao tác cần thực hiện.' }, 400);
  }

  await env.DB.prepare(
    `UPDATE order_requests
     SET status = ?,
         handler_note = ?,
         handled_by = ?,
         handled_by_name = ?,
         handled_at = ?,
         updated_at = ?
     WHERE id = ?`
  )
    .bind(nextStatus, nextHandlerNote, nextHandledBy, nextHandledByName, nextHandledAt, now, id)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM order_requests WHERE id = ?')
    .bind(id)
    .first();
  const updatedOrder = formatOrderRow(updatedRow);

  if (pushMode === 'completed') {
    const task = notifyOrderCompleted(env, updatedOrder).catch(() => {});
    if (typeof context.waitUntil === 'function') context.waitUntil(task);
    else await task;
  } else if (pushMode === 'note') {
    const task = notifyOrderHandlerNote(env, updatedOrder, actorName).catch(() => {});
    if (typeof context.waitUntil === 'function') context.waitUntil(task);
    else await task;
  }

  return jsonResponse({
    order: updatedOrder,
    notified: Boolean(pushMode),
  });
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureOrdersSchema(env);

  const id = Number(params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'ID yêu cầu không hợp lệ.' }, 400);
  }

  const existing = await env.DB.prepare(
    'SELECT id, created_by, status, image_r2_key FROM order_requests WHERE id = ?'
  )
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Không tìm thấy yêu cầu xử lý đơn này.' }, 404);
  }

  const isAdmin = auth.user.role === 'admin';
  const isCreatorPending = Number(existing.created_by) === auth.user.id && existing.status === 'pending';

  if (!isAdmin && !isCreatorPending) {
    return jsonResponse(
      { error: 'Chỉ Admin hoặc người tạo (khi đơn chưa xử lý) mới có quyền xóa yêu cầu này.' },
      403
    );
  }

  await env.DB.prepare('DELETE FROM order_requests WHERE id = ?').bind(id).run();
  if (existing.image_r2_key && env.BUCKET) {
    await env.BUCKET.delete(existing.image_r2_key).catch(() => {});
  }
  return jsonResponse({ ok: true, deleted_id: id });
}

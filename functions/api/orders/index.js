import { jsonResponse, requireStaff } from '../../_lib/auth.js';
import {
  ensureOrdersSchema,
  formatOrderRow,
  formatUserLabel,
  getConfiguredOrderHandlers,
  normalizeOptionalText,
  normalizeOrderCode,
} from '../../_lib/orders.js';
import { notifyOrderAssigned } from '../../_lib/webpush.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureOrdersSchema(env);

  const url = new URL(request.url);
  const scope = (url.searchParams.get('scope') || 'all').trim();
  const status = (url.searchParams.get('status') || 'ALL').trim();
  const q = (url.searchParams.get('q') || '').trim();
  const limit = Math.min(300, Math.max(10, parseInt(url.searchParams.get('limit') || '150', 10) || 150));

  const where = [];
  const binds = [];

  if (scope === 'assigned') {
    where.push('assignee_id = ?');
    binds.push(auth.user.id);
  } else if (scope === 'mine') {
    where.push('created_by = ?');
    binds.push(auth.user.id);
  }

  if (status === 'pending' || status === 'done') {
    where.push('status = ?');
    binds.push(status);
  }

  if (q) {
    const like = `%${q}%`;
    where.push(
      `(order_code LIKE ? OR order_type LIKE ? OR note LIKE ? OR handler_note LIKE ? OR created_by_name LIKE ? OR assignee_name LIKE ?)`
    );
    binds.push(like, like, like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const [ordersRes, handlers, statsRow] = await Promise.all([
    env.DB.prepare(
      `SELECT *
       FROM order_requests
       ${whereSql}
       ORDER BY created_at DESC, id DESC
       LIMIT ?`
    )
      .bind(...binds, limit)
      .all(),
    getConfiguredOrderHandlers(env),
    env.DB.prepare(
      `SELECT
         COUNT(*) AS all_total,
         SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS all_pending,
         SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS all_done,
         SUM(CASE WHEN assignee_id = ? THEN 1 ELSE 0 END) AS assigned_total,
         SUM(CASE WHEN assignee_id = ? AND status = 'pending' THEN 1 ELSE 0 END) AS assigned_pending,
         SUM(CASE WHEN created_by = ? THEN 1 ELSE 0 END) AS mine_total,
         SUM(CASE WHEN created_by = ? AND status = 'pending' THEN 1 ELSE 0 END) AS mine_pending
       FROM order_requests`
    )
      .bind(auth.user.id, auth.user.id, auth.user.id, auth.user.id)
      .first(),
  ]);

  return jsonResponse({
    orders: (ordersRes.results || []).map(formatOrderRow),
    handlers,
    is_admin: auth.user.role === 'admin',
    counts: {
      all: Number(statsRow?.all_total || 0),
      pending: Number(statsRow?.all_pending || 0),
      done: Number(statsRow?.all_done || 0),
      assigned_total: Number(statsRow?.assigned_total || 0),
      assigned_pending: Number(statsRow?.assigned_pending || 0),
      mine_total: Number(statsRow?.mine_total || 0),
      mine_pending: Number(statsRow?.mine_pending || 0),
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireStaff(request, env);
  if (auth.error) return auth.error;

  await ensureOrdersSchema(env);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: 'Dữ liệu yêu cầu không hợp lệ.' }, 400);
  }

  const orderCode = normalizeOrderCode(body.order_code);
  const orderType = normalizeOptionalText(body.order_type, 120);
  const note = normalizeOptionalText(body.note, 500);
  const assigneeId = Number(body.assignee_id);

  if (!orderCode) {
    return jsonResponse({ error: 'Vui lòng nhập mã đơn hàng (ví dụ: 00076SO26110047111).' }, 400);
  }

  const handlers = await getConfiguredOrderHandlers(env);
  if (!handlers.length) {
    return jsonResponse(
      { error: 'Admin chưa chọn danh sách người xử lý trong phần Cài đặt của tab Xử lý đơn.' },
      400
    );
  }

  const assignee = handlers.find((h) => h.id === assigneeId);
  if (!assignee) {
    return jsonResponse(
      { error: 'Vui lòng chọn người xử lý hợp lệ trong danh sách Admin đã cài đặt.' },
      400
    );
  }

  const now = Date.now();
  const creatorName = formatUserLabel(auth.user);

  const insertRes = await env.DB.prepare(
    `INSERT INTO order_requests (
       order_code, order_type, note, status,
       created_by, created_by_username, created_by_name,
       assignee_id, assignee_username, assignee_name,
       handler_note, handled_by, handled_by_name,
       created_at, handled_at, updated_at
     ) VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, '', NULL, '', ?, NULL, ?)`
  )
    .bind(
      orderCode,
      orderType,
      note,
      auth.user.id,
      auth.user.username,
      creatorName,
      assignee.id,
      assignee.username,
      assignee.label,
      now,
      now
    )
    .run();

  const orderId = insertRes.meta.last_row_id;
  const createdOrder = formatOrderRow({
    id: orderId,
    order_code: orderCode,
    order_type: orderType,
    note,
    status: 'pending',
    created_by: auth.user.id,
    created_by_username: auth.user.username,
    created_by_name: creatorName,
    assignee_id: assignee.id,
    assignee_username: assignee.username,
    assignee_name: assignee.label,
    handler_note: '',
    handled_by: null,
    handled_by_name: '',
    created_at: now,
    handled_at: null,
    updated_at: now,
  });

  if (typeof context.waitUntil === 'function') {
    context.waitUntil(notifyOrderAssigned(env, createdOrder).catch(() => {}));
  } else {
    await notifyOrderAssigned(env, createdOrder).catch(() => {});
  }

  return jsonResponse({ order: createdOrder }, 201);
}

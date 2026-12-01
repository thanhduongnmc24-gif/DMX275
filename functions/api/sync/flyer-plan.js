import { jsonResponse } from '../../_lib/auth.js';
import { ensurePGAndCheckinTables } from '../../_lib/pg-schedule.js';
import { requireSyncAuth } from '../../_lib/sync-bridge.js';

/**
 * POST /api/sync/flyer-plan
 * - Nhận ma trận phân tuyến & lịch phát tờ rơi từ App iOS DMX-V2 (qua Worker `dmx-line-bot`)
 *   và lưu thẳng vào bảng Cloudflare D1 `flyer_assignments`.
 */
export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = requireSyncAuth(request, env);
  if (auth.error) return auth.error;

  const rawText = await request.text();
  if (!rawText || rawText.length > 512 * 1024) {
    return jsonResponse({ error: 'Dữ liệu kế hoạch phát tờ rơi không hợp lệ hoặc quá lớn.' }, 400);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse({ error: 'JSON kế hoạch phát tờ rơi không hợp lệ.' }, 400);
  }

  if (!body || typeof body !== 'object' || (!Array.isArray(body.cacPhanCong) && !Array.isArray(body.cacTuyen))) {
    return jsonResponse({ error: 'Thiếu danh sách tuyến hoặc phân công phát tờ rơi.' }, 400);
  }

  await ensurePGAndCheckinTables(env);
  const now = Date.now();
  const capNhatLuc = new Date(now).toISOString();
  const payload = {
    ...body,
    capNhatLuc,
  };

  await env.DB.prepare(
    `INSERT INTO flyer_assignments (id, payload_json, updated_at)
     VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
  )
    .bind(JSON.stringify(payload), now)
    .run();

  return jsonResponse({ ok: true, storage: 'cloudflare-d1', capNhatLuc });
}

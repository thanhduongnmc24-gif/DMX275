import {
  buildWeekMetaFromMonday,
  getMondayDateVN,
  getVNNowDate,
} from './staff-schedule.js';

export const PG_SHIFT_TIME_MAP = {
  'SÁNG': '8h-16h',
  'CHIỀU': '15h-20h',
  'GÃY ( SÁNG VS CHIỀU)': '8h-20h',
  'OFF': '',
  'ST #': 'ST khác',
};

export function normalizePGShiftValue(raw) {
  const s = String(raw || '').trim();
  if (!s) return { ca: '', gio: '' };
  const up = s.toUpperCase();
  if (up === 'SÁNG' || up === 'SANG') return { ca: 'SÁNG', gio: PG_SHIFT_TIME_MAP['SÁNG'] };
  if (up === 'CHIỀU' || up === 'CHIEU') return { ca: 'CHIỀU', gio: PG_SHIFT_TIME_MAP['CHIỀU'] };
  if (up.includes('GÃY') || up.includes('GAY')) {
    return { ca: 'GÃY ( SÁNG VS CHIỀU)', gio: PG_SHIFT_TIME_MAP['GÃY ( SÁNG VS CHIỀU)'] };
  }
  if (up === 'OFF') return { ca: 'OFF', gio: '' };
  if (up.startsWith('ST')) return { ca: 'ST #', gio: PG_SHIFT_TIME_MAP['ST #'] };
  return { ca: s.slice(0, 40), gio: '' };
}

export function isValidAppsScriptUrl(url) {
  const s = String(url || '').trim();
  return s.startsWith('https://script.google.com/macros/s/');
}

export async function ensurePGAndCheckinTables(env) {
  await env.DB.batch([
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS pg_staff (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        department TEXT NOT NULL DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS pg_week_shifts (
        week_key TEXT NOT NULL,
        staff_name TEXT NOT NULL COLLATE NOCASE,
        department TEXT NOT NULL DEFAULT '',
        shifts_json TEXT NOT NULL,
        updated_by INTEGER,
        updated_by_name TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (week_key, staff_name)
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS checkins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        nhom TEXT NOT NULL DEFAULT 'PG' CHECK (nhom IN ('PG', 'NV')),
        ho_ten TEXT NOT NULL,
        bo_phan TEXT NOT NULL DEFAULT '',
        tuyen TEXT NOT NULL DEFAULT '',
        dia_diem TEXT NOT NULL DEFAULT '',
        ghi_chu TEXT NOT NULL DEFAULT '',
        lat REAL,
        lng REAL,
        accuracy REAL DEFAULT 0,
        link_maps TEXT NOT NULL DEFAULT '',
        r2_key TEXT NOT NULL DEFAULT '',
        photo_size_bytes INTEGER NOT NULL DEFAULT 0,
        sync_drive_url TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      )`
    ),
    env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS flyer_assignments (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL
      )`
    ),
  ]);
}

export function getTwoPGWeekMetas(nowVN = getVNNowDate()) {
  const curMon = getMondayDateVN(nowVN, 0);
  const nextMon = getMondayDateVN(nowVN, 1);
  const cur = buildWeekMetaFromMonday(curMon);
  const next = buildWeekMetaFromMonday(nextMon);
  return {
    current: {
      kind: 'current',
      badge: 'Tuần hiện tại',
      ...cur,
    },
    next: {
      kind: 'next',
      badge: 'Tuần tiếp theo',
      ...next,
    },
  };
}

/**
 * Chuyển đổi weekKey từ Apps Script (VD: '2026-12-T1' hoặc '30/11-06/12') sang ISO Monday 'YYYY-MM-DD'
 */
function parseAppsScriptWeekKeyToMondayIso(wkObj) {
  if (!wkObj) return null;
  if (typeof wkObj.weekKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(wkObj.weekKey.trim())) {
    return wkObj.weekKey.trim();
  }
  const metas = getTwoPGWeekMetas();
  if (wkObj.kind === 'current') return metas.current.week_key;
  if (wkObj.kind === 'next') return metas.next.week_key;
  return null;
}

export async function getPGTwoWeeksData(env) {
  await ensurePGAndCheckinTables(env);
  const metas = getTwoPGWeekMetas();
  const weekKeys = [metas.current.week_key, metas.next.week_key];

  const [{ results: staffRows }, { results: shiftRows }] = await Promise.all([
    env.DB.prepare(
      `SELECT id, name, department, sort_order, updated_at
       FROM pg_staff
       WHERE is_active = 1
       ORDER BY sort_order ASC, id ASC`
    ).all(),
    env.DB.prepare(
      `SELECT week_key, staff_name, department, shifts_json, updated_by_name, updated_at
       FROM pg_week_shifts
       WHERE week_key IN (?, ?)`
    )
      .bind(weekKeys[0], weekKeys[1])
      .all(),
  ]);

  const staff = staffRows || [];
  const shiftMap = new Map();
  for (const r of shiftRows || []) {
    const k = `${r.week_key}|${String(r.staff_name || '').trim().toLowerCase()}`;
    let parsedDays = [];
    try {
      parsedDays = JSON.parse(r.shifts_json || '[]');
    } catch {
      parsedDays = [];
    }
    shiftMap.set(k, {
      days: parsedDays,
      updated_by_name: r.updated_by_name || '',
      updated_at: r.updated_at || 0,
    });
  }

  const buildWeekBlock = (meta) => {
    const rows = staff.map((p) => {
      const rec = shiftMap.get(`${meta.week_key}|${String(p.name || '').trim().toLowerCase()}`);
      const days = [];
      for (let d = 0; d < 7; d++) {
        const raw = rec?.days?.[d];
        if (raw && typeof raw === 'object') {
          const norm = normalizePGShiftValue(raw.ca || '');
          days.push({ ca: norm.ca, gio: raw.gio || norm.gio });
        } else {
          days.push({ ca: '', gio: '' });
        }
      }
      return {
        id: p.id,
        ten: p.name,
        nganh: p.department || '',
        days,
        updated_by_name: rec?.updated_by_name || '',
        updated_at: rec?.updated_at || 0,
      };
    });

    return {
      kind: meta.kind,
      badge: meta.badge,
      weekKey: meta.week_key,
      label: meta.week_label,
      khoangNgay: meta.khoang_ngay,
      ngayHeaders: meta.day_headers,
      rows,
    };
  };

  return {
    staff: staff.map((s) => ({ id: s.id, ten: s.name, boPhan: s.department || '' })),
    weeks: [buildWeekBlock(metas.current), buildWeekBlock(metas.next)],
  };
}

/**
 * Đồng bộ 1 chiều từ Google Apps Script (nếu biến môi trường APPS_SCRIPT_URL được cấu hình).
 * - Nạp danh sách PG mới nhất vào pg_staff
 * - Nạp lịch ca PG 2 tuần vào pg_week_shifts (nếu chưa có bản ghi mới hơn trong D1)
 * - Nạp ma trận phân công phát tờ rơi từ app iOS DMX-V2 vào flyer_assignments
 */
export async function syncFromAppsScript(env, { overwriteShifts = false } = {}) {
  const scriptUrl = (env.APPS_SCRIPT_URL || '').trim();
  if (!isValidAppsScriptUrl(scriptUrl)) {
    return { synced: false, reason: 'not_configured' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let data;
  try {
    const res = await fetch(`${scriptUrl}?action=init&t=${Date.now()}`, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}`);
    }
    data = await res.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Apps Script trả về dữ liệu không hợp lệ.');
    }
  } finally {
    clearTimeout(timer);
  }

  await ensurePGAndCheckinTables(env);
  const now = Date.now();
  let staffSynced = 0;
  let shiftsSynced = 0;

  // 1. Nạp danh sách PG động từ Sheet
  const pgList = Array.isArray(data?.nhanSu?.pg) ? data.nhanSu.pg : [];
  if (pgList.length > 0) {
    const stmts = [];
    for (let i = 0; i < pgList.length; i++) {
      const name = String(pgList[i]?.ten || '').trim();
      const dept = String(pgList[i]?.boPhan || '').trim();
      if (!name) continue;
      stmts.push(
        env.DB.prepare(
          `INSERT INTO pg_staff (name, department, sort_order, is_active, updated_at)
           VALUES (?, ?, ?, 1, ?)
           ON CONFLICT(name) DO UPDATE SET
             department = CASE WHEN excluded.department != '' THEN excluded.department ELSE pg_staff.department END,
             sort_order = excluded.sort_order,
             is_active = 1,
             updated_at = excluded.updated_at`
        ).bind(name, dept, i + 1, now)
      );
      staffSynced++;
    }
    for (let i = 0; i < stmts.length; i += 40) {
      await env.DB.batch(stmts.slice(i, i + 40));
    }
  }

  // 2. Nạp lịch PG 2 tuần từ Sheet (chỉ ghi nếu D1 chưa có hoặc overwriteShifts = true)
  const pgWeeks = Array.isArray(data?.pgHaiTuan) ? data.pgHaiTuan : [];
  for (const wk of pgWeeks) {
    const targetWeekKey = parseAppsScriptWeekKeyToMondayIso(wk);
    if (!targetWeekKey || !Array.isArray(wk.rows)) continue;

    // Lưu thêm sheetWeekKey gốc của Apps Script để khi đẩy ngược lại khớp đúng weekKey trên Google Sheet
    if (wk.weekKey && (wk.kind === 'current' || wk.kind === 'next')) {
      await env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL DEFAULT '',
          updated_at INTEGER NOT NULL
        )`
      ).run();
      await env.DB.prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
        .bind(`gs_pg_weekkey_${targetWeekKey}`, String(wk.weekKey), now)
        .run();
    }

    for (const row of wk.rows) {
      const name = String(row?.ten || '').trim();
      if (!name || !Array.isArray(row.days)) continue;
      const days7 = [];
      let hasAny = false;
      for (let d = 0; d < 7; d++) {
        const norm = normalizePGShiftValue(row.days[d]?.ca || '');
        if (norm.ca) hasAny = true;
        days7.push({ ca: norm.ca, gio: row.days[d]?.gio || norm.gio });
      }
      if (!hasAny) continue;

      if (overwriteShifts) {
        await env.DB.prepare(
          `INSERT INTO pg_week_shifts (week_key, staff_name, department, shifts_json, updated_by, updated_by_name, updated_at)
           VALUES (?, ?, ?, ?, NULL, 'Đồng bộ Sheet', ?)
           ON CONFLICT(week_key, staff_name) DO UPDATE SET
             department = excluded.department,
             shifts_json = excluded.shifts_json,
             updated_by_name = excluded.updated_by_name,
             updated_at = excluded.updated_at`
        )
          .bind(targetWeekKey, name, String(row.nganh || ''), JSON.stringify(days7), now)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO pg_week_shifts (week_key, staff_name, department, shifts_json, updated_by, updated_by_name, updated_at)
           VALUES (?, ?, ?, ?, NULL, 'Đồng bộ Sheet', ?)`
        )
          .bind(targetWeekKey, name, String(row.nganh || ''), JSON.stringify(days7), now)
          .run();
      }
      shiftsSynced++;
    }
  }

  // 3. Lưu ma trận phân công phát tờ rơi từ app iOS DMX-V2 (nếu có)
  if (data?.lichPhanCong && typeof data.lichPhanCong === 'object') {
    await env.DB.prepare(
      `INSERT INTO flyer_assignments (id, payload_json, updated_at)
       VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(data.lichPhanCong), now)
      .run();
  }

  return { synced: true, staffSynced, shiftsSynced };
}

/**
 * Đẩy ngầm đăng ký ca PG sang Google Apps Script (khi có biến APPS_SCRIPT_URL) để App iOS DMX-V2 vẫn đọc được Sheet.
 */
export async function pushPGShiftToAppsScript(env, { weekKey, staffName, shifts }) {
  const scriptUrl = (env.APPS_SCRIPT_URL || '').trim();
  if (!isValidAppsScriptUrl(scriptUrl)) return;

  // Tra weekKey tương ứng phía Apps Script (VD: '2026-12-T1') nếu đã lưu khi sync; nếu chưa có thì gửi nguyên weekKey
  let gsWeekKey = weekKey;
  try {
    const mapped = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?')
      .bind(`gs_pg_weekkey_${weekKey}`)
      .first();
    if (mapped?.value) gsWeekKey = mapped.value;
  } catch {
    // Bỏ qua nếu chưa có bảng app_settings
  }

  await fetch(scriptUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    redirect: 'follow',
    body: JSON.stringify({
      action: 'registerPGShift',
      weekKey: gsWeekKey,
      hoTen: staffName,
      shifts: shifts.map((s) => (typeof s === 'string' ? s : s.ca || '')),
    }),
  }).catch(() => {});
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Đẩy ngầm lượt Check-in + ảnh đã đóng dấu sang Google Apps Script (nếu có cấu hình APPS_SCRIPT_URL).
 */
export async function pushCheckinToAppsScript(env, checkinId, payload, imageBuffer, mimeType) {
  const scriptUrl = (env.APPS_SCRIPT_URL || '').trim();
  if (!isValidAppsScriptUrl(scriptUrl)) return;

  try {
    const b64 = `data:${mimeType || 'image/jpeg'};base64,${arrayBufferToBase64(imageBuffer)}`;
    const res = await fetch(scriptUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      body: JSON.stringify({
        hoTen: payload.ho_ten,
        nhom: payload.nhom,
        boPhan: payload.bo_phan,
        tuyen: payload.tuyen,
        diaDiem: payload.dia_diem,
        ghiChu: payload.ghi_chu,
        lat: payload.lat,
        lng: payload.lng,
        accuracy: payload.accuracy,
        googleMapsUrl: payload.link_maps,
        imageBase64: b64,
      }),
    });
    const kq = await res.json().catch(() => null);
    if (kq?.ok && kq?.linkDrive && checkinId) {
      await env.DB.prepare('UPDATE checkins SET sync_drive_url = ? WHERE id = ?')
        .bind(String(kq.linkDrive).slice(0, 500), checkinId)
        .run()
        .catch(() => {});
    }
  } catch {
    // Lỗi đồng bộ nền không làm ảnh hưởng dữ liệu chính đã lưu trong D1/R2
  }
}

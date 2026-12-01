// Bộ phân tích & lưu trữ Lịch làm việc Nhân viên (mẫu Ca 1..Ca 6 của ĐMX/MWG) trên Cloudflare D1

export const SHIFT_SLOTS = {
  1: { start: '7h30', end: '9h', hours: 1.5, sang: true, chieu: false },
  2: { start: '9h', end: '12h', hours: 3, sang: true, chieu: false },
  3: { start: '12h', end: '15h', hours: 3, sang: true, chieu: false },
  4: { start: '15h', end: '18h', hours: 3, sang: false, chieu: true },
  5: { start: '18h', end: '21h', hours: 3, sang: false, chieu: true },
  6: { start: '21h', end: '21h30', hours: 0.5, sang: false, chieu: true },
};

const DAY_SHORT = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const DAY_LONG = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function getVNNowDate() {
  return new Date(Date.now() + 7 * 3600 * 1000);
}

/** Tính ngày Thứ 2 (UTC Date ở 00:00 đại diện ngày VN) của tuần chứa dateVN */
export function getMondayDateVN(baseDateVN = getVNNowDate(), offsetWeeks = 0) {
  const y = baseDateVN.getUTCFullYear();
  const m = baseDateVN.getUTCMonth();
  const d = baseDateVN.getUTCDate();
  const utc = new Date(Date.UTC(y, m, d));
  const dow = utc.getUTCDay(); // 0=CN, 1=T2..6=T7
  const diffToMon = dow === 0 ? -6 : 1 - dow;
  utc.setUTCDate(utc.getUTCDate() + diffToMon + offsetWeeks * 7);
  return utc;
}

export function formatIsoDateUTC(d) {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function formatDDMMUTC(d) {
  return `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}`;
}

export function buildWeekMetaFromMonday(mondayUTC) {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(mondayUTC.getTime() + i * 86400000);
    const ddmm = formatDDMMUTC(dt);
    days.push({
      thu: DAY_SHORT[i],
      thuDai: DAY_LONG[i],
      ngay: ddmm,
      iso: formatIsoDateUTC(dt),
      label: `${DAY_SHORT[i]} (${ddmm})`,
    });
  }
  const sun = new Date(mondayUTC.getTime() + 6 * 86400000);
  const weekKey = formatIsoDateUTC(mondayUTC);
  const khoangNgay = `${days[0].ngay} – ${days[6].ngay}`;
  const weekLabel = `Tuần ${khoangNgay}/${sun.getUTCFullYear()}`;
  return {
    week_key: weekKey,
    week_label: weekLabel,
    khoang_ngay: khoangNgay,
    day_headers: days,
  };
}

export function parseMondayIso(isoStr) {
  const m = String(isoStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(dt.getTime())) return null;
  // Tự đưa về ngày Thứ 2 của tuần chứa ngày được chọn
  return getMondayDateVN(dt, 0);
}

function normVN(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function detectDayIndex(cell) {
  const s = normVN(cell);
  if (!s) return -1;
  if (/^(t2|thu\s*2)\b/.test(s)) return 0;
  if (/^(t3|thu\s*3)\b/.test(s)) return 1;
  if (/^(t4|thu\s*4)\b/.test(s)) return 2;
  if (/^(t5|thu\s*5)\b/.test(s)) return 3;
  if (/^(t6|thu\s*6)\b/.test(s)) return 4;
  if (/^(t7|thu\s*7)\b/.test(s)) return 5;
  if (/^(cn|chu\s*nhat)\b/.test(s)) return 6;
  return -1;
}

function extractDDMM(cell) {
  const m = String(cell || '').match(/(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  if (day < 1 || day > 31 || month < 1 || month > 12) return null;
  let year = null;
  if (m[3]) {
    year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  }
  return { day, month, year, text: `${pad2(day)}/${pad2(month)}` };
}

function resolveClosestDateUTC(day, month, explicitYear, nowVN = getVNNowDate()) {
  if (explicitYear && explicitYear >= 2020 && explicitYear <= 2099) {
    return new Date(Date.UTC(explicitYear, month - 1, day));
  }
  const curYear = nowVN.getUTCFullYear();
  const candidates = [curYear - 1, curYear, curYear + 1].map(
    (y) => new Date(Date.UTC(y, month - 1, day))
  );
  const nowMs = Date.UTC(nowVN.getUTCFullYear(), nowVN.getUTCMonth(), nowVN.getUTCDate());
  candidates.sort((a, b) => Math.abs(a.getTime() - nowMs) - Math.abs(b.getTime() - nowMs));
  return candidates[0];
}

function parseHoursValue(raw) {
  const cleaned = String(raw || '').trim().replace(',', '.');
  if (!cleaned) return 0;
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : 0;
}

export function summarizeDayShifts(rawSixValues) {
  const slots = [];
  const rawHours = [];
  let hours = 0;

  for (let s = 0; s < 6; s++) {
    const h = parseHoursValue(rawSixValues[s]);
    rawHours.push(h);
    if (h > 0) {
      slots.push(s + 1);
      hours += h;
    }
  }
  hours = Math.round(hours * 100) / 100;

  if (slots.length === 0) {
    return {
      slots: [],
      raw: rawHours,
      hours: 0,
      ca_label: 'OFF',
      gio: '',
      kind: 'off',
      has_sang: false,
      has_chieu: false,
    };
  }

  // Gom các ca liền kề: VD [1,2,3] -> Ca 1-3 (7h30-15h), [1,2,4,5,6] -> Ca 1-2, 4-6 (7h30-12h, 15h-21h30)
  const ranges = [];
  let start = slots[0];
  let end = slots[0];
  for (let i = 1; i < slots.length; i++) {
    if (slots[i] === end + 1) {
      end = slots[i];
    } else {
      ranges.push([start, end]);
      start = slots[i];
      end = slots[i];
    }
  }
  ranges.push([start, end]);

  const caLabel =
    'Ca ' + ranges.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
  const gio = ranges
    .map(([a, b]) => `${SHIFT_SLOTS[a].start}-${SHIFT_SLOTS[b].end}`)
    .join(', ');

  const hasSang = slots.some((s) => s === 1 || s === 2);
  const hasChieu = slots.some((s) => s === 4 || s === 5);

  let kind = 'sang';
  if (ranges.length >= 2) {
    kind = 'gay';
  } else if (hasSang && hasChieu) {
    kind = 'full';
  } else if (hasChieu && !hasSang) {
    kind = 'chieu';
  } else if (slots.every((s) => s >= 4)) {
    kind = 'chieu';
  } else {
    kind = 'sang';
  }

  return {
    slots,
    raw: rawHours,
    hours,
    ca_label: caLabel,
    gio,
    kind,
    has_sang: hasSang,
    has_chieu: hasChieu,
  };
}

/**
 * Phân tích văn bản TSV dán từ bảng phân ca 6 ca/ngày (có thể CÓ hoặc KHÔNG CÓ dòng ngày tháng đầu tiên).
 * options:
 *  - fallbackWeek: 'current' | 'next' | 'nodate' | 'YYYY-MM-DD'
 *  - nowVN: Date (phục vụ unit test)
 */
export function parseStaffScheduleTSV(rawText, options = {}) {
  const nowVN = options.nowVN || getVNNowDate();
  const rawLines = String(rawText || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((line) => line.trim().length > 0);

  if (rawLines.length === 0) {
    throw new Error('Nội dung dán đang trống. Hãy sao chép bảng lịch làm việc từ Excel rồi dán vào.');
  }

  const grid = rawLines.map((line) => line.split('\t'));

  // 1. Tìm dòng tiêu đề Thứ/Ngày (tùy chọn — có thể không có!)
  let dayHeaderRowIdx = -1;
  let dayHeaderCols = {};
  for (let r = 0; r < Math.min(grid.length, 4); r++) {
    const found = {};
    for (let c = 0; c < grid[r].length; c++) {
      const idx = detectDayIndex(grid[r][c]);
      if (idx >= 0 && found[idx] === undefined) {
        found[idx] = { col: c, raw: grid[r][c].trim(), date: extractDDMM(grid[r][c]) };
      }
    }
    if (Object.keys(found).length >= 4) {
      dayHeaderRowIdx = r;
      dayHeaderCols = found;
      break;
    }
  }

  // 2. Tìm dòng tiêu đề cột (Bộ phận / User / Họ tên / Tổng / Ca 1..Ca 6) (cũng có thể không có!)
  let colHeaderRowIdx = -1;
  const searchColStart = dayHeaderRowIdx >= 0 ? dayHeaderRowIdx + 1 : 0;
  for (let r = searchColStart; r < Math.min(grid.length, searchColStart + 3); r++) {
    const row = grid[r];
    let caCount = 0;
    let hasMetaWord = false;
    for (const cell of row) {
      const n = normVN(cell);
      if (/^ca\s*[1-6]$/.test(n)) caCount++;
      if (n === 'bo phan' || n === 'ho ten' || n === 'user' || n === 'tong') hasMetaWord = true;
    }
    if (caCount >= 6 || (hasMetaWord && row.length >= 10)) {
      colHeaderRowIdx = r;
      break;
    }
  }

  // Xác định chỉ số cột
  let colDept = 0;
  let colUser = 1;
  let colName = 2;
  let colTotal = 3;
  let shiftStartCol = 4;

  if (colHeaderRowIdx >= 0) {
    const headerRow = grid[colHeaderRowIdx];
    const firstCaIdx = headerRow.findIndex((c) => /^ca\s*1$/i.test(normVN(c)));
    if (firstCaIdx >= 1) shiftStartCol = firstCaIdx;

    for (let c = 0; c < shiftStartCol; c++) {
      const n = normVN(headerRow[c]);
      if (n.includes('bo phan') || n.includes('phong') || n.includes('nhom')) colDept = c;
      else if (n === 'user' || n.includes('ma nv') || n === 'msnv' || n === 'ma') colUser = c;
      else if (n.includes('ho ten') || n === 'ten' || n.includes('nhan vien')) colName = c;
      else if (n.includes('tong')) colTotal = c;
    }
  } else if (dayHeaderRowIdx >= 0 && dayHeaderCols[0]) {
    shiftStartCol = Math.max(3, dayHeaderCols[0].col);
  }

  // 3. Xác định tuần & tiêu đề 7 ngày
  let hasDates = false;
  let weekKey = '';
  let weekLabel = '';
  let dayHeaders = [];

  const parsedDatesByDay = [];
  for (let d = 0; d < 7; d++) {
    parsedDatesByDay.push(dayHeaderCols[d]?.date || null);
  }
  const firstFoundDayIdx = parsedDatesByDay.findIndex(Boolean);

  if (firstFoundDayIdx >= 0) {
    hasDates = true;
    const dInfo = parsedDatesByDay[firstFoundDayIdx];
    const resolvedDate = resolveClosestDateUTC(dInfo.day, dInfo.month, dInfo.year, nowVN);
    const mondayUTC = new Date(resolvedDate.getTime() - firstFoundDayIdx * 86400000);
    const meta = buildWeekMetaFromMonday(mondayUTC);
    weekKey = meta.week_key;
    weekLabel = meta.week_label;
    dayHeaders = meta.day_headers;
  } else {
    const fb = String(options.fallbackWeek || 'current').trim();
    if (fb === 'nodate') {
      hasDates = false;
      weekKey = 'nodate';
      weekLabel = 'Lịch làm việc tuần (không gắn ngày)';
      dayHeaders = DAY_SHORT.map((thu, i) => ({
        thu,
        thuDai: DAY_LONG[i],
        ngay: '',
        iso: '',
        label: thu,
      }));
    } else {
      let mondayUTC;
      if (fb === 'next') {
        mondayUTC = getMondayDateVN(nowVN, 1);
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(fb)) {
        mondayUTC = parseMondayIso(fb) || getMondayDateVN(nowVN, 0);
      } else {
        mondayUTC = getMondayDateVN(nowVN, 0);
      }
      const meta = buildWeekMetaFromMonday(mondayUTC);
      hasDates = false;
      weekKey = meta.week_key;
      weekLabel = meta.week_label;
      dayHeaders = meta.day_headers;
    }
  }

  // 4. Đọc các dòng nhân viên
  const dataStartRow =
    colHeaderRowIdx >= 0
      ? colHeaderRowIdx + 1
      : dayHeaderRowIdx >= 0
      ? dayHeaderRowIdx + 1
      : 0;

  let currentDept = '';
  const rows = [];

  for (let r = dataStartRow; r < grid.length; r++) {
    const cells = grid[r];
    if (!cells || cells.length < 4) continue;

    const deptCell = String(cells[colDept] || '').trim();
    const userCell = String(cells[colUser] || '').trim();
    const nameCell = String(cells[colName] || '').trim();
    const totalCell = String(cells[colTotal] || '').trim();

    if (deptCell) currentDept = deptCell;

    const normName = normVN(nameCell);
    const normDept = normVN(deptCell);
    // Bỏ qua dòng tổng kết hoặc dòng chú thích cuối bảng
    if (!nameCell) continue;
    if (normName === 'ho ten' || normName === 'tong' || normName === 'tong cong' || normDept === 'tong' || normDept === 'ca') {
      continue;
    }

    const days = [];
    let sumHours = 0;
    for (let d = 0; d < 7; d++) {
      const baseCol = shiftStartCol + d * 6;
      const six = [];
      for (let s = 0; s < 6; s++) {
        six.push(cells[baseCol + s] || '');
      }
      const summary = summarizeDayShifts(six);
      sumHours += summary.hours;
      days.push(summary);
    }

    const parsedTotal = parseHoursValue(totalCell);
    const totalHours = parsedTotal > 0 ? parsedTotal : Math.round(sumHours * 100) / 100;

    rows.push({
      bo_phan: currentDept || 'Chưa phân bộ phận',
      user_code: userCell,
      ho_ten: nameCell,
      tong_gio: totalHours,
      days,
    });
  }

  if (rows.length === 0) {
    throw new Error(
      'Không đọc được dòng nhân viên nào. Hãy đảm bảo dữ liệu dán đúng dạng bảng phân ca (Bộ phận / User / Họ tên / Tổng / Ca 1..Ca 6).'
    );
  }

  return {
    week_key: weekKey,
    week_label: weekLabel,
    has_dates: hasDates,
    day_headers: dayHeaders,
    rows,
  };
}

export async function ensureStaffSchedulesTable(env) {
  await env.DB.prepare(
    `CREATE TABLE IF NOT EXISTS staff_schedules (
      week_key TEXT PRIMARY KEY,
      week_label TEXT NOT NULL,
      has_dates INTEGER NOT NULL DEFAULT 1,
      day_headers_json TEXT NOT NULL,
      rows_json TEXT NOT NULL,
      raw_tsv TEXT NOT NULL DEFAULT '',
      updated_by INTEGER,
      updated_by_name TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL
    )`
  ).run();
}

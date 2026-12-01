import test from 'node:test';
import assert from 'node:assert/strict';

import { parseStaffScheduleTSV, summarizeDayShifts } from '../functions/_lib/staff-schedule.js';
import {
  formatPublicUser,
  parseCookies,
  resolveEffectiveRole,
  signJwt,
  verifyJwt,
} from '../functions/_lib/auth.js';
import { detectSafeImageMime, validateImageFile } from '../functions/_lib/r2.js';
import { isAllowedPushEndpoint } from '../functions/_lib/webpush.js';
import { normalizePGShiftValue } from '../functions/_lib/pg-schedule.js';
import { signCheckinImageUrl, verifyCheckinImageSignature } from '../functions/_lib/sync-bridge.js';
import * as syncOpsApi from '../functions/api/sync/ops.js';
import * as syncFlyerApi from '../functions/api/sync/flyer-plan.js';

import * as postsApi from '../functions/api/posts/index.js';
import * as couponsApi from '../functions/api/coupons/index.js';
import * as staffScheduleApi from '../functions/api/schedules/staff.js';
import * as pushSubApi from '../functions/api/push/subscribe.js';
import * as imagesApi from '../functions/api/images/[[key]].js';
import * as settingsApi from '../functions/api/settings.js';
import * as pgScheduleApi from '../functions/api/pg/schedule.js';
import * as checkinsApi from '../functions/api/checkins/index.js';

const SAMPLE_TSV_WITH_DATES = [
  '\t\t\t\tT2 (30/11)\t\t\t\t\t\tT3 (01/12)\t\t\t\t\t\tT4 (02/12)\t\t\t\t\t\tT5 (03/12)\t\t\t\t\t\tT6 (04/12)\t\t\t\t\t\tT7 (05/12)\t\t\t\t\t\tCN (06/12)\t\t\t\t\t',
  'Bộ phận\tUser\tHọ tên\tTổng\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6\tCa 1\tCa 2\tCa 3\tCa 4\tCa 5\tCa 6',
  'BP All In One - ĐMX\t100001\tNhân Viên 01\t85.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t\t\t',
  '\t100002\tNhân Viên 02\t63.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t\t\t3\t\t3\t3\t0.5',
  '\t100003\tNhân Viên 03\t63\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t\t3\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5',
  '\t100004\tNhân Viên 04\t64\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5',
  '\t100005\tNhân Viên 05\t65.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t3\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5',
  '\t100006\tNhân Viên 06\t61.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t\t\t\t1.5\t3\t3\t3\t3\t\t\t3\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5',
  '\t100007\tNhân Viên 07\t58.5\t1.5\t3\t3\t\t\t\t\t\t\t\t\t\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t\t\t3\t3\t3\t3\t0.5',
  '\t100008\tNhân Viên 08\t63.5\t\t\t\t\t\t\t1.5\t3\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t\t\t3\t3\t3\t3\t0.5',
  '\t100009\tNhân Viên 09\t66\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5',
  '\t100010\tNhân Viên 10\t65.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5',
  '\t100011\tNhân Viên 11\t65\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t\t\t3\t3\t3\t3\t0.5',
  '\t100012\tNhân Viên 12\t64\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t3\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5',
  '\t100013\tNhân Viên 13\t63.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t3\t3\t3\t3\t\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t0.5',
  '\t100014\tNhân Viên 14\t56\t\t\t\t3\t3\t0.5\t\t\t\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t0.5\t\t3\t3\t3\t3\t\t1.5\t3\t\t3\t3\t0.5',
  '\t100015\tNhân Viên 15\t69.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t1.5\t3\t3\t3\t3\t',
  '\t100016\tNhân Viên 16\t57.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t\t1.5\t3\t\t3\t3\t0.5',
  '\t100017\tNhân Viên 17\t61\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t1.5\t3\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5',
  'BP Tiếp Đón Khách Hàng - ĐMX\t100018\tNhân Viên 18\t49.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t',
  '\t100019\tNhân Viên 19\t48.5\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t3\t\t\t\t\t\t\t3\t3\t0.5',
  'BP Quản Lý Siêu Thị - ĐMX\t100020\tNhân Viên 20\t57\t\t\t\t3\t3\t0.5\t1.5\t3\t\t\t\t\t\t\t\t\t3\t0.5\t1.5\t3\t3\t\t\t\t\t3\t3\t3\t3\t\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t',
  'BP Trưởng Ca - ĐMX\t100021\tNhân Viên 21\t68\t1.5\t3\t3\t\t\t\t\t\t3\t3\t3\t0.5\t1.5\t3\t3\t3\t\t\t\t\t\t3\t3\t0.5\t1.5\t3\t\t3\t3\t0.5\t\t3\t3\t3\t3\t\t1.5\t3\t\t3\t3\t0.5',
].join('\n');

const SAMPLE_TSV_WITHOUT_DATES = SAMPLE_TSV_WITH_DATES.split('\n').slice(1).join('\n');
const SAMPLE_TSV_DATA_ONLY = SAMPLE_TSV_WITH_DATES.split('\n').slice(2).join('\n');

test('parseStaffScheduleTSV parses all 21 employees with dates header & carry-forward departments', () => {
  const nowVN = new Date(Date.UTC(2026, 11, 1, 5, 0, 0)); // 01/12/2026
  const parsed = parseStaffScheduleTSV(SAMPLE_TSV_WITH_DATES, { nowVN });

  assert.equal(parsed.has_dates, true);
  assert.equal(parsed.week_key, '2026-11-30');
  assert.equal(parsed.day_headers[0].label, 'T2 (30/11)');
  assert.equal(parsed.day_headers[6].label, 'CN (06/12)');
  assert.equal(parsed.rows.length, 21);

  // Kiểm tra nhân viên đầu tiên
  const nv01 = parsed.rows[0];
  assert.equal(nv01.bo_phan, 'BP All In One - ĐMX');
  assert.equal(nv01.user_code, '100001');
  assert.equal(nv01.ho_ten, 'Nhân Viên 01');
  assert.equal(nv01.tong_gio, 85.5);
  assert.equal(nv01.days[0].ca_label, 'Ca 2-6');
  assert.equal(nv01.days[0].gio, '9h-21h30');
  assert.equal(nv01.days[1].ca_label, 'Ca 1-2, 4-6');
  assert.equal(nv01.days[1].gio, '7h30-12h, 15h-21h30');
  assert.equal(nv01.days[1].kind, 'gay');
  assert.equal(nv01.days[6].ca_label, 'Ca 1-3');
  assert.equal(nv01.days[6].gio, '7h30-15h');

  // Kiểm tra carry-forward bộ phận & ngày OFF
  const nv07 = parsed.rows.find((r) => r.user_code === '100007');
  assert.equal(nv07.bo_phan, 'BP All In One - ĐMX');
  assert.equal(nv07.days[1].ca_label, 'OFF');
  assert.equal(nv07.days[1].kind, 'off');

  const nv19 = parsed.rows.find((r) => r.user_code === '100019');
  assert.equal(nv19.bo_phan, 'BP Tiếp Đón Khách Hàng - ĐMX');
  assert.equal(nv19.days[0].ca_label, 'Ca 4-6');
  assert.equal(nv19.days[0].gio, '15h-21h30');

  const nv20 = parsed.rows.find((r) => r.user_code === '100020');
  assert.equal(nv20.bo_phan, 'BP Quản Lý Siêu Thị - ĐMX');

  const nv21 = parsed.rows.find((r) => r.user_code === '100021');
  assert.equal(nv21.bo_phan, 'BP Trưởng Ca - ĐMX');
  assert.equal(nv21.tong_gio, 68);
});

test('parseStaffScheduleTSV works cleanly WITHOUT date row on first line (and data-only paste)', () => {
  const nowVN = new Date(Date.UTC(2026, 11, 1, 5, 0, 0));

  const parsedNoDateRow = parseStaffScheduleTSV(SAMPLE_TSV_WITHOUT_DATES, {
    fallbackWeek: 'current',
    nowVN,
  });
  assert.equal(parsedNoDateRow.has_dates, false);
  assert.equal(parsedNoDateRow.week_key, '2026-11-30');
  assert.equal(parsedNoDateRow.rows.length, 21);

  const parsedUnscheduled = parseStaffScheduleTSV(SAMPLE_TSV_WITHOUT_DATES, {
    fallbackWeek: 'nodate',
    nowVN,
  });
  assert.equal(parsedUnscheduled.week_key, 'nodate');
  assert.equal(parsedUnscheduled.day_headers[0].label, 'T2');
  assert.equal(parsedUnscheduled.rows.length, 21);

  const parsedDataOnly = parseStaffScheduleTSV(SAMPLE_TSV_DATA_ONLY, {
    fallbackWeek: 'next',
    nowVN,
  });
  assert.equal(parsedDataOnly.week_key, '2026-12-07');
  assert.equal(parsedDataOnly.rows.length, 21);
});

test('Security: SVG XSS & disguised HTML rejected by magic-byte image validator', async () => {
  const svgFile = {
    name: 'evil.svg',
    type: 'image/svg+xml',
    async arrayBuffer() {
      return new TextEncoder().encode('<svg onload="alert(1)"></svg>').buffer;
    },
  };
  await assert.rejects(() => validateImageFile(svgFile), /SVG/i);

  const disguisedHtml = {
    name: 'fake.jpg',
    type: 'image/jpeg',
    async arrayBuffer() {
      return new TextEncoder().encode('<html><script>alert(1)</script></html>').buffer;
    },
  };
  await assert.rejects(() => validateImageFile(disguisedHtml), /Định dạng ảnh/);

  // JPEG magic bytes hợp lệ
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0]);
  assert.equal(detectSafeImageMime(jpegBytes.buffer), 'image/jpeg');

  // WebP magic bytes hợp lệ
  const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
  assert.equal(detectSafeImageMime(webpBytes.buffer), 'image/webp');
});

test('Security: Push endpoint whitelist blocks SSRF URLs and allows official push providers', () => {
  assert.equal(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isAllowedPushEndpoint('https://web.push.apple.com/Q12345'), true);
  assert.equal(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'), true);
  assert.equal(isAllowedPushEndpoint('https://wns2-sg2p.notify.windows.com/w/?token=1'), true);

  assert.equal(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isAllowedPushEndpoint('https://evil.example.com/steal'), false);
  assert.equal(isAllowedPushEndpoint('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedPushEndpoint('javascript:alert(1)'), false);
});

test('Security: parseCookies handles malformed percent-encoding safely & role mapping supports legacy DB', () => {
  const req = new Request('https://dmx275.pages.dev/', {
    headers: { Cookie: 'bad=%E0%A4%A; cf_portal_session=abc123' },
  });
  const cookies = parseCookies(req);
  assert.equal(cookies.cf_portal_session, 'abc123');
  assert.equal(cookies.bad, '%E0%A4%A');

  // Legacy D1 row: role='user', account_type='guest' -> effective role='guest', can_post=0
  const guestRow = { id: 9, username: 'pg_01', display_name: 'PG 01', role: 'user', account_type: 'guest', can_post: 1, is_active: 1 };
  assert.equal(resolveEffectiveRole(guestRow), 'guest');
  const pubGuest = formatPublicUser(guestRow);
  assert.equal(pubGuest.role, 'guest');
  assert.equal(pubGuest.can_post, 0);

  assert.deepEqual(normalizePGShiftValue('gay'), { ca: 'GÃY ( SÁNG VS CHIỀU)', gio: '8h-20h' });
  assert.deepEqual(summarizeDayShifts(['1.5', '3', '3', '', '', '']).gio, '7h30-15h');
});

test('RBAC & Token Version: Guest (PG) is blocked (403) from Posts, Coupons, Staff Schedule, Push, Post Images; allowed PG Schedule & PG-only Check-in', async () => {
  const JWT_SECRET = 'super-secret-jwt-key-for-testing-123456';
  const usersById = {
    1: { id: 1, username: 'admin', display_name: 'Admin', role: 'admin', account_type: 'admin', can_post: 1, is_active: 1, token_version: 2, created_at: 1 },
    2: { id: 2, username: 'nv_view', display_name: 'NV Xem', role: 'user', account_type: 'user', can_post: 0, is_active: 1, token_version: 1, created_at: 1 },
    3: { id: 3, username: 'nv_post', display_name: 'NV Đăng', role: 'user', account_type: 'user', can_post: 1, is_active: 1, token_version: 1, created_at: 1 },
    4: { id: 4, username: 'pg_guest', display_name: 'PG Khách', role: 'user', account_type: 'guest', can_post: 0, is_active: 1, token_version: 1, created_at: 1 },
  };

  function makeMockEnv() {
    const db = {
      prepare(sql) {
        return {
          _binds: [],
          bind(...args) {
            this._binds = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM sqlite_master')) return { sql: "CREATE TABLE users (role TEXT CHECK (role IN ('admin','user')))" };
            if (sql.includes('FROM users WHERE id = ?')) return usersById[this._binds[0]] || null;
            if (sql.includes('COUNT(*) AS cnt FROM pg_staff')) return { cnt: 1 };
            if (sql.includes('FROM flyer_assignments')) return null;
            if (sql.includes('FROM staff_schedules')) return null;
            if (sql.includes('FROM checkins WHERE r2_key')) return { nhom: 'NV', user_id: 2 };
            return null;
          },
          async all() {
            if (sql.includes('PRAGMA table_info(users)')) {
              return { results: [{ name: 'id' }, { name: 'account_type' }, { name: 'token_version' }] };
            }
            if (sql.includes('FROM pg_staff')) {
              return { results: [{ id: 1, name: 'Linh PG', department: 'Samsung', sort_order: 1 }] };
            }
            if (sql.includes('FROM pg_week_shifts')) return { results: [] };
            if (sql.includes('FROM checkins')) return { results: [] };
            if (sql.includes('FROM staff_schedules')) return { results: [] };
            return { results: [] };
          },
          async run() {
            return { meta: { last_row_id: 1, changes: 1 } };
          },
        };
      },
      async batch(stmts) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    };
    const bucket = {
      async get() { return null; },
      async put() {},
      async delete() {},
    };
    return { DB: db, BUCKET: bucket, JWT_SECRET };
  }

  async function reqAs(userId, url, init = {}, tvOverride = undefined) {
    const u = usersById[userId];
    const token = await signJwt(
      { sub: u.id, role: resolveEffectiveRole(u), tv: tvOverride ?? u.token_version },
      JWT_SECRET
    );
    const headers = new Headers(init.headers || {});
    headers.set('Cookie', `cf_portal_session=${encodeURIComponent(token)}`);
    return new Request(url, { ...init, headers });
  }

  const env = makeMockEnv();

  // 1. Token version cũ bị từ chối ngay lập tức (401)
  const staleAdminReq = await reqAs(1, 'https://dmx275.pages.dev/api/posts', {}, 1);
  const staleRes = await postsApi.onRequestGet({ request: staleAdminReq, env });
  assert.equal(staleRes.status, 401);

  // 2. Tài khoản Khách (PG) bị chặn 403 ở TẤT CẢ mục nội bộ
  const guestPostsRes = await postsApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/posts'),
    env,
  });
  assert.equal(guestPostsRes.status, 403);

  const guestCouponsRes = await couponsApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/coupons'),
    env,
  });
  assert.equal(guestCouponsRes.status, 403);

  const guestStaffSchedRes = await staffScheduleApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/schedules/staff'),
    env,
  });
  assert.equal(guestStaffSchedRes.status, 403);

  const guestPushRes = await pushSubApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/push/subscribe'),
    env,
  });
  assert.equal(guestPushRes.status, 403);

  const guestPostImgRes = await imagesApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/images/posts/1/abc.jpg'),
    env,
    params: { key: ['posts', '1', 'abc.jpg'] },
  });
  assert.equal(guestPostImgRes.status, 403);

  // Khách (PG) không đọc được ảnh check-in của Nhân viên (nhom = 'NV')
  const guestNvCheckinImgRes = await imagesApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/images/checkins/2026-12/nv.jpg'),
    env,
    params: { key: ['checkins', '2026-12', 'nv.jpg'] },
  });
  assert.equal(guestNvCheckinImgRes.status, 403);

  // 3. Tài khoản Khách (PG) ĐƯỢC PHÉP vào Lịch PG, Check-in (chỉ trả PG) và Settings (chỉ marquee PG)
  const guestPgRes = await pgScheduleApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/pg/schedule'),
    env,
  });
  assert.equal(guestPgRes.status, 200);
  const pgJson = await guestPgRes.json();
  assert.equal(pgJson.can_manage_staff, false);
  assert.equal(pgJson.weeks.length, 2);

  const guestCiRes = await checkinsApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/checkins'),
    env,
  });
  assert.equal(guestCiRes.status, 200);
  const ciJson = await guestCiRes.json();
  assert.equal(ciJson.guest_only_pg, true);
  assert.deepEqual(ciJson.staff.nv, []);

  const guestSettingsRes = await settingsApi.onRequestGet({
    request: await reqAs(4, 'https://dmx275.pages.dev/api/settings'),
    env,
  });
  assert.equal(guestSettingsRes.status, 200);

  // 4. Nhân viên thường (can_post = 0) xem được lịch NV nhưng KHÔNG được dán lịch (403)
  const nvViewGetRes = await staffScheduleApi.onRequestGet({
    request: await reqAs(2, 'https://dmx275.pages.dev/api/schedules/staff'),
    env,
  });
  assert.equal(nvViewGetRes.status, 200);

  const nvViewPostRes = await staffScheduleApi.onRequestPost({
    request: await reqAs(2, 'https://dmx275.pages.dev/api/schedules/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_text: SAMPLE_TSV_WITHOUT_DATES, fallback_week: 'current' }),
    }),
    env,
  });
  assert.equal(nvViewPostRes.status, 403);

  // 5. Nhân viên thường có chức năng đăng bài (can_post = 1) DÁN được lịch NV (201)
  const nvPostRes = await staffScheduleApi.onRequestPost({
    request: await reqAs(3, 'https://dmx275.pages.dev/api/schedules/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ raw_text: SAMPLE_TSV_WITHOUT_DATES, fallback_week: 'current' }),
    }),
    env,
  });
  assert.equal(nvPostRes.status, 201);
  const savedJson = await nvPostRes.json();
  assert.equal(savedJson.schedule.staff_count, 21);

  // Verify JWT round-trip
  const tok = await signJwt({ sub: 3, role: 'user', tv: 1 }, JWT_SECRET);
  const decoded = await verifyJwt(tok, JWT_SECRET);
  assert.equal(decoded.sub, 3);
  assert.equal(decoded.tv, 1);
});

test('Cloudflare D1+R2 Sync Bridge: enforces DMX_SYNC_SECRET, returns signed R2 check-in URLs, blocks posts/ signed URLs', async () => {
  const SYNC_SECRET = 'dmx-sync-bridge-secret-unit-test-123456';
  const JWT_SECRET = 'jwt-secret-for-image-signing-test-123456';
  let savedFlyer = null;

  const mockDb = {
    prepare(sql) {
      return {
        _binds: [],
        bind(...args) {
          this._binds = args;
          return this;
        },
        async first() {
          if (sql.includes('FROM flyer_assignments')) return savedFlyer ? { payload_json: savedFlyer } : null;
          return null;
        },
        async all() {
          if (sql.includes('FROM pg_staff')) {
            return { results: [{ id: 1, name: 'PG Test 01', department: 'Samsung', sort_order: 1 }] };
          }
          if (sql.includes('FROM checkins')) {
            return {
              results: [
                {
                  id: 10,
                  nhom: 'PG',
                  ho_ten: 'PG Test 01',
                  bo_phan: 'Samsung',
                  tuyen: 'Tuyến 1',
                  dia_diem: 'Chợ trung tâm',
                  ghi_chu: '',
                  lat: 10.77,
                  lng: 106.7,
                  accuracy: 10,
                  link_maps: 'https://www.google.com/maps?q=10.77,106.7',
                  r2_key: 'checkins/2026-12/sample.jpg',
                  created_at: 1796100000000,
                },
              ],
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO flyer_assignments')) {
            savedFlyer = this._binds[0];
          }
          return { meta: { last_row_id: 1, changes: 1 } };
        },
      };
    },
    async batch(stmts) {
      return Promise.all(stmts.map((s) => s.run()));
    },
  };

  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  const mockBucket = {
    async get(key) {
      if (key === 'checkins/2026-12/sample.jpg') {
        return {
          body: jpegBytes,
          httpEtag: '"etag-ci-1"',
          writeHttpMetadata(h) {
            h.set('Content-Type', 'image/jpeg');
          },
        };
      }
      return null;
    },
  };

  const env = { DB: mockDb, BUCKET: mockBucket, JWT_SECRET, DMX_SYNC_SECRET: SYNC_SECRET };

  // 1. Rejects missing or wrong DMX_SYNC_SECRET (401)
  const unauthRes = await syncOpsApi.onRequestGet({
    request: new Request('https://dmx275.pages.dev/api/sync/ops'),
    env,
  });
  assert.equal(unauthRes.status, 401);

  // 2. Authorized POST /api/sync/flyer-plan saves into D1
  const postRes = await syncFlyerApi.onRequestPost({
    request: new Request('https://dmx275.pages.dev/api/sync/flyer-plan', {
      method: 'POST',
      headers: { Authorization: `Bearer ${SYNC_SECRET}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tuan: '30/11 - 06/12', cacTuyen: [], cacPhanCong: [{ tuyenId: '1' }] }),
    }),
    env,
  });
  assert.equal(postRes.status, 200);
  assert.ok(savedFlyer);

  // 3. Authorized GET /api/sync/ops returns PG, NV, flyerPlan & signed Cloudflare R2 image URL
  const getRes = await syncOpsApi.onRequestGet({
    request: new Request('https://dmx275.pages.dev/api/sync/ops', {
      headers: { Authorization: `Bearer ${SYNC_SECRET}` },
    }),
    env,
  });
  assert.equal(getRes.status, 200);
  const data = await getRes.json();
  assert.equal(data.storage, 'cloudflare-d1-r2');
  assert.equal(data.pg.staff.length, 1);
  assert.equal(data.checkins.length, 1);
  assert.ok(data.checkins[0].linkAnh.startsWith('https://dmx275.pages.dev/api/images/checkins/2026-12/sample.jpg?exp='));

  // 4. Signed URL serves check-in image straight from R2 without cookie
  const imgRes = await imagesApi.onRequestGet({
    request: new Request(data.checkins[0].linkAnh),
    env,
    params: { key: ['checkins', '2026-12', 'sample.jpg'] },
  });
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('X-Content-Type-Options'), 'nosniff');

  // 5. Signed URL helper refuses posts/ keys and tampered signatures fail verification
  assert.equal(await signCheckinImageUrl('https://dmx275.pages.dev', 'posts/1/secret.jpg', env), '');
  assert.equal(await verifyCheckinImageSignature('posts/1/secret.jpg', '9999999999', 'a'.repeat(64), env), false);
});

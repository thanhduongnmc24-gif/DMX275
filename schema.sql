-- Schema khởi tạo đầy đủ cho Cloudflare D1 (DMX275)
-- Hỗ trợ 4 loại tài khoản: admin (Admin toàn quyền), manager (Quản trị viên), user (Nhân viên), guest (Khách / PG)
-- Các bảng mở rộng cũng được tự động tạo qua CREATE TABLE IF NOT EXISTS khi API chạy lần đầu.

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'manager', 'user', 'guest')),
  account_type TEXT NOT NULL DEFAULT '',
  can_post INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  key TEXT PRIMARY KEY,
  fail_count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Chung',
  author_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS post_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  filename TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT 'image/webp',
  size_bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS staff_schedules (
  week_key TEXT PRIMARY KEY,
  week_label TEXT NOT NULL,
  has_dates INTEGER NOT NULL DEFAULT 1,
  day_headers_json TEXT NOT NULL,
  rows_json TEXT NOT NULL,
  raw_tsv TEXT NOT NULL DEFAULT '',
  updated_by INTEGER,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pg_staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  department TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pg_week_shifts (
  week_key TEXT NOT NULL,
  staff_name TEXT NOT NULL COLLATE NOCASE,
  department TEXT NOT NULL DEFAULT '',
  shifts_json TEXT NOT NULL,
  updated_by INTEGER,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (week_key, staff_name)
);

CREATE TABLE IF NOT EXISTS checkins (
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
);

CREATE TABLE IF NOT EXISTS flyer_assignments (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS map_workspace_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  payload_json TEXT NOT NULL DEFAULT '{}',
  updated_by INTEGER,
  updated_by_name TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_posts_created_at ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_category ON posts(category);
CREATE INDEX IF NOT EXISTS idx_post_images_post_id ON post_images(post_id);
CREATE INDEX IF NOT EXISTS idx_post_images_created_at ON post_images(created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_staff_schedules_updated ON staff_schedules(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_pg_week_shifts_week ON pg_week_shifts(week_key);
CREATE INDEX IF NOT EXISTS idx_checkins_created_at ON checkins(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_checkins_nhom ON checkins(nhom, created_at DESC);

CREATE TABLE IF NOT EXISTS order_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_code TEXT NOT NULL,
  order_type TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  created_by INTEGER NOT NULL,
  created_by_username TEXT NOT NULL DEFAULT '',
  created_by_name TEXT NOT NULL DEFAULT '',
  assignee_id INTEGER NOT NULL,
  assignee_username TEXT NOT NULL DEFAULT '',
  assignee_name TEXT NOT NULL DEFAULT '',
  handler_note TEXT NOT NULL DEFAULT '',
  handled_by INTEGER,
  handled_by_name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  handled_at INTEGER,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (assignee_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_requests_created_at ON order_requests(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_assignee ON order_requests(assignee_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_requests_creator ON order_requests(created_by, created_at DESC);

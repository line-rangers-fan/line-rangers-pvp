-- Shared schema compatible with both Node node:sqlite and Cloudflare D1

CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL,
  character_id TEXT NOT NULL,
  name_ja TEXT NOT NULL,
  name_en TEXT,
  name_zh TEXT,
  name_th TEXT,
  image TEXT NOT NULL,
  grade INTEGER DEFAULT 9,
  element TEXT,
  unit_category TEXT,
  pvp_rank INTEGER,
  adoption_rate REAL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'notice-lerico-auto',
  created_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_boards_month ON boards (month, sort_order, id);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  display_name_set INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'user',
  badges_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  parent_id TEXT,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'user',
  body TEXT NOT NULL DEFAULT '',
  video_youtube TEXT,
  media_type TEXT,
  media_name TEXT,
  media_size INTEGER,
  media_group TEXT,
  media_key TEXT,
  media_remote_url TEXT,
  request_id TEXT,
  created_at INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  likes_count INTEGER NOT NULL DEFAULT 0,
  helpful_count INTEGER NOT NULL DEFAULT 0,
  replies_count INTEGER NOT NULL DEFAULT 0,
  reports_count INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_posts_board ON posts (board_id, parent_id, deleted, hidden, pinned DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_parent ON posts (parent_id, deleted, hidden, created_at ASC, id ASC);
CREATE INDEX IF NOT EXISTS idx_posts_media_group ON posts (board_id, media_group) WHERE media_group IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_moderation ON posts (deleted, hidden, reports_count DESC, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_request_id ON posts (board_id, user_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_admin ON users (display_name_set, updated_at DESC);

CREATE TABLE IF NOT EXISTS post_reactions (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE TABLE IF NOT EXISTS poll_votes (
  board_id TEXT NOT NULL,
  poll_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  choice INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (board_id, poll_key, user_id)
);

CREATE TABLE IF NOT EXISTS poll_seed_counts (
  board_id TEXT NOT NULL,
  poll_key TEXT NOT NULL,
  choice INTEGER NOT NULL,
  base_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (board_id, poll_key, choice)
);

CREATE TABLE IF NOT EXISTS board_seen (
  user_id TEXT NOT NULL,
  month TEXT NOT NULL,
  seen_until INTEGER NOT NULL,
  PRIMARY KEY (user_id, month)
);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_role TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  group_id TEXT,
  request_id TEXT,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  part_size INTEGER NOT NULL,
  parts_total INTEGER NOT NULL,
  uploaded_parts_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_user_req ON upload_sessions (user_id, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS flags (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS metadata_cache (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

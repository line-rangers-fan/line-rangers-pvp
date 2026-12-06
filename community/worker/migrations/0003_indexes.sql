-- Add composite indexes for media groups, moderation queue, admin user listing, and upload session lookup
CREATE INDEX IF NOT EXISTS idx_posts_media_group ON posts (board_id, media_group) WHERE media_group IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_posts_moderation ON posts (deleted, hidden, reports_count DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_admin ON users (display_name_set, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_user_req ON upload_sessions (user_id, request_id) WHERE request_id IS NOT NULL;

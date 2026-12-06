/**
 * Unified async SQL store shared between Node SQLite (DatabaseSync) and Cloudflare D1.
 */

const MONTH_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;
const PAGE_SIZE = 20;

export function createSqlStore(driver) {
  return {
    async upsertBoard(b) {
      await driver.run(
        `INSERT INTO boards (
          id, month, character_id, name_ja, name_en, name_zh, name_th,
          image, grade, element, unit_category, pvp_rank, adoption_rate,
          sort_order, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name_ja = excluded.name_ja,
          name_en = excluded.name_en,
          name_zh = excluded.name_zh,
          name_th = excluded.name_th,
          image = excluded.image,
          grade = excluded.grade,
          element = excluded.element,
          unit_category = excluded.unit_category,
          pvp_rank = excluded.pvp_rank,
          adoption_rate = excluded.adoption_rate,
          sort_order = excluded.sort_order,
          source = excluded.source`,
        [
          b.id,
          b.month,
          b.character_id,
          b.name_ja,
          b.name_en,
          b.name_zh,
          b.name_th,
          b.image,
          b.grade,
          b.element,
          b.unit_category,
          b.pvp_rank,
          b.adoption_rate,
          b.sort_order ?? 0,
          b.source || "notice-lerico-auto",
          b.created_at || 0,
        ],
      );
    },

    async upsertPollSeed(boardId, pollKey, choice, baseCount) {
      await driver.run(
        `INSERT INTO poll_seed_counts (board_id, poll_key, choice, base_count)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(board_id, poll_key, choice) DO NOTHING`,
        [boardId, pollKey, choice, baseCount],
      );
    },

    async insertSeedPost(p) {
      const seedUserId = `seed:${p.id}`;
      const now = p.createdAt || Date.now();
      await driver.run(
        `INSERT OR IGNORE INTO users (id, name, display_name_set, role, badges_json, created_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?, ?)`,
        [seedUserId, p.authorName, p.authorRole || "user", JSON.stringify(p.badges || []), now, now],
      );
      await driver.run(
        `INSERT OR IGNORE INTO posts (
          id, board_id, parent_id, user_id, author_name, author_role, body,
          video_youtube, media_type, media_name, media_size, media_group, media_key, media_remote_url,
          request_id, created_at, pinned, hidden, deleted, likes_count, helpful_count, replies_count, reports_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, 0, ?, ?, ?, 0)`,
        [
          p.id,
          p.boardId,
          p.parentId || null,
          seedUserId,
          p.authorName,
          p.authorRole || "user",
          p.body || "",
          p.videoYoutube || null,
          p.mediaType || null,
          p.mediaName || null,
          p.mediaSize ?? null,
          p.mediaGroup || null,
          p.mediaKey || null,
          p.mediaRemoteUrl || null,
          now,
          p.pinned ? 1 : 0,
          p.likesCount || 0,
          p.helpfulCount || 0,
          p.repliesCount || 0,
        ],
      );
    },

    async getUserById(userId) {
      return await driver.one("SELECT * FROM users WHERE id = ?", [userId]);
    },

    async ensureUser(userId, overrideName = null, overrideRole = null) {
      const now = Date.now();
      const guestName = overrideName || `ゲスト-${userId.slice(0, 4)}`;
      const role = overrideRole || "user";
      const displaySet = overrideName ? 1 : 0;
      await driver.run(
        `INSERT OR IGNORE INTO users (id, name, display_name_set, role, badges_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, '[]', ?, ?)`,
        [userId, guestName, displaySet, role, now, now],
      );
      let row = await driver.one("SELECT * FROM users WHERE id = ?", [userId]);
      if (row && overrideRole === "owner" && (row.role !== "owner" || (overrideName && row.name !== overrideName))) {
        await driver.run(
          "UPDATE users SET role = 'owner', name = COALESCE(?, name), display_name_set = 1, updated_at = ? WHERE id = ?",
          [overrideName, now, userId],
        );
        row = await driver.one("SELECT * FROM users WHERE id = ?", [userId]);
      }
      return row;
    },

    async updateUserProfile(userId, name) {
      const now = Date.now();
      await driver.run("UPDATE users SET name = ?, display_name_set = 1, updated_at = ? WHERE id = ?", [name, now, userId]);
      const updated = await driver.one("SELECT * FROM users WHERE id = ?", [userId]);
      return {
        id: updated.id,
        name: updated.name,
        display_name_set: Boolean(updated.display_name_set),
        role: updated.role,
        badges: JSON.parse(updated.badges_json || "[]"),
      };
    },

    async updateUserRole(userId, role, fixedName = null) {
      const now = Date.now();
      if (fixedName) {
        await driver.run(
          "UPDATE users SET role = ?, name = ?, display_name_set = 1, updated_at = ? WHERE id = ?",
          [role, fixedName, now, userId],
        );
      } else {
        await driver.run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [role, now, userId]);
      }
    },

    async setUserRole(userId, role) {
      await driver.run("UPDATE users SET role = ?, updated_at = ? WHERE id = ?", [role, Date.now(), userId]);
    },

    async setUserBadge(userId, badge, enabled) {
      const user = await driver.one("SELECT badges_json FROM users WHERE id = ?", [userId]);
      if (!user) return;
      let list = [];
      try {
        list = JSON.parse(user.badges_json || "[]");
      } catch {
        list = [];
      }
      const next = enabled ? [...new Set([...list, badge])] : list.filter((b) => b !== badge);
      await driver.run("UPDATE users SET badges_json = ?, updated_at = ? WHERE id = ?", [
        JSON.stringify(next),
        Date.now(),
        userId,
      ]);
    },

    async listBoardsByMonth(month) {
      return await driver.all("SELECT * FROM boards WHERE month = ? ORDER BY sort_order ASC, id ASC", [month]);
    },

    async getBoardById(boardId) {
      return await driver.one("SELECT * FROM boards WHERE id = ?", [boardId]);
    },

    async listAvailableMonths(currentMonth) {
      const rows = await driver.all("SELECT DISTINCT month FROM boards ORDER BY month DESC");
      const set = new Set([currentMonth]);
      for (const r of rows) {
        if (MONTH_RE.test(r.month)) set.add(r.month);
      }
      return [...set].sort((a, b) => b.localeCompare(a));
    },

    async getSeen(userId, month) {
      const row = await driver.one("SELECT seen_until FROM board_seen WHERE user_id = ? AND month = ?", [userId, month]);
      return row ? Number(row.seen_until || 0) : 0;
    },

    async markSeen(userId, month, until) {
      await driver.run(
        `INSERT INTO board_seen (user_id, month, seen_until) VALUES (?, ?, ?)
         ON CONFLICT(user_id, month) DO UPDATE SET seen_until = MAX(board_seen.seen_until, excluded.seen_until)`,
        [userId, month, until],
      );
    },

    async getMonthSummary(month, seenUntil, viewerId, preloadedBoardIds = null) {
      const ids = Array.isArray(preloadedBoardIds)
        ? preloadedBoardIds
        : (await driver.all("SELECT id FROM boards WHERE month = ?", [month])).map((b) => b.id);
      if (!ids.length) return { videos: 0, comments: 0, unread: 0, featured: null };
      const placeholders = ids.map(() => "?").join(",");
      const [counts, featured] = await Promise.all([
        driver.one(
          `SELECT
            COUNT(CASE WHEN parent_id IS NULL AND (video_youtube IS NOT NULL OR media_type LIKE 'video/%') THEN 1 END) AS videos,
            COUNT(*) AS comments,
            COUNT(CASE WHEN created_at > ? AND user_id != ? THEN 1 END) AS unread
           FROM posts
           WHERE board_id IN (${placeholders}) AND deleted = 0 AND hidden = 0`,
          [seenUntil, viewerId || "", ...ids],
        ),
        driver.one(
          `SELECT p.id, p.board_id, p.author_name, p.body, p.likes_count, p.helpful_count, p.created_at
           FROM posts p
           WHERE p.board_id IN (${placeholders}) AND p.parent_id IS NULL AND p.deleted = 0 AND p.hidden = 0 AND LENGTH(TRIM(p.body)) > 0
           ORDER BY (p.likes_count * 2 + p.helpful_count * 3) DESC, p.created_at DESC
           LIMIT 1`,
          ids,
        ),
      ]);
      return {
        videos: Number(counts?.videos || 0),
        comments: Number(counts?.comments || 0),
        unread: Number(counts?.unread || 0),
        featured: featured
          ? {
              id: featured.id,
              board: featured.board_id,
              name: featured.author_name,
              body: featured.body,
              likes: Number(featured.likes_count || 0),
              helpful: Number(featured.helpful_count || 0),
              created: Number(featured.created_at || 0),
            }
          : null,
      };
    },

    async getBoardStats(boardId, _month, seenUntil, dayStartMs, viewerId = "") {
      const [counts, latest] = await Promise.all([
        driver.one(
          `SELECT
            COUNT(CASE WHEN parent_id IS NULL AND (video_youtube IS NOT NULL OR media_type LIKE 'video/%') THEN 1 END) AS videos,
            COUNT(*) AS comments,
            COUNT(CASE WHEN created_at >= ? THEN 1 END) AS todayComments,
            COUNT(CASE WHEN created_at > ? AND user_id != ? THEN 1 END) AS unread
           FROM posts
           WHERE board_id = ? AND deleted = 0 AND hidden = 0`,
          [dayStartMs, seenUntil, viewerId || "", boardId],
        ),
        driver.one(
          `SELECT id, created_at FROM posts
           WHERE board_id = ? AND parent_id IS NULL AND deleted = 0 AND hidden = 0
           ORDER BY created_at DESC, id DESC LIMIT 1`,
          [boardId],
        ),
      ]);
      return {
        videos: Number(counts?.videos || 0),
        comments: Number(counts?.comments || 0),
        todayComments: Number(counts?.todayComments || 0),
        unread: Number(counts?.unread || 0),
        latestCreated: Number(latest?.created_at || 0),
        latestId: latest?.id || null,
      };
    },

    async getPollSummary(boardId) {
      const [seeds, votes] = await Promise.all([
        driver.all("SELECT poll_key, choice, base_count FROM poll_seed_counts WHERE board_id = ?", [boardId]),
        driver.all("SELECT poll_key, choice, COUNT(*) AS cnt FROM poll_votes WHERE board_id = ? GROUP BY poll_key, choice", [
          boardId,
        ]),
      ]);
      const map = new Map();
      for (const s of seeds) {
        map.set(`${s.poll_key}:${s.choice}`, { poll: s.poll_key, choice: s.choice, count: Number(s.base_count || 0) });
      }
      for (const v of votes) {
        const key = `${v.poll_key}:${v.choice}`;
        const cur = map.get(key) || { poll: v.poll_key, choice: v.choice, count: 0 };
        cur.count += Number(v.cnt || 0);
        map.set(key, cur);
      }
      return [...map.values()];
    },

    async getUserPollVotes(boardId, userId) {
      const rows = await driver.all("SELECT poll_key AS poll, choice FROM poll_votes WHERE board_id = ? AND user_id = ?", [
        boardId,
        userId,
      ]);
      return rows;
    },

    async setPollVote(boardId, pollKey, userId, choice) {
      await driver.run(
        `INSERT INTO poll_votes (board_id, poll_key, user_id, choice, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(board_id, poll_key, user_id) DO UPDATE SET
           choice = excluded.choice,
           updated_at = excluded.updated_at`,
        [boardId, pollKey, userId, choice, Date.now()],
      );
    },

    async listPosts(boardId, { sort = "newest", offset = 0, cursor = "", viewerId }) {
      const params = [viewerId, viewerId, boardId];
      let whereCursor = "";
      if (sort === "newest" && cursor) {
        const pinnedMatch = /^([01])\.(\d+)\.([a-zA-Z0-9-]+)$/.exec(cursor);
        const legacyMatch = !pinnedMatch ? /^(\d+)\.([a-zA-Z0-9-]+)$/.exec(cursor) : null;
        if (pinnedMatch) {
          const pinFlag = Number(pinnedMatch[1]);
          const ts = Number(pinnedMatch[2]);
          const cid = pinnedMatch[3];
          whereCursor =
            " AND (p.pinned < ? OR (p.pinned = ? AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?))))";
          params.push(pinFlag, pinFlag, ts, ts, cid);
        } else if (legacyMatch) {
          const ts = Number(legacyMatch[1]);
          const cid = legacyMatch[2];
          whereCursor = " AND (p.pinned = 0 AND (p.created_at < ? OR (p.created_at = ? AND p.id < ?)))";
          params.push(ts, ts, cid);
        }
      }
      const orderBy =
        sort === "likes"
          ? "p.pinned DESC, p.likes_count DESC, p.created_at DESC, p.id DESC"
          : sort === "helpful"
            ? "p.pinned DESC, p.helpful_count DESC, p.created_at DESC, p.id DESC"
            : "p.pinned DESC, p.created_at DESC, p.id DESC";
      const offsetSql = whereCursor ? "" : ` OFFSET ${Math.max(0, offset)}`;
      const rows = await driver.all(
        `SELECT p.*, u.badges_json,
           EXISTS(SELECT 1 FROM post_reactions r1 WHERE r1.post_id = p.id AND r1.user_id = ? AND r1.kind = 'like') AS viewer_liked,
           EXISTS(SELECT 1 FROM post_reactions r2 WHERE r2.post_id = p.id AND r2.user_id = ? AND r2.kind = 'helpful') AS viewer_helped
         FROM posts p
         LEFT JOIN users u ON u.id = p.user_id
         WHERE p.board_id = ? AND p.parent_id IS NULL AND p.deleted = 0 AND p.hidden = 0${whereCursor}
         ORDER BY ${orderBy}
         LIMIT ?${offsetSql}`,
        [...params, PAGE_SIZE + 1],
      );
      const hasMore = rows.length > PAGE_SIZE;
      const items = rows.slice(0, PAGE_SIZE);
      const last = items[items.length - 1];
      const nextCursor =
        hasMore && last && sort === "newest" ? `${last.pinned ? 1 : 0}.${last.created_at}.${last.id}` : null;
      return { posts: items, nextCursor };
    },

    async listReplies(parentId, replyAfter, viewerId) {
      const params = [viewerId, viewerId, parentId];
      let afterSql = "";
      if (replyAfter && /^\d+\.[a-zA-Z0-9-]+$/.test(replyAfter)) {
        const [tsStr, cid] = replyAfter.split(".", 2);
        const ts = Number(tsStr);
        afterSql = " AND (p.created_at > ? OR (p.created_at = ? AND p.id > ?))";
        params.push(ts, ts, cid);
      }
      const rows = await driver.all(
        `SELECT p.*, u.badges_json,
           EXISTS(SELECT 1 FROM post_reactions r1 WHERE r1.post_id = p.id AND r1.user_id = ? AND r1.kind = 'like') AS viewer_liked,
           EXISTS(SELECT 1 FROM post_reactions r2 WHERE r2.post_id = p.id AND r2.user_id = ? AND r2.kind = 'helpful') AS viewer_helped
         FROM posts p
         LEFT JOIN users u ON u.id = p.user_id
         WHERE p.parent_id = ? AND p.deleted = 0 AND p.hidden = 0${afterSql}
         ORDER BY p.created_at ASC, p.id ASC
         LIMIT 51`,
        params,
      );
      const hasMore = rows.length > 50;
      const items = rows.slice(0, 50);
      const last = items[items.length - 1];
      return {
        posts: items,
        nextAfter: hasMore && last ? `${last.created_at}.${last.id}` : null,
      };
    },

    async getFocusedMediaThread(boardId, videoId, groupId, viewerId) {
      let mediaItems = [];
      let video = null;
      if (groupId) {
        mediaItems = await driver.all(
          `SELECT p.*, u.badges_json,
             EXISTS(SELECT 1 FROM post_reactions r1 WHERE r1.post_id = p.id AND r1.user_id = ? AND r1.kind = 'like') AS viewer_liked,
             EXISTS(SELECT 1 FROM post_reactions r2 WHERE r2.post_id = p.id AND r2.user_id = ? AND r2.kind = 'helpful') AS viewer_helped
           FROM posts p LEFT JOIN users u ON u.id = p.user_id
           WHERE p.board_id = ? AND p.media_group = ? AND p.deleted = 0 AND p.hidden = 0
           ORDER BY p.created_at ASC, p.id ASC`,
          [viewerId, viewerId, boardId, groupId],
        );
        video = mediaItems.find((m) => m.video_youtube || (m.media_type && m.media_type.startsWith("video/"))) || mediaItems[0] || null;
      } else if (videoId) {
        video = await driver.one(
          `SELECT p.*, u.badges_json,
             EXISTS(SELECT 1 FROM post_reactions r1 WHERE r1.post_id = p.id AND r1.user_id = ? AND r1.kind = 'like') AS viewer_liked,
             EXISTS(SELECT 1 FROM post_reactions r2 WHERE r2.post_id = p.id AND r2.user_id = ? AND r2.kind = 'helpful') AS viewer_helped
           FROM posts p LEFT JOIN users u ON u.id = p.user_id
           WHERE p.id = ? AND p.board_id = ? AND p.deleted = 0 AND p.hidden = 0`,
          [viewerId, viewerId, videoId, boardId],
        );
      }
      const comments = video ? (await this.listReplies(video.id, "", viewerId)).posts : [];
      return { video, mediaItems, comments };
    },

    async countNewerPosts(boardId, after, newerThan) {
      if (after && /^\d+\.[a-zA-Z0-9-]+$/.test(after)) {
        const [tsStr, cid] = after.split(".", 2);
        const ts = Number(tsStr);
        const row = await driver.one(
          `SELECT COUNT(*) AS cnt FROM posts
           WHERE board_id = ? AND parent_id IS NULL AND deleted = 0 AND hidden = 0
           AND (created_at > ? OR (created_at = ? AND id > ?))`,
          [boardId, ts, ts, cid],
        );
        return Number(row?.cnt || 0);
      }
      const row = await driver.one(
        `SELECT COUNT(*) AS cnt FROM posts
         WHERE board_id = ? AND parent_id IS NULL AND deleted = 0 AND hidden = 0 AND created_at > ?`,
        [boardId, newerThan || 0],
      );
      return Number(row?.cnt || 0);
    },

    async listNewerPosts(boardId, after, newerThan, viewerId) {
      const params = [viewerId, viewerId, boardId];
      let cond = "";
      if (after && /^\d+\.[a-zA-Z0-9-]+$/.test(after)) {
        const [tsStr, cid] = after.split(".", 2);
        const ts = Number(tsStr);
        cond = " AND (p.created_at > ? OR (p.created_at = ? AND p.id > ?))";
        params.push(ts, ts, cid);
      } else {
        cond = " AND p.created_at > ?";
        params.push(newerThan || 0);
      }
      const rows = await driver.all(
        `SELECT p.*, u.badges_json,
           EXISTS(SELECT 1 FROM post_reactions r1 WHERE r1.post_id = p.id AND r1.user_id = ? AND r1.kind = 'like') AS viewer_liked,
           EXISTS(SELECT 1 FROM post_reactions r2 WHERE r2.post_id = p.id AND r2.user_id = ? AND r2.kind = 'helpful') AS viewer_helped
         FROM posts p LEFT JOIN users u ON u.id = p.user_id
         WHERE p.board_id = ? AND p.parent_id IS NULL AND p.deleted = 0 AND p.hidden = 0${cond}
         ORDER BY p.created_at ASC, p.id ASC
         LIMIT 51`,
        params,
      );
      const more = rows.length > 50;
      const items = rows.slice(0, 50);
      const last = items[items.length - 1];
      return {
        posts: items,
        latestCreated: last ? Number(last.created_at) : 0,
        latestId: last ? last.id : null,
        more,
        nextAfter: more && last ? `${last.created_at}.${last.id}` : null,
      };
    },

    async getPostById(postId) {
      return await driver.one("SELECT * FROM posts WHERE id = ?", [postId]);
    },

    async findPostByRequestId(boardId, userId, requestId) {
      if (!requestId) return null;
      const existing = await driver.one(
        "SELECT id FROM posts WHERE board_id = ? AND user_id = ? AND request_id = ?",
        [boardId, userId, requestId],
      );
      return existing ? existing.id : null;
    },

    async createPost(p) {
      if (p.requestId) {
        const existingId = await this.findPostByRequestId(p.boardId, p.userId, p.requestId);
        if (existingId) return existingId;
      }
      const now = Date.now();
      const res = await driver.run(
        `INSERT OR IGNORE INTO posts (
          id, board_id, parent_id, user_id, author_name, author_role, body,
          video_youtube, media_type, media_name, media_size, media_group, media_key, media_remote_url,
          request_id, created_at, pinned, hidden, deleted, likes_count, helpful_count, replies_count, reports_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 0, 0, 0, 0, 0, 0, 0)`,
        [
          p.id,
          p.boardId,
          p.parentId || null,
          p.userId,
          p.authorName,
          p.authorRole || "user",
          p.body || "",
          p.videoYoutube || null,
          p.mediaType || null,
          p.mediaName || null,
          p.mediaSize ?? null,
          p.mediaGroup || null,
          p.mediaKey || null,
          p.requestId || null,
          now,
        ],
      );
      const inserted = Number(res?.changes ?? res?.meta?.changes ?? 1);
      if (inserted === 0 && p.requestId) {
        const existingId = await this.findPostByRequestId(p.boardId, p.userId, p.requestId);
        if (existingId) return existingId;
      }
      if (p.parentId && inserted > 0) {
        await driver.run("UPDATE posts SET replies_count = replies_count + 1 WHERE id = ?", [p.parentId]);
      }
      return p.id;
    },

    async setReaction(postId, userId, kind, selected) {
      const col =
        kind === "like" ? "likes_count" : kind === "helpful" ? "helpful_count" : kind === "report" ? "reports_count" : null;
      if (!col) throw Object.assign(new Error("invalid_text"), { status: 400 });
      if (selected) {
        const res = await driver.run(
          "INSERT OR IGNORE INTO post_reactions (post_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)",
          [postId, userId, kind, Date.now()],
        );
        const changed = Number(res?.changes ?? res?.meta?.changes ?? 0);
        if (changed > 0) {
          await driver.run(`UPDATE posts SET ${col} = ${col} + 1 WHERE id = ?`, [postId]);
        }
      } else if (kind !== "report") {
        const res = await driver.run("DELETE FROM post_reactions WHERE post_id = ? AND user_id = ? AND kind = ?", [
          postId,
          userId,
          kind,
        ]);
        const changed = Number(res?.changes ?? res?.meta?.changes ?? 0);
        if (changed > 0) {
          await driver.run(`UPDATE posts SET ${col} = MAX(0, ${col} - 1) WHERE id = ?`, [postId]);
        }
      }
    },

    async moderatePost(postId, op) {
      const post = await driver.one("SELECT board_id, parent_id, deleted FROM posts WHERE id = ?", [postId]);
      if (!post) return null;
      if (op === "pin") await driver.run("UPDATE posts SET pinned = 1 WHERE id = ?", [postId]);
      else if (op === "unpin") await driver.run("UPDATE posts SET pinned = 0 WHERE id = ?", [postId]);
      else if (op === "hide") await driver.run("UPDATE posts SET hidden = 1 WHERE id = ?", [postId]);
      else if (op === "restore") await driver.run("UPDATE posts SET hidden = 0 WHERE id = ?", [postId]);
      else if (op === "delete") {
        const res = await driver.run("UPDATE posts SET deleted = 1 WHERE id = ? AND deleted = 0", [postId]);
        const changed = Number(res?.changes ?? res?.meta?.changes ?? 0);
        if (post.parent_id && changed > 0) {
          await driver.run("UPDATE posts SET replies_count = MAX(0, replies_count - 1) WHERE id = ?", [post.parent_id]);
        }
      }
      return await this.getBoardStats(post.board_id, "", 0, 0);
    },

    async getFlags(defaults) {
      const rows = await driver.all("SELECT key, value_json FROM flags");
      const out = { ...defaults };
      for (const r of rows) {
        if (r.key in out) {
          try {
            out[r.key] = JSON.parse(r.value_json);
          } catch {
            // ignore malformed
          }
        }
      }
      return out;
    },

    async setFlag(key, enabled) {
      await driver.run(
        `INSERT INTO flags (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
        [key, JSON.stringify(Boolean(enabled))],
      );
    },

    async getAdminData() {
      const reports = await driver.all(
        `SELECT id, author_name AS name, body, reports_count AS reports
         FROM posts WHERE deleted = 0 AND hidden = 0 AND reports_count > 0
         ORDER BY reports_count DESC, created_at DESC LIMIT 50`,
      );
      const hidden = await driver.all(
        `SELECT id, author_name AS name, body
         FROM posts WHERE deleted = 0 AND hidden = 1
         ORDER BY created_at DESC LIMIT 50`,
      );
      const userRows = await driver.all(
        `SELECT id, name, role, badges_json FROM users
         WHERE display_name_set = 1 AND id NOT LIKE 'seed:%'
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'moderator' THEN 1 ELSE 2 END, updated_at DESC
         LIMIT 100`,
      );
      return {
        reports,
        hidden,
        users: userRows.map((u) => ({
          id: u.id,
          name: u.name,
          role: u.role,
          badges: JSON.parse(u.badges_json || "[]"),
        })),
      };
    },

    async createOrResumeUploadSession(s) {
      if (s.requestId) {
        const existing = await driver.one(
          "SELECT * FROM upload_sessions WHERE user_id = ? AND request_id = ?",
          [s.userId, s.requestId],
        );
        if (existing) {
          if (existing.status === "completed") {
            return { status: "completed", id: existing.group_id || existing.id };
          }
          return {
            status: "pending",
            id: existing.id,
            partSize: existing.part_size,
            parts: existing.parts_total,
            uploadedParts: JSON.parse(existing.uploaded_parts_json || "[]"),
          };
        }
      }
      const now = Date.now();
      await driver.run(
        `INSERT INTO upload_sessions (
          id, board_id, user_id, author_name, author_role, body, group_id, request_id,
          file_name, mime_type, file_size, part_size, parts_total, uploaded_parts_json, status, created_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 'pending', ?, ?)`,
        [
          s.id,
          s.boardId,
          s.userId,
          s.authorName,
          s.authorRole,
          s.body,
          s.groupId,
          s.requestId,
          s.fileName,
          s.mimeType,
          s.fileSize,
          s.partSize,
          s.partsTotal,
          now,
          now + 3600 * 1000,
        ],
      );
      return { status: "pending", id: s.id, partSize: s.partSize, parts: s.partsTotal, uploadedParts: [] };
    },

    async getUploadSession(uploadId) {
      return await driver.one("SELECT * FROM upload_sessions WHERE id = ?", [uploadId]);
    },

    async markUploadPart(uploadId, partNum) {
      const row = await driver.one("SELECT uploaded_parts_json FROM upload_sessions WHERE id = ?", [uploadId]);
      if (!row) return;
      const list = JSON.parse(row.uploaded_parts_json || "[]");
      if (!list.includes(partNum)) list.push(partNum);
      list.sort((a, b) => a - b);
      await driver.run("UPDATE upload_sessions SET uploaded_parts_json = ? WHERE id = ?", [
        JSON.stringify(list),
        uploadId,
      ]);
    },

    async completeUploadSession(uploadId, postId) {
      await driver.run("UPDATE upload_sessions SET status = 'completed', group_id = COALESCE(group_id, ?) WHERE id = ?", [
        postId,
        uploadId,
      ]);
    },

    async getMetadataCache(key) {
      const row = await driver.one("SELECT value_json FROM metadata_cache WHERE key = ?", [key]);
      if (!row) return null;
      try {
        return JSON.parse(row.value_json);
      } catch {
        return null;
      }
    },

    async setMetadataCache(key, value) {
      await driver.run(
        `INSERT INTO metadata_cache (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
        [key, JSON.stringify(value), Date.now()],
      );
    },
  };
}

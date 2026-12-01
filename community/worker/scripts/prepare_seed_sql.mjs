/**
 * Generate idempotent SQL (worker/migrations/0002_seed_archive.sql) from
 * docs/data/community_characters.json and docs/data/community_archive_seed.json
 * for seeding a fresh Cloudflare D1 database.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CHARS_PATH = path.join(REPO_ROOT, "docs", "data", "community_characters.json");
const ARCHIVE_PATH = path.join(REPO_ROOT, "docs", "data", "community_archive_seed.json");
const OUT_SQL = path.join(__dirname, "../migrations/0002_seed_archive.sql");

function sqlStr(val) {
  if (val === null || val === undefined) return "NULL";
  return `'${String(val).replace(/'/g, "''")}'`;
}

function sqlNum(val, fallback = "NULL") {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return fallback;
  return String(Number(val));
}

const chars = JSON.parse(fs.readFileSync(CHARS_PATH, "utf8"));
const archive = JSON.parse(fs.readFileSync(ARCHIVE_PATH, "utf8"));

const lines = ["-- Generated idempotent seed for boards and archived 2026-09/2026-10 posts & polls"];
const countsByMonth = new Map();

for (const ch of chars.characters || []) {
  const idx = countsByMonth.get(ch.releaseMonth) || 0;
  countsByMonth.set(ch.releaseMonth, idx + 1);
  const id = `${ch.releaseMonth}:${ch.id}`;
  lines.push(
    `INSERT INTO boards (id, month, character_id, name_ja, name_en, name_zh, name_th, image, grade, element, unit_category, pvp_rank, adoption_rate, sort_order, source, created_at) ` +
      `VALUES (${sqlStr(id)}, ${sqlStr(ch.releaseMonth)}, ${sqlStr(ch.id)}, ${sqlStr(ch.name)}, ${sqlStr(ch.nameEn)}, ${sqlStr(ch.nameZh)}, ${sqlStr(ch.nameTh)}, ` +
      `${sqlStr(ch.image)}, ${sqlNum(ch.grade, "9")}, ${sqlStr(ch.element)}, ${sqlStr(ch.unitCategoryType)}, ${sqlNum(ch.pvpRank)}, ${sqlNum(ch.adoptionRate)}, ${idx}, ${sqlStr(ch.source)}, ${sqlNum(Date.parse(ch.confirmedAt || "") || 0, "0")}) ` +
      `ON CONFLICT(id) DO UPDATE SET pvp_rank = excluded.pvp_rank, adoption_rate = excluded.adoption_rate, sort_order = excluded.sort_order;`,
  );
}

for (const monthBoards of Object.values(archive.months || {})) {
  for (const [boardId, bobj] of Object.entries(monthBoards || {})) {
    for (const row of bobj.poll || []) {
      lines.push(
        `INSERT OR IGNORE INTO poll_seed_counts (board_id, poll_key, choice, base_count) VALUES (${sqlStr(boardId)}, ${sqlStr(row.poll)}, ${sqlNum(row.choice, "0")}, ${sqlNum(row.count, "0")});`,
      );
    }
    const pushPost = (p, parentId) => {
      const uid = `seed:${p.id}`;
      const ts = Number(p.created || 0);
      lines.push(
        `INSERT OR IGNORE INTO users (id, name, display_name_set, role, badges_json, created_at, updated_at) VALUES (${sqlStr(uid)}, ${sqlStr(p.name || "匿名ユーザー")}, 1, ${sqlStr(p.role || "user")}, ${sqlStr(JSON.stringify(p.badges || []))}, ${ts}, ${ts});`,
      );
      lines.push(
        `INSERT OR IGNORE INTO posts (id, board_id, parent_id, user_id, author_name, author_role, body, video_youtube, media_type, media_name, media_size, media_group, media_key, media_remote_url, request_id, created_at, pinned, hidden, deleted, likes_count, helpful_count, replies_count, reports_count) ` +
          `VALUES (${sqlStr(p.id)}, ${sqlStr(boardId)}, ${sqlStr(parentId)}, ${sqlStr(uid)}, ${sqlStr(p.name || "匿名ユーザー")}, ${sqlStr(p.role || "user")}, ${sqlStr(p.body || "")}, ` +
          `${sqlStr(p.video || null)}, ${sqlStr(p.mediaType || null)}, ${sqlStr(p.mediaName || null)}, ${sqlNum(p.mediaSize)}, ${sqlStr(p.mediaGroup || null)}, ${sqlStr(p.mediaLocalUrl ? `seed:${p.mediaLocalUrl.replace(/^\.\//, "")}` : null)}, ${sqlStr(p.mediaRemoteUrl || null)}, NULL, ${ts}, ${p.pinned ? 1 : 0}, 0, 0, ${sqlNum(p.likes, "0")}, ${sqlNum(p.helpful, "0")}, ${sqlNum(Array.isArray(p.replyItems) ? p.replyItems.length : p.replies, "0")}, 0);`,
      );
    };
    for (const p of bobj.posts || []) {
      pushPost(p, null);
      for (const rep of p.replyItems || []) {
        pushPost(rep, p.id);
      }
    }
  }
}

fs.writeFileSync(OUT_SQL, lines.join("\n") + "\n", "utf8");
console.log(`Generated ${OUT_SQL} (${lines.length} statements)`);

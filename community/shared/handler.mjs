import {
  issueOwnerToken,
  issueViewerToken,
  timingSafeEqualStrings,
  verifyOwnerToken,
  verifyViewerToken,
} from "./crypto.mjs";
import { formatStaticEquipEntry } from "./discovery.mjs";

const ALLOWED_LANGS = new Set(["ja", "en", "zh", "th"]);
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);
const ALLOWED_VIDEO_TYPES = new Set(["video/mp4", "video/webm", "video/quicktime"]);
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const VIDEO_PART_SIZE = 5 * 1024 * 1024;
const UNIT_RE = /^u\d+[a-z]?-[a-z0-9_-]{1,80}$/i;
const EQUIP_RE = /^eq_[a-z0-9_]{1,80}$/i;
const MONTH_RE = /^20\d{2}-(0[1-9]|1[0-2])$/;
const BADGES = new Set(["video_contributor", "helpful_contributor"]);
const FLAGS_DEFAULT = Object.freeze({
  commentsEnabled: true,
  videoUploadEnabled: true,
  translationEnabled: true,
  votingEnabled: true,
  readOnly: false,
});

export function currentJstMonth(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 7);
}

export function jstDayStartMs(nowMs = Date.now()) {
  const jst = new Date(nowMs + 9 * 3600 * 1000);
  jst.setUTCHours(0, 0, 0, 0);
  return jst.getTime() - 9 * 3600 * 1000;
}

export function parseYoutubeId(input) {
  if (typeof input !== "string") return null;
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase();
    if (host === "youtu.be") {
      const id = url.pathname.replace(/^\/+/, "").split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host === "www.youtube.com" || host === "youtube.com" || host === "m.youtube.com" || host === "www.youtube-nocookie.com") {
      if (url.pathname === "/watch") {
        const id = url.searchParams.get("v") || "";
        return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
      const m = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/.exec(url.pathname);
      if (m) return m[1];
    }
  } catch {
    return null;
  }
  return null;
}

function parseCookies(headerValue) {
  const out = {};
  if (!headerValue) return out;
  for (const part of String(headerValue).split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isAllowedOrigin(origin, reqOrigin, extraOrigins = []) {
  if (!origin) return null;
  if (origin === reqOrigin) return origin;
  if (origin === "https://line-rangers-fan.github.io") return origin;
  try {
    const u = new URL(origin);
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return origin;
    }
  } catch {
    return null;
  }
  return extraOrigins.includes(origin) ? origin : null;
}

function corsHeaders(request, url, env) {
  const origin = request.headers.get("origin");
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowed = isAllowedOrigin(origin, url.origin, extra);
  const headers = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  };
  if (allowed) {
    headers["Access-Control-Allow-Origin"] = allowed;
    headers["Vary"] = "Origin";
    headers["Access-Control-Allow-Methods"] = "GET, HEAD, POST, PUT, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, X-LR-Viewer, X-LR-Owner";
    headers["Access-Control-Expose-Headers"] = "Content-Type, Content-Length, Accept-Ranges, Content-Range";
    headers["Access-Control-Max-Age"] = "86400";
  }
  return headers;
}

function jsonResponse(data, status, extraHeaders = {}, cookies = []) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  for (const c of cookies) {
    headers.append("Set-Cookie", c);
  }
  return new Response(JSON.stringify(data), { status, headers });
}

function checkImageMagic(bytes, mime) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return false;
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (mime === "image/gif") return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  if (mime === "image/webp") {
    return (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  return false;
}

function isWriteOriginAllowed(request, url, env) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return Boolean(isAllowedOrigin(origin, url.origin, extra));
}

async function readJsonBody(request, maxBytes = 65536) {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) {
    throw Object.assign(new Error("invalid_text"), { status: 400 });
  }
  try {
    return JSON.parse(text || "{}");
  } catch {
    throw Object.assign(new Error("invalid_text"), { status: 400 });
  }
}

function cleanUserText(value, maxLen) {
  if (typeof value !== "string") return "";
  const normalized = value.replace(/\r\n?/g, "\n").trim();
  const len = [...normalized].length;
  if (len > maxLen) return null;
  return normalized;
}

function hasUrlLikeText(value) {
  return /(?:https?:\/\/|www\.|\.[a-z]{2,}\/)/i.test(value);
}

function formatBoardMeta(row) {
  return {
    id: row.id,
    month: row.month,
    character: row.character_id,
    name: row.name_ja,
    image: row.image,
    nameEn: row.name_en || row.name_ja,
    nameZh: row.name_zh || row.name_en || row.name_ja,
    nameTh: row.name_th || row.name_en || row.name_ja,
    grade: row.grade || 9,
    element: row.element || null,
    unitCategoryType: row.unit_category || null,
    pvpRank: row.pvp_rank ?? null,
    adoptionRate: row.adoption_rate ?? null,
  };
}

function formatPost(row, viewerId, isModerator) {
  let badges = [];
  try {
    badges = JSON.parse(row.badges_json || "[]");
  } catch {
    badges = [];
  }
  return {
    id: row.id,
    board: row.board_id,
    parent: row.parent_id || null,
    body: row.body,
    video: row.video_youtube || null,
    mediaType: row.media_type || null,
    mediaName: row.media_name || null,
    mediaSize: row.media_size ?? null,
    mediaGroup: row.media_group || null,
    mediaRemoteUrl: row.media_remote_url || null,
    created: row.created_at,
    pinned: row.pinned ? 1 : 0,
    name: row.author_name,
    role: row.author_role || "user",
    likes: row.likes_count || 0,
    replies: row.replies_count || 0,
    liked: row.viewer_liked ? 1 : 0,
    mine: Boolean(viewerId && row.user_id === viewerId),
    helpful: row.helpful_count || 0,
    helped: Boolean(row.viewer_helped),
    title: null,
    badges: Array.isArray(badges) ? badges : [],
    ...(isModerator ? { reports: row.reports_count || 0, hidden: row.hidden ? 1 : 0 } : {}),
  };
}

function isAllowedMediaRedirectUrl(raw) {
  if (typeof raw !== "string" || !raw) return false;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (
      host === "line-rangers-pvp-community-v2.n-yu1791.workers.dev" ||
      host === "line-rangers-pvp-community-production.n-yu1791.workers.dev" ||
      host === "line-rangers-fan.github.io"
    ) {
      return u.pathname.endsWith("/api/media");
    }
  } catch {
    return false;
  }
  return false;
}

const OWNER_LOCK_WINDOW_MS = 15 * 60 * 1000;
const OWNER_MAX_FAILURES = 5;

function cookieFlags(url) {
  return url.protocol === "https:" ? "; Secure" : "";
}
function isWritableMonth(month, currentMonth) {
  if (!MONTH_RE.test(month)) return false;
  // Current month and Nov 2026 backfill month remain open; older archives (< 2026-11) are read-only.
  if (month >= currentMonth) return true;
  return month === "2026-11" && currentMonth === "2026-12";
}

export async function handleApiRequest(request, ctx) {
  const { store, media, env = {}, staticData = {}, fetchRangerLive, fetchEquipmentLive } = ctx;
  const url = new URL(request.url);
  const path = url.pathname;
  const cors = corsHeaders(request, url, env);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  const configuredSecret = env.BOARD_ANON_COOKIE_SECRET || env.BOARD_SIGNING_SECRET || "";
  if (!configuredSecret && env.DB) {
    return jsonResponse({ error: "unavailable" }, 503, cors);
  }
  const secret = configuredSecret || "local-dev-signing-secret-change-in-prod";
  const ownerPasscode = String(env.BOARD_OWNER_ACCESS_TOKEN || "").trim();
  const ownerName = String(env.BOARD_OWNER_NAME || "LINEレンジャーは神ゲー");
  const cookies = parseCookies(request.headers.get("cookie"));

  async function resolveTokenClaims() {
    const headerViewer = request.headers.get("x-lr-viewer");
    const cookieViewer = cookies.lr_viewer;
    const verified =
      (await verifyViewerToken(secret, headerViewer)) ||
      (await verifyViewerToken(secret, cookieViewer));
    const headerOwner = request.headers.get("x-lr-owner");
    const cookieOwner = cookies.lr_owner;
    const isOwner =
      (await verifyOwnerToken(secret, headerOwner)) ||
      (await verifyOwnerToken(secret, cookieOwner));
    return { verified, isOwner };
  }

  function effectiveRole(storedRole, isOwner) {
    if (isOwner) return "owner";
    if (storedRole === "moderator") return "moderator";
    return "user";
  }

  async function resolveSession({ readOnly = false, claims = null } = {}) {
    const resolvedClaims = claims || (await resolveTokenClaims());
    let { verified, isOwner } = resolvedClaims;
    let freshToken = null;
    const hasToken = Boolean(verified);
    if (!verified) {
      const uid = crypto.randomUUID();
      freshToken = await issueViewerToken(secret, uid);
      verified = { userId: uid, issuedAt: Date.now() };
    }
    if (readOnly) {
      const existingRow = hasToken && store.getUserById ? await store.getUserById(verified.userId) : null;
      const role = effectiveRole(existingRow?.role, isOwner);
      const userRow = existingRow
        ? {
            ...existingRow,
            role,
            name: isOwner ? ownerName : existingRow.name,
            display_name_set: isOwner ? 1 : existingRow.display_name_set,
          }
        : {
            id: verified.userId,
            name: isOwner ? ownerName : `ゲスト-${verified.userId.slice(0, 4)}`,
            display_name_set: isOwner ? 1 : 0,
            role,
            badges_json: "[]",
          };
      return {
        user: userRow,
        isOwner,
        freshToken,
        hasStoredUser: Boolean(existingRow),
      };
    }
    const rawUserRow = await store.ensureUser(verified.userId, isOwner ? ownerName : null, isOwner ? "owner" : null);
    const userRow = {
      ...rawUserRow,
      role: effectiveRole(rawUserRow.role, isOwner),
      name: isOwner ? ownerName : rawUserRow.name,
      display_name_set: isOwner ? 1 : rawUserRow.display_name_set,
    };
    return {
      user: userRow,
      isOwner,
      freshToken,
      hasStoredUser: true,
    };
  }

  try {
    if (path === "/api/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "line-rangers-community-v2", month: currentJstMonth() }, 200, cors);
    }

    if (path === "/api/session" && request.method === "GET") {
      const session = await resolveSession();
      const token = session.freshToken || (await issueViewerToken(secret, session.user.id));
      const sameOrigin = !request.headers.get("origin") || request.headers.get("origin") === url.origin;
      const setCookies = sameOrigin
        ? [`lr_viewer=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${cookieFlags(url)}`]
        : [];
      return jsonResponse({ viewerToken: token }, 200, cors, setCookies);
    }

    if (path === "/api/telemetry" && request.method === "POST") {
      return jsonResponse({ ok: true }, 200, cors);
    }

    if (path === "/api/ranger-info" && request.method === "GET") {
      const unit = String(url.searchParams.get("unit") || "").trim();
      const lang = String(url.searchParams.get("lang") || "ja").trim();
      if (!UNIT_RE.test(unit) || !ALLOWED_LANGS.has(lang)) {
        return jsonResponse({ error: "invalid_text" }, 400, cors);
      }
      const detailsMap = staticData.getRangerDetails ? staticData.getRangerDetails() : null;
      let unitObj = detailsMap?.units?.[unit];
      if (!unitObj) {
        const cached = await store.getMetadataCache(`ranger:${unit}`);
        if (cached) unitObj = cached;
      }
      if (!unitObj && fetchRangerLive) {
        unitObj = await fetchRangerLive(unit);
        if (unitObj) {
          await store.setMetadataCache(`ranger:${unit}`, unitObj);
        }
      }
      if (!unitObj || !unitObj.languages?.[lang]) {
        return jsonResponse({ error: "not_found" }, 404, cors);
      }
      const payload = unitObj.languages[lang];
      return jsonResponse(payload, 200, { ...cors, "Cache-Control": "public, max-age=300" });
    }

    if (path === "/api/equip-info" && request.method === "GET") {
      const item = String(url.searchParams.get("item") || "").trim();
      const lang = String(url.searchParams.get("lang") || "ja").trim();
      if (!EQUIP_RE.test(item) || !ALLOWED_LANGS.has(lang)) {
        return jsonResponse({ error: "invalid_text" }, 400, cors);
      }
      const equipCatalog = staticData.getEquipmentEffects ? staticData.getEquipmentEffects() : null;
      let payload = null;
      if (equipCatalog?.items?.[item]) {
        payload = formatStaticEquipEntry(item, equipCatalog.items[item], equipCatalog.i18n, lang);
      }
      if (!payload) {
        let equipObj = await store.getMetadataCache(`equip:v2:${item}`);
        if (!equipObj && fetchEquipmentLive) {
          equipObj = await fetchEquipmentLive(item);
          if (equipObj) {
            await store.setMetadataCache(`equip:v2:${item}`, equipObj);
          }
        }
        payload = equipObj?.languages?.[lang] || null;
      }
      if (!payload) {
        return jsonResponse({ error: "not_found" }, 404, cors);
      }
      return jsonResponse(payload, 200, { ...cors, "Cache-Control": "public, max-age=300" });
    }

    if (path === "/api/community-topics" && request.method === "GET") {
      const monthParam = String(url.searchParams.get("month") || "").trim();
      const nowMonth = currentJstMonth();
      const targetMonth = MONTH_RE.test(monthParam) ? monthParam : nowMonth;
      const boards = await store.listBoardsByMonth(targetMonth);
      return jsonResponse({ month: targetMonth, currentMonth: nowMonth, topics: boards.map(formatBoardMeta) }, 200, cors);
    }

    if (path === "/api/activity" && request.method === "GET") {
      const nowMonth = currentJstMonth();
      const claims = await resolveTokenClaims();
      const viewerId = claims.verified?.userId || null;
      const isAnonPublic = url.searchParams.get("public") === "1" && !viewerId && !claims.isOwner;
      const [session, availableMonths, initialBoards, initialSeen] = await Promise.all([
        isAnonPublic ? Promise.resolve(null) : resolveSession({ readOnly: true, claims }),
        store.listAvailableMonths(nowMonth),
        store.listBoardsByMonth(nowMonth),
        viewerId ? store.getSeen(viewerId, nowMonth) : 0,
      ]);
      let activeMonth = nowMonth;
      let boards = initialBoards;
      let isFallbackMonth = false;
      if (!boards.length) {
        for (const candidate of availableMonths) {
          const rows = await store.listBoardsByMonth(candidate);
          if (rows.length) {
            activeMonth = candidate;
            boards = rows;
            isFallbackMonth = candidate !== nowMonth;
            break;
          }
        }
      }
      const boardIds = boards.map((b) => b.id);
      const seenUntil =
        !isAnonPublic && isFallbackMonth && session?.hasStoredUser
          ? await store.getSeen(session.user.id, activeMonth)
          : !isAnonPublic && session?.hasStoredUser
            ? initialSeen
            : 0;
      const summary = boards.length
        ? await store.getMonthSummary(activeMonth, seenUntil, isAnonPublic ? "" : session.user.id, boardIds)
        : { videos: 0, comments: 0, unread: 0, featured: null };
      const token = isAnonPublic ? null : session.freshToken || (await issueViewerToken(secret, session.user.id));
      const respHeaders = {
        ...cors,
        ...(isFallbackMonth ? { "X-LR-Fallback-Month": "1" } : {}),
        ...(isAnonPublic ? { "Cache-Control": "public, max-age=15, stale-while-revalidate=60" } : {}),
      };
      return jsonResponse(
        {
          unread: isAnonPublic ? 0 : summary.unread,
          videos: summary.videos,
          comments: summary.comments,
          featured: summary.featured,
          topics: boards.map(formatBoardMeta),
          month: activeMonth,
          currentMonth: nowMonth,
          availableMonths,
          isFallbackMonth,
          viewerToken: token,
        },
        200,
        respHeaders,
      );
    }

    if (path === "/api/media" && (request.method === "GET" || request.method === "HEAD")) {
      const id = String(url.searchParams.get("id") || "").trim();
      if (!id || id.length > 128) return new Response("Bad Request", { status: 400, headers: cors });
      const post = await store.getPostById(id);
      if (!post || post.deleted) return new Response("Not Found", { status: 404, headers: cors });
      if (post.hidden) {
        const claims = await resolveTokenClaims();
        const existingUser = claims.verified && store.getUserById ? await store.getUserById(claims.verified.userId) : null;
        const role = effectiveRole(existingUser?.role, claims.isOwner);
        if (role !== "owner" && role !== "moderator") {
          return new Response("Not Found", { status: 404, headers: cors });
        }
      }
      if (post.media_key && media) {
        const rangeHeader = request.headers.get("range");
        const obj = await media.get(post.media_key, rangeHeader);
        if (obj?.rangeInvalid) {
          return new Response("Range Not Satisfiable", {
            status: 416,
            headers: {
              ...cors,
              "Content-Range": `bytes */${obj.totalSize ?? 0}`,
            },
          });
        }
        if (obj) {
          const headers = new Headers({
            ...cors,
            "Content-Type": post.media_type || obj.contentType || "application/octet-stream",
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=86400",
          });
          if (obj.contentRange) headers.set("Content-Range", obj.contentRange);
          if (obj.contentLength !== undefined) headers.set("Content-Length", String(obj.contentLength));
          return new Response(request.method === "HEAD" ? null : obj.body, {
            status: obj.partial ? 206 : 200,
            headers,
          });
        }
      }
      if (post.media_key) {
        const seedMatch = /^seed:(seed-media\/[A-Za-z0-9._-]+)$/.exec(String(post.media_key));
        if (seedMatch) {
          return new Response(null, {
            status: 302,
            headers: {
              ...cors,
              Location: `https://line-rangers-fan.github.io/line-rangers-pvp/boards/${seedMatch[1]}`,
            },
          });
        }
      }
      if (isAllowedMediaRedirectUrl(post.media_remote_url)) {
        return new Response(null, {
          status: 302,
          headers: { ...cors, Location: post.media_remote_url },
        });
      }
      return new Response("Not Found", { status: 404, headers: cors });
    }

    if (path === "/api/owner" && request.method === "POST") {
      if (!isWriteOriginAllowed(request, url, env)) {
        return jsonResponse({ error: "forbidden" }, 403, cors);
      }
      if (!ownerPasscode) {
        return jsonResponse({ error: "unavailable" }, 503, cors);
      }
      const clientIp =
        request.headers.get("cf-connecting-ip") ||
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
        "local";
      const rateKey = `ratelimit:owner:${clientIp.slice(0, 64)}`;
      const nowMs = Date.now();
      const rateEntry = (await store.getMetadataCache(rateKey).catch(() => null)) || { count: 0, resetAt: 0 };
      if (rateEntry.resetAt > nowMs && rateEntry.count >= OWNER_MAX_FAILURES) {
        return jsonResponse({ error: "rate_limited" }, 429, cors);
      }
      const body = await readJsonBody(request, 2048);
      const key = typeof body.key === "string" ? body.key.trim() : "";
      if (!key || !timingSafeEqualStrings(key, ownerPasscode)) {
        const nextCount = rateEntry.resetAt > nowMs ? rateEntry.count + 1 : 1;
        const nextReset = rateEntry.resetAt > nowMs ? rateEntry.resetAt : nowMs + OWNER_LOCK_WINDOW_MS;
        await store.setMetadataCache(rateKey, { count: nextCount, resetAt: nextReset }).catch(() => {});
        return jsonResponse({ error: "forbidden" }, 403, cors);
      }
      if (rateEntry.count > 0) {
        await store.setMetadataCache(rateKey, { count: 0, resetAt: 0 }).catch(() => {});
      }
      const session = await resolveSession();
      await store.updateUserRole(session.user.id, "owner", ownerName);
      const ownerToken = await issueOwnerToken(secret);
      const sameOrigin = !request.headers.get("origin") || request.headers.get("origin") === url.origin;
      const setCookies = sameOrigin
        ? [`lr_owner=${encodeURIComponent(ownerToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600${cookieFlags(url)}`]
        : [];
      return jsonResponse({ ok: true, ownerToken, role: "owner", name: ownerName }, 200, cors, setCookies);
    }

    if (path === "/api/board" && request.method === "GET") {
      if (url.searchParams.get("admin") === "1") {
        const session = await resolveSession({ readOnly: true });
        const role = session.user.role || "user";
        if (role !== "owner" && role !== "moderator") return jsonResponse({ error: "forbidden" }, 403, cors);
        const adminState = await store.getAdminData();
        return jsonResponse(adminState, 200, cors);
      }

      const repliesFor = url.searchParams.get("replies");
      if (repliesFor) {
        const session = await resolveSession({ readOnly: true });
        const role = session.user.role || "user";
        const isMod = role === "owner" || role === "moderator";
        const replyAfter = url.searchParams.get("replyAfter") || "";
        const { posts, nextAfter } = await store.listReplies(repliesFor, replyAfter, session.user.id, isMod);
        return jsonResponse(
          { posts: posts.map((r) => formatPost(r, session.user.id, isMod)), nextAfter },
          200,
          cors,
        );
      }

      const nowMonth = currentJstMonth();
      const monthParam = String(url.searchParams.get("month") || "").trim();
      let month = MONTH_RE.test(monthParam) ? monthParam : nowMonth;
      const [session, availableMonths, initialBoards, flags] = await Promise.all([
        resolveSession({ readOnly: true }),
        store.listAvailableMonths(nowMonth),
        store.listBoardsByMonth(month),
        store.getFlags(FLAGS_DEFAULT),
      ]);
      let boards = initialBoards;
      let isFallbackMonth = false;
      if (!boards.length && !MONTH_RE.test(monthParam)) {
        for (const candidate of availableMonths) {
          if (candidate === month) continue;
          const rows = await store.listBoardsByMonth(candidate);
          if (rows.length) {
            month = candidate;
            boards = rows;
            isFallbackMonth = true;
            break;
          }
        }
      }
      const role = session.user.role || "user";
      const isMod = role === "owner" || role === "moderator";

      const requestedBoard = String(url.searchParams.get("board") || "").trim();
      const activeBoardRow = boards.find((b) => b.id === requestedBoard) || boards[0] || null;
      const boardId = activeBoardRow ? activeBoardRow.id : "";

      if (url.searchParams.get("countOnly") === "1" && boardId) {
        const after = url.searchParams.get("after") || "";
        const newerThan = Number(url.searchParams.get("newerThan") || 0);
        const count = await store.countNewerPosts(boardId, after, newerThan);
        return jsonResponse({ count }, 200, cors);
      }

      if ((url.searchParams.has("after") || url.searchParams.has("newerThan")) && boardId) {
        const after = url.searchParams.get("after") || "";
        const newerThan = Number(url.searchParams.get("newerThan") || 0);
        const res = await store.listNewerPosts(boardId, after, newerThan, session.user.id, isMod);
        return jsonResponse(
          {
            posts: res.posts.map((r) => formatPost(r, session.user.id, isMod)),
            latestCreated: res.latestCreated,
            latestId: res.latestId,
            more: res.more,
            nextAfter: res.nextAfter,
          },
          200,
          cors,
        );
      }

      const sort = String(url.searchParams.get("sort") || "newest");
      const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0);
      const cursor = url.searchParams.get("cursor") || "";
      const videoId = String(url.searchParams.get("video") || "").trim();
      const groupId = String(url.searchParams.get("group") || "").trim();

      let posts = [];
      let nextCursor = null;
      let videoPost = null;
      let mediaItems = [];
      let poll = [];
      let mine = [];
      let stats = { videos: 0, comments: 0, todayComments: 0, unread: 0, latestCreated: 0, latestId: null };
      let previousSeen = 0;
      const viewUntil = Date.now();

      if (boardId) {
        previousSeen = session.hasStoredUser ? await store.getSeen(session.user.id, month) : 0;
        const [threadResult, pollRes, mineRes, statsRes] = await Promise.all([
          videoId || groupId
            ? store.getFocusedMediaThread(boardId, videoId, groupId, session.user.id, isMod)
            : store.listPosts(boardId, { sort, offset, cursor, viewerId: session.user.id, isMod }),
          store.getPollSummary(boardId),
          session.hasStoredUser ? store.getUserPollVotes(boardId, session.user.id) : [],
          store.getBoardStats(boardId, month, previousSeen, jstDayStartMs(), session.user.id),
        ]);
        if (videoId || groupId) {
          videoPost = threadResult.video ? formatPost(threadResult.video, session.user.id, isMod) : null;
          mediaItems = threadResult.mediaItems.map((r) => formatPost(r, session.user.id, isMod));
          posts = threadResult.comments.map((r) => formatPost(r, session.user.id, isMod));
        } else {
          posts = threadResult.posts.map((r) => formatPost(r, session.user.id, isMod));
          nextCursor = threadResult.nextCursor;
        }
        poll = pollRes;
        mine = mineRes;
        stats = statsRes;
      }

      let badges = [];
      try {
        badges = JSON.parse(session.user.badges_json || "[]");
      } catch {
        badges = [];
      }

      return jsonResponse(
        {
          me: {
            id: session.user.id,
            name: session.user.role === "owner" ? ownerName : session.user.name,
            display_name_set: Boolean(session.user.display_name_set || session.user.role === "owner"),
            role: session.user.role,
            badges,
          },
          anonymous: session.user.role !== "owner",
          viewerToken: session.freshToken || undefined,
          month,
          currentMonth: nowMonth,
          isFallbackMonth,
          writable: isWritableMonth(month, nowMonth),
          availableMonths,
          boards: boards.map(formatBoardMeta),
          board: boardId,
          posts,
          nextCursor,
          poll,
          mine,
          video: videoPost,
          mediaGroup: groupId || null,
          mediaItems,
          stats,
          previousSeen,
          viewUntil,
          flags,
        },
        200,
        isFallbackMonth ? { ...cors, "X-LR-Fallback-Month": "1" } : cors,
      );
    }

    if (path === "/api/board" && request.method === "POST") {
      if (!isWriteOriginAllowed(request, url, env)) {
        return jsonResponse({ error: "forbidden" }, 403, cors);
      }
      const session = await resolveSession();
      const body = await readJsonBody(request, 65536);
      const action = String(body.action || "");
      const flags = await store.getFlags(FLAGS_DEFAULT);
      const role = session.user.role || "user";
      const isMod = role === "owner" || role === "moderator";
      const nowMonth = currentJstMonth();

      if (action === "seen") {
        const until = Number.isSafeInteger(body.until) && body.until > 0 ? Math.min(body.until, Date.now() + 60000) : Date.now();
        const targetMonth = MONTH_RE.test(String(body.month || "")) ? String(body.month) : nowMonth;
        await store.markSeen(session.user.id, targetMonth, until);
        return jsonResponse({ seen: until }, 200, cors);
      }

      if (action === "profile") {
        if (role === "owner") {
          const updated = await store.updateUserProfile(session.user.id, ownerName);
          return jsonResponse({ me: updated }, 200, cors);
        }
        const name = cleanUserText(body.name, 30);
        if (!name || name.startsWith("ゲスト-")) {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        const updated = await store.updateUserProfile(session.user.id, name);
        return jsonResponse({ me: updated }, 200, cors);
      }

      if (action === "feature_flag") {
        if (role !== "owner") return jsonResponse({ error: "forbidden" }, 403, cors);
        const flagName = String(body.name || "");
        if (!(flagName in FLAGS_DEFAULT) || typeof body.enabled !== "boolean") {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        await store.setFlag(flagName, body.enabled);
        return jsonResponse({ name: flagName, enabled: body.enabled }, 200, cors);
      }

      if (action === "badge") {
        if (!isMod) return jsonResponse({ error: "forbidden" }, 403, cors);
        const target = String(body.target || "");
        const badge = String(body.badge || "");
        if (!target || !BADGES.has(badge) || typeof body.enabled !== "boolean") {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        await store.setUserBadge(target, badge, body.enabled);
        return jsonResponse({ target, badge, enabled: body.enabled }, 200, cors);
      }

      if (action === "moderate") {
        const op = String(body.operation || "");
        const target = String(body.target || "");
        if (!target) return jsonResponse({ error: "not_found" }, 404, cors);
        if (op === "moderator" || op === "user") {
          if (role !== "owner") return jsonResponse({ error: "forbidden" }, 403, cors);
          await store.setUserRole(target, op);
          return jsonResponse({ ok: true }, 200, cors);
        }
        const post = await store.getPostById(target);
        if (!post) return jsonResponse({ error: "not_found" }, 404, cors);
        const isAuthorDelete = op === "delete" && post.user_id === session.user.id;
        if (!isMod && !isAuthorDelete) return jsonResponse({ error: "forbidden" }, 403, cors);
        if (!["pin", "unpin", "hide", "restore", "delete"].includes(op)) {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        const stats = await store.moderatePost(target, op);
        return jsonResponse({ ok: true, stats }, 200, cors);
      }

      // Remaining user actions require saved display name
      if (!session.user.display_name_set && role !== "owner") {
        return jsonResponse({ error: "profile_required" }, 403, cors);
      }

      if (action === "vote") {
        if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
        if (!flags.votingEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);
        const boardId = String(body.board || "");
        const pollKey = String(body.poll || "");
        const choice = body.choice;
        const boardRow = await store.getBoardById(boardId);
        if (!boardRow) return jsonResponse({ error: "not_found" }, 404, cors);
        if (!isWritableMonth(boardRow.month, nowMonth)) return jsonResponse({ error: "archive_readonly" }, 403, cors);
        if (!["strength", "pull"].includes(pollKey) || ![0, 1, 2].includes(choice)) {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        await store.setPollVote(boardId, pollKey, session.user.id, choice);
        return jsonResponse({ ok: true }, 200, cors);
      }

      if (action === "post") {
        if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
        if (!flags.commentsEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);
        const boardId = String(body.board || "");
        const parentId = body.parent ? String(body.parent) : null;
        const requestId = typeof body.request === "string" && body.request.length <= 80 ? body.request : null;
        const text = cleanUserText(body.body, 2000);
        const youtubeId = body.youtubeUrl ? parseYoutubeId(String(body.youtubeUrl)) : null;
        if (body.youtubeUrl && !youtubeId) {
          return jsonResponse({ error: "invalid_video" }, 400, cors);
        }
        if (text === null || (!text && !youtubeId)) {
          return jsonResponse({ error: "invalid_text" }, 400, cors);
        }
        const boardRow = await store.getBoardById(boardId);
        if (!boardRow) return jsonResponse({ error: "not_found" }, 404, cors);
        if (!isWritableMonth(boardRow.month, nowMonth)) return jsonResponse({ error: "archive_readonly" }, 403, cors);
        if (parentId) {
          if (youtubeId) return jsonResponse({ error: "text_only" }, 400, cors);
          if (hasUrlLikeText(text)) return jsonResponse({ error: "text_only" }, 400, cors);
          const parentRow = await store.getPostById(parentId);
          if (!parentRow || parentRow.deleted || parentRow.hidden || parentRow.board_id !== boardId) {
            return jsonResponse({ error: "not_found" }, 404, cors);
          }
        }
        const id = await store.createPost({
          id: crypto.randomUUID(),
          boardId,
          parentId,
          userId: session.user.id,
          authorName: role === "owner" ? ownerName : session.user.name,
          authorRole: role,
          body: text || "",
          videoYoutube: youtubeId,
          requestId,
        });
        return jsonResponse({ id }, 200, cors);
      }

      if (action === "like" || action === "helpful" || action === "report") {
        if (action !== "report") {
          if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
          if (!flags.commentsEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);
        }
        const postId = String(body.post || "");
        const postRow = await store.getPostById(postId);
        if (!postRow || postRow.deleted || postRow.hidden) return jsonResponse({ error: "not_found" }, 404, cors);
        const boardRow = await store.getBoardById(postRow.board_id);
        if (action !== "report" && boardRow && !isWritableMonth(boardRow.month, nowMonth)) {
          return jsonResponse({ error: "archive_readonly" }, 403, cors);
        }
        if (action === "report") {
          if (postRow.user_id === session.user.id) return jsonResponse({ error: "forbidden" }, 403, cors);
          await store.setReaction(postId, session.user.id, "report", true);
          return jsonResponse({ ok: true }, 200, cors);
        }
        const selected = action === "like" ? Boolean(body.liked) : Boolean(body.selected);
        await store.setReaction(postId, session.user.id, action, selected);
        return jsonResponse({ ok: true }, 200, cors);
      }

      return jsonResponse({ error: "invalid_text" }, 400, cors);
    }

    if (path === "/api/upload" && request.method === "PUT") {
      if (!isWriteOriginAllowed(request, url, env)) return jsonResponse({ error: "forbidden" }, 403, cors);
      const session = await resolveSession();
      const flags = await store.getFlags(FLAGS_DEFAULT);
      const role = session.user.role || "user";
      if (!session.user.display_name_set && role !== "owner") return jsonResponse({ error: "profile_required" }, 403, cors);
      if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
      if (!flags.commentsEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);

      const form = await request.formData();
      const boardId = String(form.get("board") || "");
      const bodyText = cleanUserText(String(form.get("body") || ""), 2000);
      const requestId = typeof form.get("request") === "string" ? String(form.get("request")).slice(0, 80) : null;
      const groupId = typeof form.get("group") === "string" && form.get("group") ? String(form.get("group")).slice(0, 80) : null;
      const file = form.get("file");

      if (bodyText === null || !(file instanceof File)) return jsonResponse({ error: "invalid_media" }, 400, cors);
      if (!ALLOWED_IMAGE_TYPES.has(file.type) || file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
        return jsonResponse({ error: "invalid_media" }, 400, cors);
      }
      const boardRow = await store.getBoardById(boardId);
      if (!boardRow) return jsonResponse({ error: "not_found" }, 404, cors);
      if (!isWritableMonth(boardRow.month, currentJstMonth())) return jsonResponse({ error: "archive_readonly" }, 403, cors);

      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!checkImageMagic(bytes, file.type)) return jsonResponse({ error: "invalid_media" }, 400, cors);

      if (requestId && store.findPostByRequestId) {
        const existingId = await store.findPostByRequestId(boardId, session.user.id, requestId);
        if (existingId) {
          return jsonResponse({ id: existingId }, 200, cors);
        }
      }

      const postId = crypto.randomUUID();
      const mediaKey = `media/${postId}`;
      await media.put(mediaKey, bytes, file.type);
      const savedId = await store.createPost({
        id: postId,
        boardId,
        parentId: null,
        userId: session.user.id,
        authorName: role === "owner" ? ownerName : session.user.name,
        authorRole: role,
        body: bodyText,
        mediaType: file.type,
        mediaName: file.name.slice(0, 120),
        mediaSize: file.size,
        mediaGroup: groupId,
        mediaKey,
        requestId,
      });
      return jsonResponse({ id: savedId }, 200, cors);
    }

    if (path === "/api/upload/session" && request.method === "POST") {
      if (!isWriteOriginAllowed(request, url, env)) return jsonResponse({ error: "forbidden" }, 403, cors);
      const session = await resolveSession();
      const flags = await store.getFlags(FLAGS_DEFAULT);
      const role = session.user.role || "user";
      if (!session.user.display_name_set && role !== "owner") return jsonResponse({ error: "profile_required" }, 403, cors);
      if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
      if (!flags.commentsEnabled || !flags.videoUploadEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);

      const body = await readJsonBody(request, 16384);
      const boardId = String(body.board || "");
      const boardRow = await store.getBoardById(boardId);
      if (!boardRow) return jsonResponse({ error: "not_found" }, 404, cors);
      if (!isWritableMonth(boardRow.month, currentJstMonth())) return jsonResponse({ error: "archive_readonly" }, 403, cors);

      const mime = String(body.type || "");
      const size = Number(body.size || 0);
      const fileName = String(body.name || "video.mp4").slice(0, 120);
      const postBody = cleanUserText(String(body.body || ""), 2000);
      if (postBody === null || !ALLOWED_VIDEO_TYPES.has(mime) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES) {
        return jsonResponse({ error: "invalid_media" }, 400, cors);
      }
      const partsTotal = Math.ceil(size / VIDEO_PART_SIZE);
      const uploadId = crypto.randomUUID();
      const info = await store.createOrResumeUploadSession({
        id: uploadId,
        boardId,
        userId: session.user.id,
        authorName: role === "owner" ? ownerName : session.user.name,
        authorRole: role,
        body: postBody,
        groupId: body.group ? String(body.group).slice(0, 80) : null,
        requestId: body.request ? String(body.request).slice(0, 80) : null,
        fileName,
        mimeType: mime,
        fileSize: size,
        partSize: VIDEO_PART_SIZE,
        partsTotal,
      });
      return jsonResponse(info, 200, cors);
    }

    if (path === "/api/upload/part" && request.method === "PUT") {
      if (!isWriteOriginAllowed(request, url, env)) return jsonResponse({ error: "forbidden" }, 403, cors);
      const session = await resolveSession();
      const uploadId = String(url.searchParams.get("id") || "");
      const partNum = Number.parseInt(url.searchParams.get("part") || "0", 10);
      const upload = await store.getUploadSession(uploadId);
      if (!upload || upload.user_id !== session.user.id || upload.status !== "pending" || (upload.expires_at && upload.expires_at < Date.now())) {
        return jsonResponse({ error: "upload_expired" }, 404, cors);
      }
      if (!Number.isInteger(partNum) || partNum < 1 || partNum > upload.parts_total) {
        return jsonResponse({ error: "invalid_media" }, 400, cors);
      }
      const bytes = new Uint8Array(await request.arrayBuffer());
      if (bytes.length === 0 || bytes.length > VIDEO_PART_SIZE) {
        return jsonResponse({ error: "invalid_media" }, 400, cors);
      }
      await media.putPart(uploadId, partNum, bytes);
      await store.markUploadPart(uploadId, partNum);
      return jsonResponse({ ok: true, part: partNum }, 200, cors);
    }

    if (path === "/api/upload/complete" && request.method === "POST") {
      if (!isWriteOriginAllowed(request, url, env)) return jsonResponse({ error: "forbidden" }, 403, cors);
      const session = await resolveSession();
      const flags = await store.getFlags(FLAGS_DEFAULT);
      if (flags.readOnly) return jsonResponse({ error: "read_only" }, 403, cors);
      if (!flags.commentsEnabled || !flags.videoUploadEnabled) return jsonResponse({ error: "feature_disabled" }, 403, cors);
      const body = await readJsonBody(request, 2048);
      const uploadId = String(body.id || "");
      const upload = await store.getUploadSession(uploadId);
      if (!upload || upload.user_id !== session.user.id) {
        return jsonResponse({ error: "upload_expired" }, 404, cors);
      }
      if (upload.status === "completed") {
        const existingId =
          (upload.request_id && store.findPostByRequestId
            ? await store.findPostByRequestId(upload.board_id, session.user.id, upload.request_id)
            : null) || upload.group_id || upload.id;
        return jsonResponse({ id: existingId }, 200, cors);
      }
      if (upload.status !== "pending" || (upload.expires_at && upload.expires_at < Date.now())) {
        return jsonResponse({ error: "upload_expired" }, 404, cors);
      }
      const uploadedParts = JSON.parse(upload.uploaded_parts_json || "[]");
      if (uploadedParts.length !== upload.parts_total) {
        return jsonResponse({ error: "upload_incomplete" }, 400, cors);
      }
      const postId = crypto.randomUUID();
      const mediaKey = `media/${postId}`;
      await media.assembleParts(uploadId, upload.parts_total, mediaKey, upload.mime_type);
      const savedId = await store.createPost({
        id: postId,
        boardId: upload.board_id,
        parentId: null,
        userId: session.user.id,
        authorName: upload.author_name,
        authorRole: upload.author_role,
        body: upload.body,
        mediaType: upload.mime_type,
        mediaName: upload.file_name,
        mediaSize: upload.file_size,
        mediaGroup: upload.group_id,
        mediaKey,
        requestId: upload.request_id,
      });
      await store.completeUploadSession(uploadId, savedId);
      return jsonResponse({ id: savedId }, 200, cors);
    }

    return jsonResponse({ error: "not_found" }, 404, cors);
  } catch (err) {
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    if (status >= 500) {
      console.error("[community-api] unhandled error:", path, err?.message || "unknown");
    }
    const code = status >= 500 ? "unavailable" : err.message || "unavailable";
    return jsonResponse({ error: code }, status, cors);
  }
}

const VIEWER_KEY = "line-rangers-community-viewer-v1";
const OWNER_KEY = "line-rangers-community-owner-v1";
const CONFIG_CACHE_KEY = "lr-board-config-v2";
const BOARD_CACHE_PREFIX = "lr-board-snapshot-v1:";
const DEFAULT_API_BASE = "https://line-rangers-pvp-community-v2.n-yu1791.workers.dev";
const ALLOWED_API_HOSTS = new Set([
  "line-rangers-pvp-community-v2.n-yu1791.workers.dev",
  "line-rangers-pvp-community-production.n-yu1791.workers.dev",
  "line-rangers-fan.github.io",
]);
const SAFE_VIEWER_RE = /^v1\.[a-f0-9-]{36}\.[0-9]{10,}\.[A-Za-z0-9_-]{43}$/;
const SAFE_OWNER_RE = /^o1\.[0-9]{10,}\.[A-Za-z0-9_-]{43}$/;

let cachedConfig = null;
let configRefreshStarted = false;
let resolvedApiBase;
let explicitQueryApiBase = null;
let viewerToken = "";
let ownerToken = "";
let sessionTokenPromise = null;

function isLocalHost() {
  return typeof location !== "undefined" && (location.hostname === "127.0.0.1" || location.hostname === "localhost");
}

function isAllowedApiUrl(raw, { allowLocalOnly = false } = {}) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return u.origin;
    }
    if (!allowLocalOnly && u.protocol === "https:" && ALLOWED_API_HOSTS.has(u.hostname.toLowerCase())) {
      return u.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export function isTrustedMediaUrl(raw) {
  if (!raw || typeof raw !== "string") return false;
  if (/^\.\/seed-media\/[A-Za-z0-9._-]+$/.test(raw)) return true;
  try {
    const u = new URL(raw, typeof location !== "undefined" ? location.href : "https://line-rangers-fan.github.io");
    if (u.protocol === "https:" && ALLOWED_API_HOSTS.has(u.hostname.toLowerCase())) return true;
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const raw = localStorage.getItem(CONFIG_CACHE_KEY);
    if (raw) {
      cachedConfig = JSON.parse(raw);
    }
  } catch {
    // ignore
  }
  if (!configRefreshStarted) {
    configRefreshStarted = true;
    void fetch("../data/community_config.json", { cache: "no-cache" })
      .then((res) => (res.ok ? res.json() : null))
      .then((fresh) => {
        if (!fresh || typeof fresh !== "object") return;
        cachedConfig = fresh;
        const freshBase = isAllowedApiUrl(fresh.apiBaseUrl);
        if (freshBase && !explicitQueryApiBase && !isLocalHost()) {
          resolvedApiBase = freshBase;
        }
        try {
          localStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(fresh));
        } catch {
          // ignore
        }
      })
      .catch(() => {});
  }
  if (cachedConfig) return cachedConfig;
  cachedConfig = {
    schemaVersion: 2,
    apiBaseUrl: isLocalHost() ? "" : DEFAULT_API_BASE,
    legacyMediaFallbackBase: "https://line-rangers-pvp-community-production.n-yu1791.workers.dev",
  };
  return cachedConfig;
}

export async function getApiBase() {
  if (resolvedApiBase !== undefined) return resolvedApiBase;
  const qpApi = new URLSearchParams(location.search).get("api");
  const fromQuery = isAllowedApiUrl(qpApi, { allowLocalOnly: true });
  if (fromQuery) {
    explicitQueryApiBase = fromQuery;
    resolvedApiBase = fromQuery;
    return resolvedApiBase;
  }
  if (isLocalHost()) {
    resolvedApiBase = "";
    return resolvedApiBase;
  }
  const cfg = await loadConfig();
  const fromConfig = isAllowedApiUrl(cfg?.apiBaseUrl);
  resolvedApiBase = fromConfig ?? DEFAULT_API_BASE;
  return resolvedApiBase;
}

export function saveViewerToken(token) {
  if (SAFE_VIEWER_RE.test(token || "")) {
    viewerToken = token;
    try {
      localStorage.setItem(VIEWER_KEY, token);
    } catch {
      // ignore
    }
  }
}

export function readCachedBoardSnapshot(month, board) {
  try {
    const raw = localStorage.getItem(`${BOARD_CACHE_PREFIX}${month || "cur"}:${board || "first"}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.boards) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCachedBoardSnapshot(month, board, payload) {
  if (!payload || !Array.isArray(payload.boards) || payload.staticReadOnly) return;
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length > 400000) return;
    localStorage.setItem(`${BOARD_CACHE_PREFIX}${month || "cur"}:${board || "first"}`, serialized);
    if (payload.month && payload.board) {
      localStorage.setItem(`${BOARD_CACHE_PREFIX}cur:first`, serialized);
    }
  } catch {
    // ignore quota errors
  }
}

export function getSavedViewerToken() {
  if (viewerToken) return viewerToken;
  try {
    const v = localStorage.getItem(VIEWER_KEY) || "";
    if (SAFE_VIEWER_RE.test(v)) viewerToken = v;
  } catch {
    // ignore
  }
  return viewerToken;
}

export function getSavedOwnerToken() {
  if (ownerToken) return ownerToken;
  try {
    const o = sessionStorage.getItem(OWNER_KEY) || "";
    if (SAFE_OWNER_RE.test(o)) ownerToken = o;
  } catch {
    // ignore
  }
  return ownerToken;
}

export function saveOwnerToken(token) {
  if (SAFE_OWNER_RE.test(token || "")) {
    ownerToken = token;
    try {
      sessionStorage.setItem(OWNER_KEY, token);
    } catch {
      // ignore
    }
  }
}

export async function apiFetch(path, options = {}) {
  const base = await getApiBase();
  if (base === null) throw new Error("static_only");

  const method = String(options.method || "GET").toUpperCase();
  const isRead = method === "GET" || method === "HEAD";

  async function ensureToken() {
    if (getSavedViewerToken()) return viewerToken;
    if (sessionTokenPromise) return sessionTokenPromise;
    sessionTokenPromise = (async () => {
      const res = await fetch(`${base}/api/session`, { cache: "no-store" });
      if (!res.ok) throw new Error("unavailable");
      const json = await res.json();
      saveViewerToken(json.viewerToken || "");
      return viewerToken;
    })().finally(() => {
      sessionTokenPromise = null;
    });
    return sessionTokenPromise;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers = new Headers(options.headers || {});
    const v = isRead && attempt === 0 ? getSavedViewerToken() : await ensureToken();
    if (v) headers.set("X-LR-Viewer", v);
    const o = getSavedOwnerToken();
    if (o) headers.set("X-LR-Owner", o);
    const res = await fetch(`${base}${path}`, {
      ...options,
      headers,
      credentials: base === "" ? "same-origin" : "omit",
      mode: base === "" ? "same-origin" : "cors",
    });
    if (res.status === 401 && attempt === 0) {
      viewerToken = "";
      ownerToken = "";
      try {
        localStorage.removeItem(VIEWER_KEY);
        sessionStorage.removeItem(OWNER_KEY);
      } catch {
        // ignore
      }
      continue;
    }
    return res;
  }
  throw new Error("unavailable");
}

export async function mediaUrlForPost(post) {
  if (post.mediaLocalUrl && isTrustedMediaUrl(post.mediaLocalUrl)) return post.mediaLocalUrl;
  const base = await getApiBase();
  if (base !== null) {
    return `${base}/api/media?id=${encodeURIComponent(post.id)}`;
  }
  if (post.mediaRemoteUrl && isTrustedMediaUrl(post.mediaRemoteUrl)) return post.mediaRemoteUrl;
  const cfg = await loadConfig();
  const fallbackBase = isAllowedApiUrl(cfg?.legacyMediaFallbackBase) || DEFAULT_API_BASE;
  return `${fallbackBase}/api/media?id=${encodeURIComponent(post.id)}`;
}

let staticBundlePromise = null;
let archiveBundlePromise = null;

export async function loadStaticBundle() {
  if (staticBundlePromise) return staticBundlePromise;
  staticBundlePromise = (async () => {
    const [charsRes, detailsRes] = await Promise.all([
      fetch("../data/community_characters.json", { cache: "no-cache" }),
      fetch("../data/community_ranger_details.json", { cache: "no-cache" }),
    ]);
    if (!charsRes.ok && !detailsRes.ok) {
      throw new Error("unavailable");
    }
    const chars = charsRes.ok ? await charsRes.json() : { characters: [] };
    const details = detailsRes.ok ? await detailsRes.json() : { units: {} };
    return { chars, details };
  })().catch((err) => {
    staticBundlePromise = null;
    throw err;
  });
  return staticBundlePromise;
}

export async function loadStaticArchive() {
  if (archiveBundlePromise) return archiveBundlePromise;
  archiveBundlePromise = fetch("../data/community_archive_seed.json", { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : { months: {} }))
    .catch(() => ({ months: {} }));
  return archiveBundlePromise;
}

export async function buildStaticBoardState({ month, board, sort = "newest", includeArchive = true }) {
  const [{ chars }, archive] = await Promise.all([
    loadStaticBundle(),
    includeArchive ? loadStaticArchive() : Promise.resolve({ months: {} }),
  ]);
  const list = Array.isArray(chars.characters) ? chars.characters : [];
  const monthSet = new Set();
  for (const c of list) {
    if (c.releaseMonth) monthSet.add(c.releaseMonth);
  }
  const availableMonths = [...monthSet].sort((a, b) => b.localeCompare(a));
  const currentMonth = chars.currentMonth || availableMonths[0] || "2026-12";
  const targetMonth = availableMonths.includes(month) ? month : availableMonths[0] || currentMonth;

  const boards = list
    .filter((c) => c.releaseMonth === targetMonth)
    .map((c) => ({
      id: `${c.releaseMonth}:${c.id}`,
      month: c.releaseMonth,
      character: c.id,
      name: c.name,
      image: c.image,
      nameEn: c.nameEn,
      nameZh: c.nameZh,
      nameTh: c.nameTh,
      grade: c.grade || 9,
      element: c.element || null,
      unitCategoryType: c.unitCategoryType || null,
      pvpRank: c.pvpRank ?? null,
      adoptionRate: c.adoptionRate ?? null,
    }));

  const activeBoard = boards.find((b) => b.id === board) || boards[0] || null;
  const boardId = activeBoard ? activeBoard.id : "";
  const archived = archive.months?.[targetMonth]?.[boardId] || null;
  const rawPosts = archived ? [...(archived.posts || [])] : [];
  if (sort === "likes") {
    rawPosts.sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || (b.likes || 0) - (a.likes || 0) || b.created - a.created);
  } else if (sort === "helpful") {
    rawPosts.sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || (b.helpful || 0) - (a.helpful || 0) || b.created - a.created);
  } else {
    rawPosts.sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || b.created - a.created);
  }

  return {
    staticReadOnly: true,
    me: { id: "static-viewer", name: "", display_name_set: false, role: "user", badges: [] },
    anonymous: true,
    month: targetMonth,
    currentMonth,
    writable: false,
    availableMonths,
    boards,
    board: boardId,
    posts: rawPosts,
    nextCursor: null,
    poll: archived?.poll || [],
    mine: [],
    video: null,
    mediaGroup: null,
    mediaItems: [],
    stats: archived?.stats || { videos: 0, comments: rawPosts.length, todayComments: 0, unread: 0, latestCreated: 0, latestId: null },
    previousSeen: 0,
    viewUntil: Date.now(),
    flags: { commentsEnabled: false, videoUploadEnabled: false, translationEnabled: false, votingEnabled: false, readOnly: true },
  };
}

const VIEWER_KEY = "line-rangers-community-viewer-v1";
const OWNER_KEY = "line-rangers-community-owner-v1";
const SAFE_VIEWER_RE = /^v1\.[a-f0-9-]{36}\.[0-9]{10,}\.[A-Za-z0-9_-]{43}$/;
const SAFE_OWNER_RE = /^o1\.[0-9]{10,}\.[A-Za-z0-9_-]{43}$/;

let cachedConfig = null;
let resolvedApiBase;
let viewerToken = "";
let ownerToken = "";

function isLocalHost() {
  return typeof location !== "undefined" && (location.hostname === "127.0.0.1" || location.hostname === "localhost");
}

function isAllowedApiUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === "https:" && (u.hostname.endsWith(".workers.dev") || u.hostname === "line-rangers-fan.github.io")) {
      return u.origin;
    }
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return u.origin;
    }
  } catch {
    return null;
  }
  return null;
}

export async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  try {
    const res = await fetch("../data/community_config.json", { cache: "no-store" });
    if (res.ok) {
      cachedConfig = await res.json();
      return cachedConfig;
    }
  } catch {
    // ignore
  }
  cachedConfig = { schemaVersion: 2, apiBaseUrl: "", legacyMediaFallbackBase: "https://line-rangers-pvp-community-production.n-yu1791.workers.dev" };
  return cachedConfig;
}

export async function getApiBase() {
  if (resolvedApiBase !== undefined) return resolvedApiBase;
  const qpApi = new URLSearchParams(location.search).get("api");
  const fromQuery = isAllowedApiUrl(qpApi);
  if (fromQuery) {
    resolvedApiBase = fromQuery;
    return resolvedApiBase;
  }
  const cfg = await loadConfig();
  const fromConfig = isAllowedApiUrl(cfg?.apiBaseUrl);
  if (fromConfig) {
    resolvedApiBase = fromConfig;
    return resolvedApiBase;
  }
  resolvedApiBase = isLocalHost() ? "" : null;
  return resolvedApiBase;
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

  async function ensureToken() {
    if (getSavedViewerToken()) return viewerToken;
    const res = await fetch(`${base}/api/session`, { cache: "no-store" });
    if (!res.ok) throw new Error("unavailable");
    const json = await res.json();
    if (SAFE_VIEWER_RE.test(json.viewerToken || "")) {
      viewerToken = json.viewerToken;
      try {
        localStorage.setItem(VIEWER_KEY, viewerToken);
      } catch {
        // ignore
      }
    }
    return viewerToken;
  }

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const headers = new Headers(options.headers || {});
    const v = await ensureToken();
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
      try {
        localStorage.removeItem(VIEWER_KEY);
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
  if (post.mediaLocalUrl) return post.mediaLocalUrl;
  const base = await getApiBase();
  if (base !== null) {
    return `${base}/api/media?id=${encodeURIComponent(post.id)}`;
  }
  if (post.mediaRemoteUrl) return post.mediaRemoteUrl;
  const cfg = await loadConfig();
  return `${cfg.legacyMediaFallbackBase}/api/media?id=${encodeURIComponent(post.id)}`;
}

let staticBundlePromise = null;

export async function loadStaticBundle() {
  if (staticBundlePromise) return staticBundlePromise;
  staticBundlePromise = (async () => {
    const [charsRes, detailsRes, archiveRes] = await Promise.all([
      fetch("../data/community_characters.json", { cache: "no-store" }),
      fetch("../data/community_ranger_details.json", { cache: "no-store" }),
      fetch("../data/community_archive_seed.json", { cache: "no-store" }),
    ]);
    const chars = charsRes.ok ? await charsRes.json() : { characters: [] };
    const details = detailsRes.ok ? await detailsRes.json() : { units: {} };
    const archive = archiveRes.ok ? await archiveRes.json() : { months: {} };
    return { chars, details, archive };
  })();
  return staticBundlePromise;
}

export async function buildStaticBoardState({ month, board, sort = "newest" }) {
  const { chars, archive } = await loadStaticBundle();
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

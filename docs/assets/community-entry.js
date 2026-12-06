// File: docs/assets/community-entry.js
"use strict";

const COMMUNITY_BOARD_ENTRY_CONFIG = Object.freeze({
  defaultState: true,
  state: true,
  url: "./boards/",
  configPath: "./data/community_config.json",
  charactersPath: "./data/community_characters.json",
  archivePath: "./data/community_archive_seed.json",
  allowedImageHost: "rangers.lerico.net",
  maxTopics: 12,
  maxBytes: 512 * 1024,
  timeoutMs: 6000,
});

const COMMUNITY_ENTRY_LANGUAGES = Object.freeze(["ja", "en", "zh", "th"]);
const COMMUNITY_VIEWER_STORAGE_KEY = "line-rangers-community-viewer-v1";
const COMMUNITY_ENTRY_CACHE_KEY = "line-rangers-community-entry-cache-v1";
const DEFAULT_COMMUNITY_API_BASE = "https://line-rangers-pvp-community-v2.n-yu1791.workers.dev";
const COMMUNITY_VIEWER_TOKEN_PATTERN = /^v1\.[a-f0-9-]{36}\.[0-9]{10,}\.[A-Za-z0-9_-]{43}$/;

const COMMUNITY_ENTRY_COPY = {
  ja: {
    title: "新キャラ情報掲示板",
    description: "投票・コメント・写真・動画で、今月の新キャラについて話そう。",
    fallbackNote: (ym) => `今月の新キャラを追加するまで、${ym.slice(0, 4)}年${Number(ym.slice(5, 7))}月の掲示板を表示しています。`,
    newCount: (n) => `NEW ${n}件`,
    videos: (n) => `動画 ${n}本`,
    comments: (n) => `コメント ${n}件`,
    featuredLabel: "注目コメント",
    readMore: "掲示板で見る →",
    openBoard: "掲示板を開く →",
    likes: "いいね",
    helpful: "役に立った",
    pvpRate: (rate) => `採用率 ${rate}%`,
    emptyComments: "新キャラへの最初の感想・評価を投稿してみよう！",
  },
  en: {
    title: "New Character Board",
    description: "Discuss this month's new characters with votes, comments, photos and videos.",
    fallbackNote: (ym) => `Showing the ${ym} board until this month's new characters are released.`,
    newCount: (n) => `NEW ${n}`,
    videos: (n) => `${n} videos`,
    comments: (n) => `${n} comments`,
    featuredLabel: "Featured comment",
    readMore: "View on board →",
    openBoard: "Open Board →",
    likes: "Likes",
    helpful: "Helpful",
    pvpRate: (rate) => `Pick rate ${rate}%`,
    emptyComments: "Be the first to review and vote on this month's new characters!",
  },
  zh: {
    title: "新角色資訊討論區",
    description: "透過投票、留言、照片與影片，一起討論本月新角色！",
    fallbackNote: (ym) => `在新角色公開前，先顯示 ${ym} 的討論區。`,
    newCount: (n) => `NEW ${n}則`,
    videos: (n) => `影片 ${n}部`,
    comments: (n) => `留言 ${n}則`,
    featuredLabel: "精選留言",
    readMore: "前往討論區 →",
    openBoard: "開啟討論區 →",
    likes: "讚",
    helpful: "有幫助",
    pvpRate: (rate) => `採用率 ${rate}%`,
    emptyComments: "成為第一位分享本月新角色評價的玩家吧！",
  },
  th: {
    title: "กระดานข้อมูลตัวละครใหม่",
    description: "พูดคุยเกี่ยวกับตัวละครใหม่เดือนนี้ด้วยโพล ความคิดเห็น รูปภาพ และวิดีโอ",
    fallbackNote: (ym) => `แสดงกระดานของเดือน ${ym} จนกว่าจะเพิ่มตัวละครใหม่ของเดือนนี้`,
    newCount: (n) => `NEW ${n}`,
    videos: (n) => `${n} วิดีโอ`,
    comments: (n) => `${n} ความเห็น`,
    featuredLabel: "ความคิดเห็นเด่น",
    readMore: "ดูในกระดาน →",
    openBoard: "เปิดกระดาน →",
    likes: "ถูกใจ",
    helpful: "มีประโยชน์",
    pvpRate: (rate) => `อัตราใช้ ${rate}%`,
    emptyComments: "มาแชร์ความเห็นและโหวตตัวละครใหม่เดือนนี้คนแรกเลย!",
  },
};

const ALLOWED_COMMUNITY_API_HOSTS = Object.freeze(
  new Set([
    "line-rangers-pvp-community-v2.n-yu1791.workers.dev",
    "line-rangers-pvp-community-production.n-yu1791.workers.dev",
    "line-rangers-fan.github.io",
  ]),
);
const VISIBILITY_REFRESH_COOLDOWN_MS = 60 * 1000;

let communityEntryLanguage = resolveInitialLanguage();
let communityEntryInFlight = null;
let staticEntryPromise = null;
let cachedEntryConfig = null;
let lastRenderedState = null;
let lastVisibilityLoadAt = 0;

function resolveInitialLanguage() {
  let saved = "";
  try {
    saved = localStorage.getItem("line-rangers-language") || "";
  } catch {
    saved = "";
  }
  const param = new URLSearchParams(location.search).get("lang") || "";
  const nav = (navigator.language || "ja").split("-")[0];
  if (COMMUNITY_ENTRY_LANGUAGES.includes(param)) return param;
  if (COMMUNITY_ENTRY_LANGUAGES.includes(saved)) return saved;
  if (COMMUNITY_ENTRY_LANGUAGES.includes(nav)) return nav;
  return "ja";
}

function entryCopy() {
  return COMMUNITY_ENTRY_COPY[communityEntryLanguage] || COMMUNITY_ENTRY_COPY.ja;
}

function topicDisplayName(names) {
  if (!names) return "";
  if (communityEntryLanguage === "zh") return names.nameZh || names.nameEn || names.name;
  if (communityEntryLanguage === "th") return names.nameTh || names.nameEn || names.name;
  if (communityEntryLanguage === "en") return names.nameEn || names.name;
  return names.name || names.nameEn;
}

function safeImageUrl(raw) {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return "";
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && u.hostname === COMMUNITY_BOARD_ENTRY_CONFIG.allowedImageHost) {
      return u.href;
    }
  } catch {
    return "";
  }
  return "";
}

function clipText(text, maxChars = 110) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  const chars = [...clean];
  return chars.length <= maxChars ? clean : `${chars.slice(0, maxChars).join("")}…`;
}

function buildBoardLink({ month, board } = {}) {
  const qs = new URLSearchParams();
  if (month) qs.set("month", month);
  if (board) qs.set("board", board);
  qs.set("lang", communityEntryLanguage);
  return `${COMMUNITY_BOARD_ENTRY_CONFIG.url}?${qs.toString()}`;
}

async function fetchJsonSafe(url, headers = {}, cacheMode = "no-cache") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), COMMUNITY_BOARD_ENTRY_CONFIG.timeoutMs);
  try {
    const res = await fetch(url, { cache: cacheMode, headers, signal: controller.signal });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > COMMUNITY_BOARD_ENTRY_CONFIG.maxBytes) return null;
    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function allowedApiOrigin(raw, { allowLocalOnly = false } = {}) {
  if (!raw || typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return u.origin;
    }
    if (!allowLocalOnly && u.protocol === "https:" && ALLOWED_COMMUNITY_API_HOSTS.has(u.hostname.toLowerCase())) {
      return u.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function getSavedViewer() {
  try {
    const v = localStorage.getItem(COMMUNITY_VIEWER_STORAGE_KEY) || "";
    return COMMUNITY_VIEWER_TOKEN_PATTERN.test(v) ? v : "";
  } catch {
    return "";
  }
}

function saveViewer(tok) {
  if (!COMMUNITY_VIEWER_TOKEN_PATTERN.test(tok || "")) return;
  try {
    localStorage.setItem(COMMUNITY_VIEWER_STORAGE_KEY, tok);
  } catch {
    // ignore
  }
}

function readCachedEntryState() {
  try {
    const raw = localStorage.getItem(COMMUNITY_ENTRY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.topics) && parsed.topics.length ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedEntryState(state) {
  if (!state || !Array.isArray(state.topics) || !state.topics.length) return;
  try {
    localStorage.setItem(COMMUNITY_ENTRY_CACHE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

async function resolveStaticEntryState() {
  if (staticEntryPromise) return staticEntryPromise;
  staticEntryPromise = (async () => {
    const chars = await fetchJsonSafe(COMMUNITY_BOARD_ENTRY_CONFIG.charactersPath, {}, "no-cache");
    const list = Array.isArray(chars?.characters) ? chars.characters : [];
    if (!list.length) return null;

    const months = [...new Set(list.map((c) => c.releaseMonth).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    const currentMonth = chars.currentMonth || months[0];
    const displayMonth = list.some((c) => c.releaseMonth === currentMonth) ? currentMonth : months[0];
    const monthChars = list.filter((c) => c.releaseMonth === displayMonth);

    return {
      month: displayMonth,
      currentMonth,
      isFallbackMonth: displayMonth !== currentMonth,
      unread: 0,
      videos: 0,
      comments: 0,
      featured: null,
      topics: monthChars.slice(0, COMMUNITY_BOARD_ENTRY_CONFIG.maxTopics).map((c) => ({
        id: `${c.releaseMonth}:${c.id}`,
        month: c.releaseMonth,
        character: c.id,
        name: c.name,
        nameEn: c.nameEn,
        nameZh: c.nameZh,
        nameTh: c.nameTh,
        image: c.image,
        adoptionRate: c.adoptionRate ?? null,
      })),
    };
  })().finally(() => {
    staticEntryPromise = null;
  });
  return staticEntryPromise;
}

async function resolveEntryState() {
  const localOrigin = location.hostname === "127.0.0.1" || location.hostname === "localhost" ? "" : null;
  const qpApi = allowedApiOrigin(new URLSearchParams(location.search).get("api"), { allowLocalOnly: true });
  const initialApiBase = qpApi ?? localOrigin ?? DEFAULT_COMMUNITY_API_BASE;

  const headers = {};
  const v = getSavedViewer();
  if (v) headers["X-LR-Viewer"] = v;

  const live = await fetchJsonSafe(`${initialApiBase}/api/activity?public=1`, headers, "default");
  if (live && Array.isArray(live.topics) && live.topics.length) {
    if (live.viewerToken) saveViewer(live.viewerToken);
    const out = {
      month: live.month || live.currentMonth,
      currentMonth: live.currentMonth,
      isFallbackMonth: Boolean(live.isFallbackMonth),
      unread: Number(live.unread || 0),
      videos: Number(live.videos || 0),
      comments: Number(live.comments || 0),
      featured: live.featured || null,
      topics: live.topics.slice(0, COMMUNITY_BOARD_ENTRY_CONFIG.maxTopics),
    };
    writeCachedEntryState(out);
    return out;
  }

  if (!cachedEntryConfig) {
    cachedEntryConfig = await fetchJsonSafe(COMMUNITY_BOARD_ENTRY_CONFIG.configPath, {}, "no-cache");
  }
  const cfgApi = allowedApiOrigin(cachedEntryConfig?.apiBaseUrl);
  if (cfgApi && cfgApi !== initialApiBase) {
    const retryLive = await fetchJsonSafe(`${cfgApi}/api/activity?public=1`, headers, "default");
    if (retryLive && Array.isArray(retryLive.topics) && retryLive.topics.length) {
      if (retryLive.viewerToken) saveViewer(retryLive.viewerToken);
      const out = {
        month: retryLive.month || retryLive.currentMonth,
        currentMonth: retryLive.currentMonth,
        isFallbackMonth: Boolean(retryLive.isFallbackMonth),
        unread: Number(retryLive.unread || 0),
        videos: Number(retryLive.videos || 0),
        comments: Number(retryLive.comments || 0),
        featured: retryLive.featured || null,
        topics: retryLive.topics.slice(0, COMMUNITY_BOARD_ENTRY_CONFIG.maxTopics),
      };
      writeCachedEntryState(out);
      return out;
    }
  }

  // Static fallback directly from auto-updated docs/data/community_characters.json
  const staticState = await resolveStaticEntryState();
  if (!staticState) return null;
  const archive = await fetchJsonSafe(COMMUNITY_BOARD_ENTRY_CONFIG.archivePath, {}, "no-cache");
  const monthArch = archive?.months?.[staticState.month];
  if (monthArch) {
    for (const [boardId, bobj] of Object.entries(monthArch)) {
      staticState.videos += Number(bobj.stats?.videos || 0);
      staticState.comments += Number(bobj.stats?.comments || 0);
      for (const p of bobj.posts || []) {
        const score = (p.likes || 0) * 2 + (p.helpful || 0) * 3;
        if (p.body && (!staticState.featured || score > staticState.featured._score)) {
          staticState.featured = {
            id: p.id,
            board: boardId,
            body: p.body,
            likes: p.likes || 0,
            helpful: p.helpful || 0,
            _score: score,
          };
        }
      }
    }
  }
  return staticState;
}

function renderEntryWidget(state) {
  const slot = document.getElementById("community-board-entry-slot");
  if (!slot) return;
  if (!COMMUNITY_BOARD_ENTRY_CONFIG.state || !state || !state.topics?.length) {
    slot.hidden = true;
    slot.replaceChildren();
    return;
  }

  const copy = entryCopy();
  const card = document.createElement("section");
  card.className = "community-board-entry-card";

  // Heading
  const heading = document.createElement("div");
  heading.className = "community-board-entry-heading";
  const marker = document.createElement("span");
  marker.className = "community-board-entry-marker";
  marker.setAttribute("aria-hidden", "true");
  marker.textContent = "●";
  heading.appendChild(marker);

  const headingText = document.createElement("div");
  headingText.className = "community-board-entry-heading-text";

  const titleRow = document.createElement("div");
  titleRow.className = "community-board-entry-title-row";
  const h2 = document.createElement("h2");
  h2.className = "community-board-entry-title";
  h2.textContent = copy.title;
  titleRow.appendChild(h2);

  const stats = document.createElement("div");
  stats.className = "community-board-entry-stats";
  [
    ["community-board-entry-stat community-board-entry-stat-unread", copy.newCount(state.unread)],
    ["community-board-entry-stat", copy.videos(state.videos)],
    ["community-board-entry-stat", copy.comments(state.comments)],
  ].forEach(([cls, label]) => {
    const s = document.createElement("span");
    s.className = cls;
    s.textContent = label;
    stats.appendChild(s);
  });
  titleRow.appendChild(stats);
  headingText.appendChild(titleRow);

  const desc = document.createElement("p");
  desc.className = "community-board-entry-description";
  desc.textContent = copy.description;
  headingText.appendChild(desc);

  if (state.isFallbackMonth && state.month) {
    const note = document.createElement("p");
    note.className = "community-board-entry-note";
    note.textContent = copy.fallbackNote(state.month);
    headingText.appendChild(note);
  }

  heading.appendChild(headingText);
  card.appendChild(heading);

  // Character list
  const charList = document.createElement("div");
  charList.className = "community-board-entry-character-list";
  for (const topic of state.topics.slice(0, 4)) {
    const imgHref = safeImageUrl(topic.image);
    const link = document.createElement("a");
    link.className = "community-board-entry-character";
    link.href = buildBoardLink({ month: topic.month, board: topic.id });

    if (imgHref) {
      const img = document.createElement("img");
      img.className = "community-board-entry-character-image";
      img.src = imgHref;
      img.alt = topicDisplayName(topic);
      img.width = 76;
      img.height = 76;
      img.loading = "lazy";
      link.appendChild(img);
    }

    const metaWrap = document.createElement("div");
    metaWrap.className = "community-board-entry-character-copy";
    if (topic.adoptionRate !== null && topic.adoptionRate !== undefined) {
      const badge = document.createElement("span");
      badge.className = "community-board-entry-character-badge";
      badge.textContent = copy.pvpRate(topic.adoptionRate);
      metaWrap.appendChild(badge);
    }
    const nameEl = document.createElement("strong");
    nameEl.className = "community-board-entry-character-name";
    nameEl.textContent = topicDisplayName(topic);
    metaWrap.appendChild(nameEl);
    link.appendChild(metaWrap);
    charList.appendChild(link);
  }
  card.appendChild(charList);

  // Featured comment or invite prompt
  if (state.featured) {
    const feat = document.createElement("a");
    feat.className = "community-board-entry-featured";
    feat.href = buildBoardLink({ month: state.month, board: state.featured.board });

    const fHead = document.createElement("div");
    fHead.className = "community-board-entry-featured-heading";
    const fLabel = document.createElement("strong");
    fLabel.className = "community-board-entry-featured-label";
    fLabel.textContent = copy.featuredLabel;
    fHead.appendChild(fLabel);
    feat.appendChild(fHead);

    const fText = document.createElement("p");
    fText.className = "community-board-entry-featured-text";
    fText.textContent = clipText(state.featured.body);
    feat.appendChild(fText);

    const fReact = document.createElement("div");
    fReact.className = "community-board-entry-featured-reactions";
    const likesEl = document.createElement("span");
    likesEl.textContent = `♥ ${state.featured.likes}`;
    const helpfulEl = document.createElement("span");
    helpfulEl.textContent = `👍 ${copy.helpful} ${state.featured.helpful}`;
    const moreEl = document.createElement("span");
    moreEl.className = "community-board-entry-featured-more";
    moreEl.textContent = copy.readMore;
    fReact.append(likesEl, helpfulEl, moreEl);
    feat.appendChild(fReact);
    card.appendChild(feat);
  } else {
    const emptyPrompt = document.createElement("p");
    emptyPrompt.className = "community-board-entry-description";
    emptyPrompt.textContent = copy.emptyComments;
    card.appendChild(emptyPrompt);
  }

  // Open board CTA button
  const btn = document.createElement("a");
  btn.className = "community-board-entry-button";
  btn.href = buildBoardLink({ month: state.month, board: state.topics[0]?.id });
  btn.textContent = copy.openBoard;
  card.appendChild(btn);

  slot.replaceChildren(card);
  slot.hidden = false;
}

async function loadCommunityActivity() {
  if (communityEntryInFlight) return communityEntryInFlight;
  const cached = !lastRenderedState ? readCachedEntryState() : null;
  if (cached) {
    lastRenderedState = cached;
    renderEntryWidget(cached);
  } else if (!lastRenderedState) {
    void resolveStaticEntryState().then((staticPreview) => {
      if (staticPreview && !lastRenderedState) {
        lastRenderedState = staticPreview;
        renderEntryWidget(staticPreview);
      }
    });
  }
  communityEntryInFlight = (async () => {
    const state = await resolveEntryState();
    if (state) {
      lastRenderedState = state;
      renderEntryWidget(state);
    }
  })().finally(() => {
    communityEntryInFlight = null;
  });
  return communityEntryInFlight;
}

document.querySelectorAll(".language-switcher button[data-language]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const lang = btn.getAttribute("data-language") || "";
    if (COMMUNITY_ENTRY_LANGUAGES.includes(lang)) {
      communityEntryLanguage = lang;
      if (lastRenderedState) renderEntryWidget(lastRenderedState);
    }
  });
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) void loadCommunityActivity();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    const now = Date.now();
    if (now - lastVisibilityLoadAt >= VISIBILITY_REFRESH_COOLDOWN_MS) {
      lastVisibilityLoadAt = now;
      void loadCommunityActivity();
    }
  }
});

void loadCommunityActivity();

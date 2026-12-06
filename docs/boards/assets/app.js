import {
  apiFetch,
  buildStaticBoardState,
  getApiBase,
  loadStaticBundle,
  mediaUrlForPost,
  readCachedBoardSnapshot,
  saveOwnerToken,
  saveViewerToken,
  writeCachedBoardSnapshot,
} from "./api.js";
import { errorText, LANGUAGE_LABELS, LANGUAGES, localizedCharName, OWNER_DISPLAY_NAME, t } from "./i18n.js";

const DISPLAY_NAME_KEY = "line-rangers-display-name";
const LANG_KEY = "line-rangers-language";
const VIDEO_PART_SIZE = 5 * 1024 * 1024;
const MAX_IMAGE_SIZE = 12 * 1024 * 1024;
const MAX_VIDEO_SIZE = 200 * 1024 * 1024;

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "className") node.className = String(v);
    else if (k === "textContent") node.textContent = String(v);
    else if (k === "disabled" || k === "hidden" || k === "controls" || k === "playsInline" || k === "allowFullScreen") {
      node[k] = Boolean(v);
    } else if (k.startsWith("on") && typeof v === "function") {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, "");
    } else {
      node.setAttribute(k, String(v));
    }
  }
  const arr = Array.isArray(children) ? children : [children];
  for (const child of arr) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
  return node;
}

function parseYoutubeId(input) {
  if (!input || typeof input !== "string") return null;
  const trimmed = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (host === "youtu.be") {
      const id = u.pathname.replace(/^\/+/, "").split("/")[0];
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    }
    if (host.endsWith("youtube.com") || host === "www.youtube-nocookie.com") {
      if (u.pathname === "/watch") {
        const id = u.searchParams.get("v") || "";
        return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
      }
      const m = /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})/.exec(u.pathname);
      if (m) return m[1];
    }
  } catch {
    return null;
  }
  return null;
}

const initialParams = new URLSearchParams(location.search);
let savedLang = "";
try {
  savedLang = localStorage.getItem(LANG_KEY) || "";
} catch {
  savedLang = "";
}
const browserLang = (navigator.language || "ja").split("-")[0];

const state = {
  lang: LANGUAGES.includes(initialParams.get("lang"))
    ? initialParams.get("lang")
    : LANGUAGES.includes(savedLang)
      ? savedLang
      : LANGUAGES.includes(browserLang)
        ? browserLang
        : "ja",
  month: initialParams.get("month") || "",
  board: initialParams.get("board") || "",
  sort: "newest",
  offset: 0,
  cursor: null,
  cursorStack: [],
  loading: true,
  error: "",
  toast: "",
  data: null,
  rangerInfo: new Map(),
  repliesMap: new Map(),
  repliesLoading: new Set(),
  draft: "",
  postType: "text",
  youtubeUrl: "",
  selectedFiles: [],
  replyTo: null,
  uploadStatus: "",
  sending: false,
  profileOpen: false,
  profileDraft: "",
  ownerOpen: false,
  ownerDraft: "",
  adminOpen: false,
  adminData: null,
  lightbox: null,
  pendingConfirm: null,
  newPostsCount: 0,
  online: typeof navigator === "undefined" || navigator.onLine,
};

const SAFE_YT_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function isSafeLericoUrl(raw) {
  if (typeof raw !== "string" || !raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && u.hostname === "rangers.lerico.net";
  } catch {
    return false;
  }
}

let pollTimer = null;
let toastTimer = null;
let renderScheduled = false;

function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    renderScheduled = false;
    render();
  });
}

function renderToastBar() {
  const host = document.getElementById("board-toast-root");
  if (!host) return;
  if (!state.toast) {
    host.replaceChildren();
    return;
  }
  const txt = t(state.lang);
  host.replaceChildren(
    el("div", { className: "toast", role: "status", "aria-live": "polite" }, [
      el("span", { textContent: state.toast }),
      el("button", {
        type: "button",
        className: "btn btn-ghost",
        "aria-label": txt.close || "Close",
        textContent: "×",
        onClick: () => {
          state.toast = "";
          renderToastBar();
        },
      }),
    ]),
  );
}

function updateNewPostsBanner() {
  const slot = document.getElementById("board-new-banner");
  if (!slot) return;
  if (state.newPostsCount <= 0) {
    slot.replaceChildren();
    return;
  }
  const txt = t(state.lang);
  slot.replaceChildren(
    el("button", {
      type: "button",
      className: "btn btn-outline",
      textContent: txt.newComments.replace("{count}", String(state.newPostsCount)),
      onClick: () => void loadBoard(),
    }),
  );
}

function showToast(msg) {
  state.toast = msg;
  if (toastTimer) {
    clearTimeout(toastTimer);
    toastTimer = null;
  }
  renderToastBar();
  if (msg) {
    toastTimer = setTimeout(() => {
      if (state.toast === msg) {
        state.toast = "";
        renderToastBar();
      }
      toastTimer = null;
    }, 5000);
  }
}

function updateUrl() {
  const qs = new URLSearchParams();
  if (state.month) qs.set("month", state.month);
  if (state.board) qs.set("board", state.board);
  if (state.lang) qs.set("lang", state.lang);
  try {
    history.replaceState(null, "", `${location.pathname}?${qs.toString()}`);
  } catch {
    // ignore
  }
}

function draftStorageKey() {
  const b = state.data?.board || state.board || "default";
  const r = state.replyTo?.id || "root";
  return `line-rangers-community-draft:${b}:${r}`;
}

function loadDraftForContext() {
  try {
    state.draft = localStorage.getItem(draftStorageKey()) || "";
  } catch {
    state.draft = "";
  }
}

function saveDraft(text) {
  state.draft = text;
  try {
    const key = draftStorageKey();
    if (text) localStorage.setItem(key, text);
    else localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

async function fetchRangerSkills(unitCode) {
  const key = `${unitCode}:${state.lang}`;
  if (state.rangerInfo.has(key)) return;
  try {
    const { details } = await loadStaticBundle();
    const info = details?.units?.[unitCode]?.languages?.[state.lang];
    if (info) {
      state.rangerInfo.set(key, info);
      scheduleRender();
      return;
    }
  } catch {
    // fallback to live API
  }
  try {
    const base = await getApiBase();
    if (base !== null) {
      const res = await apiFetch(`/api/ranger-info?unit=${encodeURIComponent(unitCode)}&lang=${state.lang}`);
      if (res.ok) {
        state.rangerInfo.set(key, await res.json());
        scheduleRender();
      }
    }
  } catch {
    // ignore
  }
}

let activeLoadSeq = 0;

async function loadBoard({ switchView = false } = {}) {
  const reqSeq = ++activeLoadSeq;
  state.error = "";
  state.newPostsCount = 0;

  const cached = !state.data || switchView ? readCachedBoardSnapshot(state.month, state.board) : null;
  if (cached && cached.month === (state.month || cached.month)) {
    state.data = cached;
    state.month = cached.month;
    state.board = cached.board;
    state.loading = false;
    const cachedMeta = cached.boards?.find((b) => b.id === cached.board);
    if (cachedMeta) void fetchRangerSkills(cachedMeta.character);
    render();
  } else if (switchView && state.data) {
    const sameMonth = !state.month || state.month === state.data.month;
    if (sameMonth && state.board) {
      state.data = { ...state.data, board: state.board, posts: [], poll: [], loadingPosts: true };
      const swMeta = state.data.boards?.find((b) => b.id === state.board);
      if (swMeta) void fetchRangerSkills(swMeta.character);
      render();
    } else {
      void buildStaticBoardState({
        month: state.month,
        board: state.board,
        sort: state.sort,
        includeArchive: false,
      })
        .then((preview) => {
          if (reqSeq !== activeLoadSeq) return;
          state.data = { ...preview, staticReadOnly: false, loadingPosts: true };
          state.month = preview.month;
          state.board = preview.board;
          state.loading = false;
          const pMeta = preview.boards?.find((b) => b.id === preview.board);
          if (pMeta) void fetchRangerSkills(pMeta.character);
          render();
        })
        .catch(() => {});
    }
  } else if (!state.data) {
    state.loading = true;
    render();
    void buildStaticBoardState({
      month: state.month,
      board: state.board,
      sort: state.sort,
      includeArchive: false,
    })
      .then((preview) => {
        if (reqSeq !== activeLoadSeq || state.data) return;
        state.data = { ...preview, staticReadOnly: false, loadingPosts: true };
        state.loading = false;
        const pMeta = preview.boards?.find((b) => b.id === preview.board);
        if (pMeta) void fetchRangerSkills(pMeta.character);
        render();
      })
      .catch(() => {});
  }

  try {
    const base = await getApiBase();
    let payload;
    if (base === null) {
      payload = await buildStaticBoardState({
        month: state.month,
        board: state.board,
        sort: state.sort,
      });
    } else {
      const qs = new URLSearchParams({ sort: state.sort, offset: String(state.offset) });
      if (state.month) qs.set("month", state.month);
      if (state.board) qs.set("board", state.board);
      if (state.cursor) qs.set("cursor", state.cursor);
      const res = await apiFetch(`/api/board?${qs.toString()}`);
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "unavailable");
      }
      payload = await res.json();
    }
    if (reqSeq !== activeLoadSeq) return;
    if (payload.viewerToken) saveViewerToken(payload.viewerToken);

    state.data = payload;
    state.month = payload.month;
    state.board = payload.board;
    if (base !== null && state.sort === "newest" && !state.cursor && state.offset === 0) {
      writeCachedBoardSnapshot(state.month, state.board, payload);
    }
    updateUrl();
    loadDraftForContext();

    const activeMeta = payload.boards.find((b) => b.id === payload.board);
    if (activeMeta) {
      void fetchRangerSkills(activeMeta.character);
    }

    if (base !== null && payload.board && payload.viewUntil !== undefined && payload.stats?.latestCreated > (payload.previousSeen || 0)) {
      void apiFetch("/api/board", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "seen", month: payload.month, until: payload.viewUntil }),
      }).catch(() => {});
    }

    // Bootstrap stored display name asynchronously without blocking first paint
    if (base !== null && payload.anonymous && !payload.me?.display_name_set) {
      let savedName = "";
      try {
        savedName = (localStorage.getItem(DISPLAY_NAME_KEY) || "").trim();
      } catch {
        savedName = "";
      }
      if (savedName) {
        void apiFetch("/api/board", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "profile", name: savedName }),
        })
          .then((pRes) => (pRes.ok ? pRes.json() : null))
          .then((pj) => {
            if (pj?.me && state.data === payload) {
              payload.me = pj.me;
              scheduleRender();
            }
          })
          .catch(() => {});
      }
    }
  } catch (err) {
    if (reqSeq !== activeLoadSeq) return;
    // Fallback cleanly to static GitHub Pages bundle on backend outage
    try {
      const staticPayload = await buildStaticBoardState({
        month: state.month,
        board: state.board,
        sort: state.sort,
      });
      if (reqSeq !== activeLoadSeq) return;
      state.data = staticPayload;
      state.month = staticPayload.month;
      state.board = staticPayload.board;
      const activeMeta = staticPayload.boards.find((b) => b.id === staticPayload.board);
      if (activeMeta) void fetchRangerSkills(activeMeta.character);
    } catch {
      if (reqSeq !== activeLoadSeq) return;
      state.error = err?.message || "unavailable";
    }
  } finally {
    if (reqSeq === activeLoadSeq) {
      state.loading = false;
      render();
    }
  }
}

async function apiAction(payload) {
  const res = await apiFetch("/api/board", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "unavailable");
  return json;
}

function requireProfileOrOpenModal() {
  if (!state.data?.me?.display_name_set && state.data?.me?.role !== "owner") {
    state.profileOpen = true;
    render();
    return false;
  }
  return true;
}

async function handleSaveProfile(nameInput) {
  const clean = nameInput.trim();
  if (!clean) return;
  try {
    const res = await apiAction({ action: "profile", name: clean });
    if (res.me && state.data) state.data.me = res.me;
    try {
      localStorage.setItem(DISPLAY_NAME_KEY, clean);
    } catch {
      // ignore
    }
    state.profileOpen = false;
    showToast(t(state.lang).saved);
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function handleVote(pollKey, choice) {
  if (state.data?.staticReadOnly || !state.data?.writable) return;
  if (!requireProfileOrOpenModal()) return;
  try {
    await apiAction({ action: "vote", board: state.board, poll: pollKey, choice });
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function uploadSingleImage(file, body, groupId, requestId) {
  const form = new FormData();
  form.set("board", state.board);
  form.set("body", body);
  if (requestId) form.set("request", requestId);
  if (groupId) form.set("group", groupId);
  form.set("file", file);
  const res = await apiFetch("/api/upload", { method: "PUT", body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "invalid_media");
  return json.id;
}

async function uploadChunkedVideo(file, body, groupId, requestId) {
  const txt = t(state.lang);
  state.uploadStatus = `${txt.uploadPreparing} (${file.name})`;
  render();
  const sRes = await apiFetch("/api/upload/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      board: state.board,
      body,
      group: groupId,
      request: requestId,
      name: file.name,
      type: file.type,
      size: file.size,
    }),
  });
  const sJson = await sRes.json().catch(() => ({}));
  if (!sRes.ok) throw new Error(sJson.error || "invalid_media");
  if (sJson.status === "completed") return sJson.id;

  const partSize = sJson.partSize || VIDEO_PART_SIZE;
  const doneParts = new Set(sJson.uploadedParts || []);
  for (let part = 1; part <= sJson.parts; part += 1) {
    if (doneParts.has(part)) continue;
    const start = (part - 1) * partSize;
    const slice = file.slice(start, Math.min(start + partSize, file.size));
    const pct = Math.round(((part - 1) / sJson.parts) * 100);
    state.uploadStatus = `${txt.uploading} ${pct}% (${file.name})`;
    render();
    const pRes = await apiFetch(`/api/upload/part?id=${encodeURIComponent(sJson.id)}&part=${part}`, {
      method: "PUT",
      headers: { "Content-Type": "application/octet-stream" },
      body: slice,
    });
    if (!pRes.ok) throw new Error("upload_incomplete");
  }

  state.uploadStatus = `${txt.uploadFinalizing} (${file.name})`;
  render();
  const cRes = await apiFetch("/api/upload/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: sJson.id }),
  });
  const cJson = await cRes.json().catch(() => ({}));
  if (!cRes.ok) throw new Error(cJson.error || "unavailable");
  return cJson.id;
}

async function handleSubmitPost() {
  if (state.sending || !state.data?.writable) return;
  if (!requireProfileOrOpenModal()) return;
  const txt = t(state.lang);
  const body = state.draft.trim();
  const replyParent = state.replyTo?.id || null;

  if (!replyParent && state.postType === "media" && state.selectedFiles.length) {
    state.sending = true;
    render();
    try {
      const files = [...state.selectedFiles];
      const groupId = files.length > 1 ? crypto.randomUUID() : null;
      for (const file of files) {
        const reqId = crypto.randomUUID();
        if (file.type.startsWith("video/")) {
          await uploadChunkedVideo(file, body, groupId, reqId);
        } else {
          await uploadSingleImage(file, body, groupId, reqId);
        }
        state.selectedFiles = state.selectedFiles.filter((f) => f !== file);
      }
      state.selectedFiles = [];
      state.postType = "text";
      state.uploadStatus = "";
      saveDraft("");
      showToast(txt.saved);
      await loadBoard();
    } catch (err) {
      state.uploadStatus = "";
      showToast(errorText(err.message, state.lang));
    } finally {
      state.sending = false;
      render();
    }
    return;
  }

  const yt = !replyParent && state.postType === "youtube" ? state.youtubeUrl.trim() : "";
  if (!body && !yt) return;
  if (yt && !parseYoutubeId(yt)) {
    showToast(errorText("invalid_video", state.lang));
    return;
  }

  state.sending = true;
  render();
  try {
    await apiAction({
      action: "post",
      board: state.board,
      parent: replyParent,
      body,
      youtubeUrl: yt || undefined,
      request: crypto.randomUUID(),
    });
    saveDraft("");
    state.youtubeUrl = "";
    state.postType = "text";
    if (replyParent) {
      await fetchReplies(replyParent, true);
      state.replyTo = null;
    }
    showToast(txt.saved);
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  } finally {
    state.sending = false;
    render();
  }
}

async function fetchReplies(postId, force = false) {
  if (state.repliesMap.has(postId) && !force) {
    state.repliesMap.delete(postId);
    render();
    return;
  }
  const base = await getApiBase();
  if (base === null) {
    const found = (state.data?.posts || []).find((p) => p.id === postId);
    if (found?.replyItems) state.repliesMap.set(postId, found.replyItems);
    render();
    return;
  }
  const reqBoard = state.board;
  state.repliesLoading.add(postId);
  render();
  try {
    const res = await apiFetch(`/api/board?replies=${encodeURIComponent(postId)}`);
    if (res.ok && state.board === reqBoard) {
      const json = await res.json();
      state.repliesMap.set(postId, json.posts || []);
    }
  } finally {
    state.repliesLoading.delete(postId);
    if (state.board === reqBoard) render();
  }
}

async function toggleReaction(post, kind) {
  if (state.data?.staticReadOnly || !state.data?.writable) return;
  if (!requireProfileOrOpenModal()) return;
  try {
    if (kind === "like") {
      await apiAction({ action: "like", post: post.id, liked: !post.liked });
    } else if (kind === "helpful") {
      await apiAction({ action: "helpful", post: post.id, selected: !post.helped });
    } else if (kind === "report") {
      await apiAction({ action: "report", post: post.id });
      showToast(t(state.lang).reportReceived);
      return;
    }
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function handleOwnerLogin(passcode) {
  try {
    const res = await apiFetch("/api/owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: passcode }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "forbidden");
    if (json.ownerToken) saveOwnerToken(json.ownerToken);
    state.ownerOpen = false;
    showToast(t(state.lang).saved);
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function loadAdminPanel() {
  if (state.adminOpen) {
    state.adminOpen = false;
    render();
    return;
  }
  try {
    const res = await apiFetch("/api/board?admin=1");
    if (!res.ok) throw new Error("forbidden");
    state.adminData = await res.json();
    state.adminOpen = true;
    render();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function runModeration(op, target) {
  try {
    await apiAction({ action: "moderate", operation: op, target });
    state.pendingConfirm = null;
    if (state.adminOpen) {
      const res = await apiFetch("/api/board?admin=1");
      if (res.ok) state.adminData = await res.json();
    }
    await loadBoard();
    showToast(t(state.lang).saved);
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function toggleFlag(name, nextEnabled) {
  try {
    await apiAction({ action: "feature_flag", name, enabled: nextEnabled });
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

async function toggleBadge(userId, badge, nextEnabled) {
  try {
    await apiAction({ action: "badge", target: userId, badge, enabled: nextEnabled });
    const res = await apiFetch("/api/board?admin=1");
    if (res.ok) state.adminData = await res.json();
    await loadBoard();
  } catch (err) {
    showToast(errorText(err.message, state.lang));
  }
}

function renderSkillsSection(activeMeta, txt) {
  const key = `${activeMeta.character}:${state.lang}`;
  const info = state.rangerInfo.get(key);
  const titleName = localizedCharName(activeMeta, state.lang);

  const section = el("section", { className: "board-skills" }, [
    el("h2", { textContent: `${titleName} · ${txt.skillsTitle}` }),
  ]);

  if (!info) {
    section.appendChild(el("p", { className: "scroll-hint", textContent: txt.skillsLoading }));
    return section;
  }

  if (info.stats) {
    const statsStrip = el("div", { className: "char-detail-strip" }, [
      el("dl", { className: "char-stats-list" }, [
        el("div", {}, [el("dt", { textContent: txt.element }), el("dd", { textContent: info.stats.element })]),
        el("div", {}, [el("dt", { textContent: txt.mineral }), el("dd", { textContent: info.stats.mineral })]),
        el("div", {}, [el("dt", { textContent: txt.type }), el("dd", { textContent: info.stats.type })]),
        el("div", {}, [
          el("dt", { textContent: txt.attackDistance }),
          el("dd", { textContent: `${info.stats.attackRange ?? "-"}${txt.bytesPt}` }),
        ]),
      ]),
      isSafeLericoUrl(info.sourceUrl)
        ? el("a", {
            className: "char-source-link",
            href: info.sourceUrl,
            target: "_blank",
            rel: "noopener noreferrer",
            textContent: `${txt.source} ↗`,
          })
        : null,
    ]);
    section.appendChild(statsStrip);
  }

  if (info.skills?.length > 1) {
    section.appendChild(el("p", { className: "scroll-hint", textContent: txt.scrollHint }));
  }

  const scroller = el("div", { className: "skill-scroller" });
  for (const sk of info.skills || []) {
    const headChildren = [];
    if (sk.iconUrl && isSafeLericoUrl(sk.iconUrl)) {
      headChildren.push(
        el("img", {
          src: sk.iconUrl,
          alt: "",
          width: 40,
          height: 40,
          loading: "lazy",
        }),
      );
    }
    headChildren.push(el("h3", { textContent: sk.name }));

    const card = el("article", { className: "skill-card" }, [
      el("div", { className: "skill-head" }, headChildren),
      sk.description ? el("p", { className: "skill-desc", textContent: sk.description }) : null,
      sk.details
        ? el("div", { className: "skill-meta" }, [
            el("span", {}, [`${txt.probability} `, el("strong", { textContent: `${sk.details.probability}%` })]),
            el("span", {}, [`${txt.cooldown} `, el("strong", { textContent: `${sk.details.cooldownSeconds}${txt.secondsUnit}` })]),
          ])
        : null,
    ]);

    if (sk.details?.rows?.length) {
      const table = el("div", { className: "skill-table" }, [
        el("div", { className: "skill-row head" }, [
          el("span", { textContent: txt.effect }),
          el("span", { textContent: txt.area }),
          el("span", { textContent: txt.factor }),
          el("span", { textContent: txt.duration }),
        ]),
        ...sk.details.rows.map((r) =>
          el("div", { className: "skill-row" }, [
            el("span", { textContent: r.effect }),
            el("span", { textContent: r.area ? `${r.area}${txt.bytesPt}` : "—" }),
            el("span", { textContent: r.factor || "—" }),
            el("span", { textContent: r.durationSeconds ? `${r.durationSeconds}${txt.secondsUnit}` : "—" }),
          ]),
        ),
      ]);
      card.appendChild(table);
    }
    scroller.appendChild(card);
  }
  section.appendChild(scroller);
  return section;
}

function renderMediaBlock(post, txt) {
  if (!post.video && !post.mediaType) return null;
  const wrap = el("div", { className: "post-media" });

  if (post.video && SAFE_YT_ID_RE.test(String(post.video))) {
    const player = el("div", { className: "player" }, [
      el("iframe", {
        src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(post.video)}`,
        title: "YouTube video",
        allow: "encrypted-media; picture-in-picture; fullscreen",
        referrerpolicy: "strict-origin-when-cross-origin",
        allowFullScreen: true,
      }),
    ]);
    wrap.appendChild(player);
    return wrap;
  }

  if (post.mediaType?.startsWith("image/")) {
    const img = el("img", {
      className: "media-image",
      alt: post.mediaName || txt.mediaAltFallback,
      loading: "lazy",
    });
    const imgBtn = el(
      "button",
      {
        type: "button",
        className: "media-image-btn",
        "aria-label": txt.openImage || post.mediaName || txt.mediaAltFallback,
      },
      [img],
    );
    void mediaUrlForPost(post).then((src) => {
      img.src = src;
      imgBtn.addEventListener("click", () => {
        state.lightbox = { src, alt: img.alt };
        render();
      });
    });
    wrap.appendChild(imgBtn);
    return wrap;
  }

  if (post.mediaType?.startsWith("video/")) {
    const player = el("div", { className: "player" });
    const vid = el("video", {
      controls: true,
      playsInline: true,
      preload: "metadata",
    });
    void mediaUrlForPost(post).then((src) => {
      vid.src = src;
    });
    player.appendChild(vid);
    wrap.appendChild(player);
    return wrap;
  }

  return null;
}

function renderPostCard(post, txt, data, isReply = false) {
  const authorName = post.role === "owner" ? OWNER_DISPLAY_NAME : post.name || txt.anonymousUser;
  const isMod = data.me?.role === "owner" || data.me?.role === "moderator";
  const writable = data.writable && !data.staticReadOnly;
  const flags = data.flags || {};
  const canInteract = writable && !flags.readOnly && flags.commentsEnabled;

  const badgeNodes = (post.badges || [])
    .filter((b) => b === "video_contributor" || b === "helpful_contributor")
    .map((b) =>
      el("span", {
        className: "badge-chip",
        textContent: b === "video_contributor" ? txt.videoContributor : txt.helpfulContributor,
      }),
    );

  const timeStr = new Date(post.created).toLocaleString(state.lang, {
    timeZone: "Asia/Tokyo",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const article = el("article", { className: isReply ? "reply-card" : "post-card" }, [
    !isReply && post.pinned ? el("div", { className: "pinned-tag", textContent: `📌 ${txt.pin}` }) : null,
    el("div", { className: "post-meta" }, [
      el("span", { className: "avatar", textContent: [...authorName][0] || "?" }),
      el("div", { className: "post-author-line" }, [
        el("strong", { textContent: authorName }),
        post.role === "owner" ? el("span", { className: "role-chip", textContent: txt.owner }) : null,
        post.role === "moderator" ? el("span", { className: "role-chip", textContent: txt.moderator }) : null,
        ...badgeNodes,
        el("time", { textContent: `${timeStr} JST` }),
      ]),
    ]),
    post.body ? el("p", { className: "post-body", textContent: post.body }) : null,
    renderMediaBlock(post, txt),
    el("div", { className: "post-actions" }, [
      el("button", {
        type: "button",
        className: `btn btn-ghost ${post.liked ? "is-liked" : ""}`,
        disabled: !canInteract,
        textContent: `♥ ${post.likes || 0}`,
        onClick: () => void toggleReaction(post, "like"),
      }),
      el("button", {
        type: "button",
        className: `btn btn-ghost ${post.helped ? "is-helpful" : ""}`,
        disabled: !canInteract,
        textContent: `👍 ${txt.helpful} ${post.helpful || 0}`,
        onClick: () => void toggleReaction(post, "helpful"),
      }),
      !isReply && canInteract
        ? el("button", {
            type: "button",
            className: "btn btn-ghost",
            textContent: `💬 ${txt.reply}`,
            onClick: () => {
              state.replyTo = post;
              loadDraftForContext();
              render();
              document.querySelector(".composer textarea")?.focus();
            },
          })
        : null,
      !isReply && post.replies > 0
        ? el("button", {
            type: "button",
            className: "btn btn-ghost",
            disabled: state.repliesLoading.has(post.id),
            textContent: state.repliesMap.has(post.id)
              ? txt.closeReplies
              : txt.showReplies.replace("{count}", String(post.replies)),
            onClick: () => void fetchReplies(post.id),
          })
        : null,
      !post.mine && !data.staticReadOnly && data.writable
        ? el("button", {
            type: "button",
            className: "btn btn-ghost",
            textContent: `⚑ ${txt.report}`,
            onClick: () => void toggleReaction(post, "report"),
          })
        : null,
    ]),
  ]);

  if (!data.staticReadOnly && (post.mine || isMod)) {
    const modBtns = [];
    if (isMod && !isReply) {
      modBtns.push(
        el("button", {
          type: "button",
          className: "btn btn-ghost",
          textContent: post.pinned ? txt.unpin : txt.pinAction,
          onClick: () => {
            state.pendingConfirm = { operation: post.pinned ? "unpin" : "pin", target: post.id };
            render();
          },
        }),
      );
    }
    if (isMod) {
      modBtns.push(
        el("button", {
          type: "button",
          className: "btn btn-ghost",
          textContent: txt.hide,
          onClick: () => {
            state.pendingConfirm = { operation: "hide", target: post.id };
            render();
          },
        }),
      );
    }
    if (post.mine || isMod) {
      modBtns.push(
        el("button", {
          type: "button",
          className: "btn btn-ghost",
          textContent: txt.deleted,
          onClick: () => {
            state.pendingConfirm = { operation: "delete", target: post.id };
            render();
          },
        }),
      );
    }
    article.appendChild(el("div", { className: "mod-actions" }, modBtns));
  }

  if (!isReply && state.repliesMap.has(post.id)) {
    const replies = state.repliesMap.get(post.id) || [];
    article.appendChild(
      el(
        "div",
        { className: "reply-list" },
        replies.map((r) => renderPostCard(r, txt, data, true)),
      ),
    );
  }
  return article;
}

function pollPct(pollRows, pollKey, choice) {
  const rows = pollRows.filter((r) => r.poll === pollKey);
  const total = rows.reduce((s, r) => s + r.count, 0);
  if (!total) return 0;
  const hit = rows.find((r) => r.choice === choice)?.count || 0;
  return Math.round((hit / total) * 100);
}

function renderComposer(data, txt) {
  const isReply = Boolean(state.replyTo);
  const box = el("div", { className: `composer ${isReply ? "composer-reply" : ""}` });

  if (data.staticReadOnly) {
    box.appendChild(el("div", { className: "notice-banner info", textContent: txt.staticModeNotice }));
    return box;
  }
  if (!data.writable) {
    box.appendChild(el("div", { className: "notice-banner", textContent: txt.archiveReadOnlyNotice }));
    return box;
  }
  if (data.flags?.readOnly) {
    box.appendChild(el("div", { className: "notice-banner", textContent: txt.readOnlyNotice }));
  } else if (!data.flags?.commentsEnabled) {
    box.appendChild(el("div", { className: "notice-banner", textContent: txt.commentsPausedNotice }));
  }

  if (isReply) {
    box.appendChild(
      el("div", { className: "reply-target" }, [
        el("strong", { textContent: `${txt.replyTargetLabel}: ${state.replyTo.name}${txt.replyingTo}` }),
        el("button", {
          type: "button",
          className: "btn btn-ghost",
          textContent: txt.cancelReply,
          onClick: () => {
            state.replyTo = null;
            loadDraftForContext();
            render();
          },
        }),
      ]),
    );
    box.appendChild(el("p", { className: "rules", textContent: txt.textOnly }));
  } else {
    box.appendChild(
      el("div", { className: "post-type-tabs" }, [
        el("button", {
          type: "button",
          className: `btn ${state.postType === "text" ? "btn-primary" : "btn-outline"}`,
          textContent: txt.comment,
          onClick: () => {
            state.postType = "text";
            render();
          },
        }),
        el("button", {
          type: "button",
          className: `btn ${state.postType === "media" ? "btn-primary" : "btn-outline"}`,
          textContent: txt.media,
          onClick: () => {
            state.postType = "media";
            render();
          },
        }),
        el("button", {
          type: "button",
          className: `btn ${state.postType === "youtube" ? "btn-primary" : "btn-outline"}`,
          textContent: txt.youtubeMode,
          onClick: () => {
            state.postType = "youtube";
            render();
          },
        }),
      ]),
    );
  }

  if (!isReply && state.postType === "media") {
    const allowVideo = data.flags?.videoUploadEnabled !== false;
    const fileInput = el("input", {
      type: "file",
      multiple: true,
      accept: allowVideo
        ? "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        : "image/jpeg,image/png,image/webp,image/gif",
      onChange: (e) => {
        const files = Array.from(e.target.files || []);
        const videos = files.filter((f) => f.type.startsWith("video/"));
        const imgs = files.filter((f) => f.type.startsWith("image/"));
        if (!allowVideo && videos.length > 0) {
          showToast(txt.videoPausedNotice || txt.mediaLimitError);
          state.selectedFiles = [];
          e.target.value = "";
          render();
          return;
        }
        if (videos.length > 5 || imgs.length > 10 || videos.length + imgs.length !== files.length) {
          showToast(txt.mediaLimitError);
          state.selectedFiles = [];
          e.target.value = "";
          render();
          return;
        }
        for (const f of files) {
          const limit = f.type.startsWith("video/") ? MAX_VIDEO_SIZE : MAX_IMAGE_SIZE;
          if (f.size > limit) {
            showToast(txt.mediaNote);
            state.selectedFiles = [];
            e.target.value = "";
            render();
            return;
          }
        }
        state.selectedFiles = files;
        render();
      },
    });
    const picker = el("label", { className: "media-picker" }, [
      el("span", { className: "media-picker-title", textContent: txt.mediaPicker }),
      el("span", { className: "media-picker-hint", textContent: allowVideo ? txt.mediaLimitHint : txt.videoPausedNotice || txt.mediaLimitHint }),
      fileInput,
      el("span", {
        className: "media-selected",
        textContent: state.selectedFiles.map((f) => `${f.name} (${(f.size / 1024 / 1024).toFixed(1)} MB)`).join(" / "),
      }),
    ]);
    box.appendChild(picker);
    box.appendChild(el("p", { className: "rules", textContent: txt.mediaNote }));
  }

  const disabled = Boolean(data.flags?.readOnly || !data.flags?.commentsEnabled || state.sending);
  const canSubmitNow = () =>
    !disabled &&
    (isReply
      ? Boolean(state.draft.trim())
      : state.postType === "media"
        ? state.selectedFiles.length > 0
        : state.postType === "youtube"
          ? Boolean(state.youtubeUrl.trim())
          : Boolean(state.draft.trim()));

  const countSpan = el("span", { textContent: `${[...state.draft].length}/2000` });
  const sendButton = el("button", {
    type: "button",
    className: "btn btn-primary",
    disabled: !canSubmitNow(),
    textContent: isReply ? txt.reply : txt.post,
    onClick: () => void handleSubmitPost(),
  });
  const syncComposerControls = () => {
    countSpan.textContent = `${[...state.draft].length}/2000`;
    sendButton.disabled = !canSubmitNow();
  };

  if (!isReply && state.postType === "youtube") {
    box.appendChild(
      el("label", { textContent: txt.youtubeLabel }, [
        el("input", {
          type: "url",
          placeholder: txt.youtubePlaceholder,
          value: state.youtubeUrl,
          onInput: (e) => {
            state.youtubeUrl = e.target.value;
            syncComposerControls();
          },
        }),
      ]),
    );
  }

  const textarea = el("textarea", {
    placeholder: txt.placeholder,
    maxlength: 2000,
    disabled,
    onInput: (e) => {
      saveDraft(e.target.value);
      syncComposerControls();
    },
  });
  textarea.value = state.draft;
  box.appendChild(textarea);

  if (state.uploadStatus) {
    box.appendChild(el("p", { className: "new-char-note", textContent: state.uploadStatus }));
  }

  box.appendChild(el("div", { className: "composer-footer" }, [countSpan, sendButton]));
  box.appendChild(el("p", { className: "new-char-note", textContent: txt.newCharacterNote }));
  box.appendChild(el("p", { className: "rules", textContent: txt.rules }));
  return box;
}

function renderAdminSection(data, txt) {
  if (!data.me || (data.me.role !== "owner" && data.me.role !== "moderator") || data.staticReadOnly) return null;
  const sec = el("section", { className: "admin-panel" }, [
    el("button", {
      type: "button",
      className: "btn btn-outline",
      textContent: `🛡 ${txt.admin}`,
      onClick: () => void loadAdminPanel(),
    }),
  ]);
  if (!state.adminOpen || !state.adminData) return sec;

  const adm = state.adminData;
  sec.appendChild(el("h2", { textContent: txt.reportsTitle }));
  if (!adm.reports?.length) {
    sec.appendChild(el("p", { className: "rules", textContent: txt.pendingReports }));
  } else {
    for (const r of adm.reports) {
      sec.appendChild(
        el("div", { className: "admin-row" }, [
          el("div", {}, [el("strong", { textContent: `${r.name} (${r.reports})` }), el("p", { textContent: r.body })]),
          el("div", { className: "post-actions" }, [
            el("button", {
              type: "button",
              className: "btn btn-outline",
              textContent: txt.hide,
              onClick: () => void runModeration("hide", r.id),
            }),
            el("button", {
              type: "button",
              className: "btn btn-danger",
              textContent: txt.deleted,
              onClick: () => void runModeration("delete", r.id),
            }),
          ]),
        ]),
      );
    }
  }

  sec.appendChild(el("h2", { textContent: txt.hiddenPosts }));
  for (const hp of adm.hidden || []) {
    sec.appendChild(
      el("div", { className: "admin-row" }, [
        el("div", {}, [el("strong", { textContent: hp.name }), el("p", { textContent: hp.body })]),
        el("button", {
          type: "button",
          className: "btn btn-outline",
          textContent: txt.restore,
          onClick: () => void runModeration("restore", hp.id),
        }),
      ]),
    );
  }

  if (data.me.role === "owner") {
    sec.appendChild(el("h2", { textContent: txt.emergencyControls }));
    const flagMap = [
      ["commentsEnabled", txt.featureComments],
      ["videoUploadEnabled", txt.featureVideo],
      ["votingEnabled", txt.featureVoting],
      ["readOnly", txt.featureReadOnly],
    ];
    for (const [fk, flabel] of flagMap) {
      const enabled = Boolean(data.flags?.[fk]);
      sec.appendChild(
        el("div", { className: "admin-row" }, [
          el("span", { textContent: `${flabel}: ${enabled ? txt.enabled : txt.disabled}` }),
          el("button", {
            type: "button",
            className: "btn btn-outline",
            textContent: enabled ? txt.pauseFeature : txt.resumeFeature,
            onClick: () => void toggleFlag(fk, !enabled),
          }),
        ]),
      );
    }
  }

  sec.appendChild(el("h2", { textContent: txt.badgeManagementTitle }));
  for (const u of adm.users || []) {
    const actions = [];
    if (data.me.role === "owner" && u.role !== "owner") {
      actions.push(
        el("button", {
          type: "button",
          className: "btn btn-outline",
          textContent: u.role === "moderator" ? txt.removeMod : txt.makeMod,
          onClick: () => void runModeration(u.role === "moderator" ? "user" : "moderator", u.id),
        }),
      );
    }
    for (const b of ["video_contributor", "helpful_contributor"]) {
      const has = Array.isArray(u.badges) && u.badges.includes(b);
      actions.push(
        el("button", {
          type: "button",
          className: "btn btn-outline",
          textContent: `${has ? txt.revoke : txt.grant}: ${b === "video_contributor" ? txt.videoContributor : txt.helpfulContributor}`,
          onClick: () => void toggleBadge(u.id, b, !has),
        }),
      );
    }
    sec.appendChild(
      el("div", { className: "admin-row" }, [
        el("strong", { textContent: `${u.name} (${u.role})` }),
        el("div", { className: "post-actions" }, actions),
      ]),
    );
  }
  return sec;
}

function renderModals(data, txt) {
  const nodes = [];
  if (state.profileOpen) {
    const initialVal = state.profileDraft || (data?.me?.display_name_set ? data.me.name : "");
    const inp = el("input", {
      type: "text",
      maxlength: 30,
      value: initialVal,
      disabled: data?.me?.role === "owner",
      onInput: (e) => {
        state.profileDraft = e.target.value;
      },
    });
    inp.value = initialVal;
    nodes.push(
      el("div", { className: "modal-backdrop", onClick: (e) => e.target === e.currentTarget && ((state.profileOpen = false), render()) }, [
        el("div", { className: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "modal-profile-title" }, [
          el("button", { type: "button", className: "modal-close", "aria-label": txt.close || "Close", textContent: "×", onClick: () => ((state.profileOpen = false), render()) }),
          el("h2", { id: "modal-profile-title", textContent: txt.register }),
          el("p", { className: "rules", textContent: txt.readFirst }),
          el("form", {
            onSubmit: (e) => {
              e.preventDefault();
              state.profileDraft = "";
              void handleSaveProfile(inp.value);
            },
          }, [
            el("label", { textContent: txt.profile }, [inp]),
            el("div", { className: "modal-actions" }, [
              el("button", { type: "button", className: "btn btn-outline", textContent: txt.cancel, onClick: () => ((state.profileOpen = false), render()) }),
              el("button", { type: "submit", className: "btn btn-primary", textContent: txt.save }),
            ]),
          ]),
        ]),
      ]),
    );
  }

  if (state.ownerOpen) {
    const inp = el("input", {
      type: "password",
      maxlength: 256,
      autocomplete: "current-password",
      onInput: (e) => {
        state.ownerDraft = e.target.value;
      },
    });
    inp.value = state.ownerDraft;
    nodes.push(
      el("div", { className: "modal-backdrop", onClick: (e) => e.target === e.currentTarget && ((state.ownerOpen = false), render()) }, [
        el("div", { className: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "modal-owner-title" }, [
          el("button", { type: "button", className: "modal-close", "aria-label": txt.close || "Close", textContent: "×", onClick: () => ((state.ownerOpen = false), render()) }),
          el("h2", { id: "modal-owner-title", textContent: txt.ownerAccess }),
          el("p", { className: "rules", textContent: txt.ownerAccessDescription }),
          el("form", {
            onSubmit: (e) => {
              e.preventDefault();
              const val = inp.value;
              state.ownerDraft = "";
              void handleOwnerLogin(val);
            },
          }, [
            el("label", { textContent: txt.ownerAccessCode }, [inp]),
            el("div", { className: "modal-actions" }, [
              el("button", { type: "button", className: "btn btn-outline", textContent: txt.cancel, onClick: () => ((state.ownerOpen = false), render()) }),
              el("button", { type: "submit", className: "btn btn-primary", textContent: txt.ownerEnter }),
            ]),
          ]),
        ]),
      ]),
    );
  }

  if (state.pendingConfirm) {
    const pc = state.pendingConfirm;
    nodes.push(
      el("div", { className: "modal-backdrop", onClick: () => ((state.pendingConfirm = null), render()) }, [
        el("div", { className: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "modal-confirm-title", onClick: (e) => e.stopPropagation() }, [
          el("h2", { id: "modal-confirm-title", textContent: txt.confirmAction }),
          el("div", { className: "modal-actions" }, [
            el("button", { type: "button", className: "btn btn-outline", textContent: txt.cancel, onClick: () => ((state.pendingConfirm = null), render()) }),
            el("button", { type: "button", className: "btn btn-primary", textContent: txt.confirm, onClick: () => void runModeration(pc.operation, pc.target) }),
          ]),
        ]),
      ]),
    );
  }

  if (state.lightbox) {
    nodes.push(
      el("div", { className: "modal-backdrop lightbox-backdrop", role: "dialog", "aria-modal": "true", "aria-label": state.lightbox.alt || txt.openImage || "Image", onClick: () => ((state.lightbox = null), render()) }, [
        el("button", {
          type: "button",
          className: "modal-close lightbox-close",
          "aria-label": txt.close || "Close",
          textContent: "×",
          onClick: (e) => {
            e.stopPropagation();
            state.lightbox = null;
            render();
          },
        }),
        el("img", { className: "lightbox-img", src: state.lightbox.src, alt: state.lightbox.alt }),
      ]),
    );
  }

  return nodes;
}

function render() {
  const root = document.getElementById("board-root");
  if (!root) return;
  const txt = t(state.lang);
  document.documentElement.lang = state.lang;

  const langSelect = el(
    "select",
    {
      className: "native-select",
      "aria-label": "Language",
      onChange: (e) => {
        state.lang = e.target.value;
        try {
          localStorage.setItem(LANG_KEY, state.lang);
        } catch {
          // ignore
        }
        updateUrl();
        const active = state.data?.boards?.find((b) => b.id === state.board);
        if (active) void fetchRangerSkills(active.character);
        render();
      },
    },
    LANGUAGES.map((code) => el("option", { value: code, selected: code === state.lang, textContent: LANGUAGE_LABELS[code] })),
  );

  const shell = el("main", { className: "shell" }, [
    el("nav", { className: "topbar" }, [
      el("a", { className: "wordmark", href: "../" }, ["LR ", el("span", { textContent: "COMMUNITY" })]),
      langSelect,
    ]),
  ]);

  const data = state.data;
  const profileLabel =
    data?.me?.role === "owner"
      ? OWNER_DISPLAY_NAME
      : data?.me?.display_name_set
        ? data.me.name
        : txt.setDisplayName;

  shell.appendChild(
    el("div", { className: "board-nav" }, [
      el("a", { className: "board-nav-link", href: "../", textContent: `← ${txt.home}` }),
      data && !data.staticReadOnly
        ? el("button", {
            type: "button",
            className: "btn btn-ghost",
            textContent: `👤 ${profileLabel}`,
            onClick: () => ((state.profileOpen = true), render()),
          })
        : null,
    ]),
  );

  shell.appendChild(
    el("header", { className: "board-heading" }, [
      el("p", { className: "eyebrow", textContent: "RANGERS COMMUNITY" }),
      el("h1", { textContent: txt.title }),
    ]),
  );

  if (state.loading && !data) {
    shell.appendChild(el("div", { className: "empty-box", textContent: txt.loading }));
    root.replaceChildren(shell);
    return;
  }

  if (state.error && !data) {
    shell.appendChild(
      el("div", { className: "empty-box" }, [
        el("p", { textContent: txt.unavailable }),
        el("button", { type: "button", className: "btn btn-primary", textContent: txt.retry, onClick: () => void loadBoard() }),
      ]),
    );
    root.replaceChildren(shell);
    return;
  }

  const months = data.availableMonths || [];
  shell.appendChild(
    el("div", { className: "archive-bar" }, [
      el("label", { for: "month-select", textContent: txt.archive }),
      el(
        "select",
        {
          id: "month-select",
          className: "native-select",
          onChange: (e) => {
            state.month = e.target.value;
            state.board = "";
            state.cursor = null;
            state.cursorStack = [];
            state.offset = 0;
            state.replyTo = null;
            state.repliesMap.clear();
            void loadBoard({ switchView: true });
          },
        },
        months.map((m) =>
          el("option", {
            value: m,
            selected: m === data.month,
            textContent: m === data.currentMonth ? `${m} (${txt.monthCurrentTag})` : m,
          }),
        ),
      ),
    ]),
  );

  if (!data.boards?.length) {
    shell.appendChild(el("div", { className: "empty-box", textContent: txt.noBoards }));
    root.replaceChildren(shell);
    return;
  }

  if (data.isFallbackMonth && txt.fallbackMonthNotice) {
    shell.appendChild(
      el("div", {
        className: "notice-banner info",
        textContent: txt.fallbackMonthNotice.replace("{month}", data.month),
      }),
    );
  }

  // Character selector cards
  shell.appendChild(
    el(
      "div",
      { className: "characters-grid" },
      data.boards.map((b) => {
        const selected = b.id === data.board;
        const badgeTxt =
          b.pvpRank && b.adoptionRate !== null && b.adoptionRate !== undefined
            ? txt.pvpRankBadge.replace("{rank}", String(b.pvpRank)).replace("{rate}", String(b.adoptionRate))
            : null;
        const elemNames = {
          fire: { ja: "火", en: "Fire", zh: "火", th: "ไฟ" },
          water: { ja: "水", en: "Water", zh: "水", th: "น้ำ" },
          tree: { ja: "木", en: "Wood", zh: "木", th: "ไม้" },
          wood: { ja: "木", en: "Wood", zh: "木", th: "ไม้" },
          light: { ja: "光", en: "Light", zh: "光", th: "แสง" },
          dark: { ja: "闇", en: "Dark", zh: "闇", th: "มืด" },
        };
        const typeNames = {
          STR: { ja: "力", en: "STR", zh: "力", th: "พละ" },
          AGI: { ja: "敏捷", en: "AGI", zh: "敏捷", th: "ว่อง" },
          INT: { ja: "知能", en: "INT", zh: "智", th: "ปัญ" },
        };
        const fallbackSub =
          !badgeTxt && (b.element || b.unitCategoryType)
            ? `★${b.grade || 9} · ${[
                elemNames[String(b.element || "").toLowerCase()]?.[state.lang] || "",
                typeNames[String(b.unitCategoryType || "").toUpperCase()]?.[state.lang] || "",
              ]
                .filter(Boolean)
                .join(" / ")}`
            : null;
        return el(
          "button",
          {
            type: "button",
            className: `char-card ${selected ? "selected" : ""}`,
            "aria-pressed": selected,
            onClick: () => {
              state.board = b.id;
              state.cursor = null;
              state.cursorStack = [];
              state.offset = 0;
              state.replyTo = null;
              state.repliesMap.clear();
              void loadBoard({ switchView: true });
            },
          },
          [
            el("img", { src: b.image, alt: localizedCharName(b, state.lang), width: 64, height: 74, loading: "lazy" }),
            el("div", { className: "char-card-copy" }, [
              el("span", { className: "char-card-name", textContent: localizedCharName(b, state.lang) }),
              badgeTxt
                ? el("span", { className: "char-card-meta", textContent: badgeTxt })
                : fallbackSub
                  ? el("span", { className: "char-card-meta is-muted", textContent: fallbackSub })
                  : null,
            ]),
          ],
        );
      }),
    ),
  );

  const activeMeta = data.boards.find((b) => b.id === data.board);
  if (activeMeta) {
    shell.appendChild(el("p", { className: "rules", textContent: txt.boardScopeNote }));
    shell.appendChild(renderSkillsSection(activeMeta, txt));
  }

  // Summary strip
  shell.appendChild(
    el("section", { className: "community-summary" }, [
      el("div", { className: "summary-group" }, [
        el("span", { textContent: txt.communityRating }),
        el("strong", { textContent: `${txt.strong} ${pollPct(data.poll || [], "strength", 0)}%` }),
        el("strong", { textContent: `${txt.yes} ${pollPct(data.poll || [], "pull", 0)}%` }),
      ]),
      el("div", { className: "summary-group" }, [
        el("span", { textContent: `🎬 ${data.stats?.videos || 0}${txt.videoUnit}` }),
        el("span", { textContent: `💬 ${data.stats?.comments || 0}${txt.commentUnit}` }),
        el("span", {
          className: (data.stats?.unread || 0) > 0 ? "has-unread" : "",
          textContent: `🔔 ${txt.newCount.replace("{count}", String(data.stats?.unread || 0))}`,
        }),
      ]),
    ]),
  );

  // Polls
  const pollDefs = [
    ["strength", [txt.strong, txt.normal, txt.weak]],
    ["pull", [txt.yes, txt.maybe, txt.no]],
  ];
  shell.appendChild(
    el(
      "section",
      { className: "polls-grid" },
      pollDefs.map(([pkey, labels]) => {
        const myChoice = (data.mine || []).find((m) => m.poll === pkey)?.choice;
        const counts = [0, 1, 2].map((idx) => (data.poll || []).find((p) => p.poll === pkey && p.choice === idx)?.count || 0);
        const total = counts.reduce((a, b) => a + b, 0);
        const showCounts = total > 0 || myChoice !== undefined;
        return el("div", { className: "poll-box" }, [
          el("h2", { textContent: txt[pkey] }),
          el(
            "div",
            { className: "poll-options" },
            labels.map((lbl, idx) =>
              el(
                "button",
                {
                  type: "button",
                  className: `poll-option ${myChoice === idx ? "chosen" : ""}`,
                  disabled: Boolean(data.staticReadOnly || !data.writable || data.flags?.readOnly || !data.flags?.votingEnabled),
                  onClick: () => void handleVote(pkey, idx),
                },
                [el("span", { textContent: lbl }), showCounts ? el("small", { textContent: `${counts[idx]}` }) : null],
              ),
            ),
          ),
          el("p", { className: "poll-total", textContent: `${total} ${txt.votes}` }),
        ]);
      }),
    ),
  );

  // Comments section heading & sort
  shell.appendChild(
    el("div", { className: "section-heading" }, [
      el("h2", { textContent: `💬 ${txt.comment}` }),
      el(
        "select",
        {
          className: "native-select",
          "aria-label": txt.comment,
          onChange: (e) => {
            state.sort = e.target.value;
            state.cursor = null;
            state.cursorStack = [];
            state.offset = 0;
            void loadBoard();
          },
        },
        [
          ["newest", txt.newest],
          ["likes", txt.popular],
          ["helpful", txt.helpfulSort],
        ].map(([val, label]) => el("option", { value: val, selected: state.sort === val, textContent: label })),
      ),
    ]),
  );

  if (!state.online) {
    shell.appendChild(el("div", { className: "notice-banner", textContent: txt.offlineNotice }));
  }

  shell.appendChild(renderComposer(data, txt));

  const newBannerSlot = el("div", { id: "board-new-banner" });
  if (state.newPostsCount > 0) {
    newBannerSlot.appendChild(
      el("button", {
        type: "button",
        className: "btn btn-outline",
        textContent: txt.newComments.replace("{count}", String(state.newPostsCount)),
        onClick: () => void loadBoard(),
      }),
    );
  }
  shell.appendChild(newBannerSlot);

  if (!data.posts?.length) {
    shell.appendChild(
      el("div", { className: "empty-box", textContent: data.loadingPosts ? txt.loading : txt.empty }),
    );
  } else {
    shell.appendChild(
      el(
        "div",
        {},
        data.posts.map((p) => renderPostCard(p, txt, data, false)),
      ),
    );
  }

  // Pagination
  const hasPrev = state.cursorStack.length > 0 || state.offset > 0;
  const hasNext = Boolean(data.nextCursor) || (!state.cursor && data.posts?.length === 20 && state.sort !== "newest");
  if (hasPrev || hasNext) {
    shell.appendChild(
      el("div", { className: "pagination" }, [
        hasPrev
          ? el("button", {
              type: "button",
              className: "btn btn-outline",
              textContent: txt.previous,
              onClick: () => {
                if (state.cursorStack.length) state.cursor = state.cursorStack.pop() || null;
                else state.offset = Math.max(0, state.offset - 20);
                void loadBoard();
              },
            })
          : el("span"),
        hasNext
          ? el("button", {
              type: "button",
              className: "btn btn-outline",
              textContent: txt.more,
              onClick: () => {
                if (data.nextCursor) {
                  state.cursorStack.push(state.cursor || "");
                  state.cursor = data.nextCursor;
                } else {
                  state.offset += 20;
                }
                void loadBoard();
              },
            })
          : el("span"),
      ]),
    );
  }

  const adminSec = renderAdminSection(data, txt);
  if (adminSec) shell.appendChild(adminSec);

  if (data && !data.staticReadOnly) {
    shell.appendChild(
      el("button", {
        type: "button",
        className: "owner-link",
        textContent: txt.ownerAccess,
        onClick: () => ((state.ownerOpen = true), render()),
      }),
    );
  }

  shell.appendChild(el("footer", { textContent: txt.footer }));
  root.replaceChildren(shell, ...renderModals(data, txt));
  renderToastBar();
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (state.lightbox) {
    state.lightbox = null;
    render();
  } else if (state.pendingConfirm) {
    state.pendingConfirm = null;
    render();
  } else if (state.ownerOpen) {
    state.ownerOpen = false;
    render();
  } else if (state.profileOpen) {
    state.profileOpen = false;
    render();
  }
});

window.addEventListener("online", () => {
  state.online = true;
  render();
});
window.addEventListener("offline", () => {
  state.online = false;
  render();
});

pollTimer = window.setInterval(async () => {
  if (document.visibilityState === "hidden" || !navigator.onLine || !state.data?.board || state.data.staticReadOnly) return;
  try {
    const qs = new URLSearchParams({ board: state.data.board, countOnly: "1" });
    if (state.data.stats?.latestId) {
      qs.set("after", `${state.data.stats.latestCreated}.${state.data.stats.latestId}`);
    } else {
      qs.set("newerThan", String(state.data.stats?.latestCreated || state.data.viewUntil || 0));
    }
    const res = await apiFetch(`/api/board?${qs.toString()}`);
    if (res.ok) {
      const json = await res.json();
      if (json.count > 0 && json.count !== state.newPostsCount) {
        state.newPostsCount = json.count;
        updateNewPostsBanner();
      }
    }
  } catch {
    // ignore poll errors
  }
}, 45000);

void loadBoard();

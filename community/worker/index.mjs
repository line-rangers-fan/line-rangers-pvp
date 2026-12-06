import { fetchEquipmentLive, fetchRangerLive, refreshRegistryFromGitHubPages } from "../shared/discovery.mjs";
import { handleApiRequest } from "../shared/handler.mjs";
import { createD1Store, createR2MediaStore } from "./d1-store.mjs";

const SYNC_INTERVAL_MS = 10 * 60 * 1000;
const FALLBACK_SYNC_INTERVAL_MS = 60 * 1000;
const PUBLIC_CACHE_TTL_MS = 20 * 1000;

let lastSyncCheckMs = 0;
let publicActivityCache = null;

function scheduleBackgroundSync(store, env, ctx, minIntervalMs = SYNC_INTERVAL_MS) {
  const now = Date.now();
  if (now - lastSyncCheckMs < minIntervalMs) return;
  lastSyncCheckMs = now;
  const run = (async () => {
    try {
      const marker = await store.getMetadataCache("registry:lastSyncAt");
      const lastTs = Number(marker?.ts || 0);
      if (Date.now() - lastTs < minIntervalMs) return;
      await store.setMetadataCache("registry:lastSyncAt", { ts: Date.now() });
      const res = await refreshRegistryFromGitHubPages(store, env.GITHUB_PAGES_DATA_URL || undefined);
      if (res?.updated) publicActivityCache = null;
    } catch {
      // Ignore transient sync errors so reads stay fast
    }
  })();
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(run);
  }
}

function allowedPublicOrigin(origin, reqOrigin, env) {
  if (!origin) return null;
  if (origin === reqOrigin || origin === "https://line-rangers-fan.github.io") return origin;
  try {
    const u = new URL(origin);
    if ((u.protocol === "http:" || u.protocol === "https:") && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return origin;
    }
  } catch {
    return null;
  }
  const extra = String(env?.ALLOWED_ORIGINS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin) ? origin : null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return Response.redirect("https://line-rangers-fan.github.io/line-rangers-pvp/boards/", 302);
    }
    const store = createD1Store(env.DB);
    const media = createR2MediaStore(env.BUCKET);

    if (request.method === "GET" && (url.pathname === "/api/activity" || url.pathname === "/api/board" || url.pathname === "/api/community-topics")) {
      scheduleBackgroundSync(store, env, ctx);
    }

    if (request.method === "POST" || request.method === "PUT") {
      publicActivityCache = null;
    }

    const isPublicActivity =
      request.method === "GET" &&
      url.pathname === "/api/activity" &&
      url.searchParams.get("public") === "1" &&
      !request.headers.get("x-lr-viewer") &&
      !request.headers.get("x-lr-owner") &&
      !request.headers.get("cookie");

    if (isPublicActivity && publicActivityCache && Date.now() - publicActivityCache.ts < PUBLIC_CACHE_TTL_MS) {
      const headers = new Headers(publicActivityCache.headers);
      headers.delete("Access-Control-Allow-Origin");
      const allowed = allowedPublicOrigin(request.headers.get("origin"), url.origin, env);
      if (allowed) {
        headers.set("Access-Control-Allow-Origin", allowed);
        headers.set("Vary", "Origin");
      }
      return new Response(publicActivityCache.body, { status: 200, headers });
    }

    const res = await handleApiRequest(request, {
      store,
      media,
      env,
      staticData: {},
      fetchRangerLive,
      fetchEquipmentLive,
    });

    if (res.headers.get("X-LR-Fallback-Month") === "1") {
      scheduleBackgroundSync(store, env, ctx, FALLBACK_SYNC_INTERVAL_MS);
    }

    if (isPublicActivity && res.status === 200) {
      const bodyText = await res.clone().text();
      const cacheHeaders = new Headers(res.headers);
      cacheHeaders.delete("Access-Control-Allow-Origin");
      cacheHeaders.delete("Set-Cookie");
      cacheHeaders.set("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
      publicActivityCache = { ts: Date.now(), body: bodyText, headers: cacheHeaders };
    }
    return res;
  },
};

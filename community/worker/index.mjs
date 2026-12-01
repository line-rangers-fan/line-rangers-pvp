import { fetchRangerLive, refreshRegistryFromGitHubPages } from "../shared/discovery.mjs";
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
      !request.headers.get("x-lr-owner");

    if (isPublicActivity && publicActivityCache && Date.now() - publicActivityCache.ts < PUBLIC_CACHE_TTL_MS) {
      const headers = new Headers(publicActivityCache.headers);
      const origin = request.headers.get("origin");
      if (origin === "https://line-rangers-fan.github.io" || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin || "")) {
        headers.set("Access-Control-Allow-Origin", origin);
      }
      return new Response(publicActivityCache.body, { status: 200, headers });
    }

    const res = await handleApiRequest(request, {
      store,
      media,
      env,
      staticData: {},
      fetchRangerLive,
    });

    if (res.headers.get("X-LR-Fallback-Month") === "1") {
      scheduleBackgroundSync(store, env, ctx, FALLBACK_SYNC_INTERVAL_MS);
    }

    if (isPublicActivity && res.status === 200) {
      const bodyText = await res.clone().text();
      const headers = new Headers(res.headers);
      headers.set("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
      publicActivityCache = { ts: Date.now(), body: bodyText, headers };
    }
    return res;
  },
};

import { fetchRangerLive, refreshRegistryFromGitHubPages } from "../shared/discovery.mjs";
import { handleApiRequest } from "../shared/handler.mjs";
import { createD1Store, createR2MediaStore } from "./d1-store.mjs";

const SYNC_INTERVAL_MS = 60 * 60 * 1000;

async function maybeRefreshRegistry(store, env, ctx) {
  try {
    const marker = await store.getMetadataCache("registry:lastSyncAt");
    const lastTs = Number(marker?.ts || 0);
    if (Date.now() - lastTs < SYNC_INTERVAL_MS) return;
    await store.setMetadataCache("registry:lastSyncAt", { ts: Date.now() });
    const run = refreshRegistryFromGitHubPages(store, env.GITHUB_PAGES_DATA_URL || undefined).catch(() => {});
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run);
    else await run;
  } catch {
    // Ignore transient sync failures so reads never block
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
      await maybeRefreshRegistry(store, env, ctx);
    }
    return await handleApiRequest(request, {
      store,
      media,
      env,
      staticData: {},
      fetchRangerLive,
    });
  },
};

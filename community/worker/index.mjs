import { fetchRangerLive, refreshRegistryFromGitHubPages } from "../shared/discovery.mjs";
import { handleApiRequest } from "../shared/handler.mjs";
import { createD1Store, createR2MediaStore } from "./d1-store.mjs";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return Response.redirect("https://line-rangers-fan.github.io/line-rangers-pvp/boards/", 302);
    }
    const store = createD1Store(env.DB);
    const media = createR2MediaStore(env.BUCKET);
    return await handleApiRequest(request, {
      store,
      media,
      env,
      staticData: {},
      fetchRangerLive,
    });
  },

  async scheduled(_event, env, _ctx) {
    const store = createD1Store(env.DB);
    await refreshRegistryFromGitHubPages(store, env.GITHUB_PAGES_DATA_URL || undefined);
  },
};

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchEquipmentLive, fetchRangerLive, seedStoreFromSnapshots } from "../shared/discovery.mjs";
import { handleApiRequest } from "../shared/handler.mjs";
import { createFsMediaStore, createNodeSqliteStore } from "./sqlite-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COMMUNITY_ROOT = path.resolve(__dirname, "..");
const REPO_ROOT = path.resolve(COMMUNITY_ROOT, "..");
const DOCS_DIR = path.join(REPO_ROOT, "docs");
const DATA_DIR = path.join(COMMUNITY_ROOT, "data");

const MIME_MAP = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "application/javascript; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".ico", "image/x-icon"],
]);

function loadLocalEnv() {
  const envFile = path.join(COMMUNITY_ROOT, ".env");
  const out = { ...process.env };
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
      const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m && !(m[1] in out)) {
        out[m[1]] = m[2].replace(/^['"]|['"]$/g, "");
      }
    }
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!out.BOARD_ANON_COOKIE_SECRET) {
    const secPath = path.join(DATA_DIR, "signing-secret.local.txt");
    if (fs.existsSync(secPath)) {
      out.BOARD_ANON_COOKIE_SECRET = fs.readFileSync(secPath, "utf8").trim();
    } else {
      const gen = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(secPath, gen + "\n", { mode: 0o600 });
      out.BOARD_ANON_COOKIE_SECRET = gen;
    }
  }
  if (!out.BOARD_OWNER_ACCESS_TOKEN) {
    const passPath = path.join(DATA_DIR, "owner-passcode.local.txt");
    if (fs.existsSync(passPath)) {
      out.BOARD_OWNER_ACCESS_TOKEN = fs.readFileSync(passPath, "utf8").trim();
    } else {
      const gen = `lr-${crypto.randomBytes(12).toString("hex")}`;
      fs.writeFileSync(passPath, gen + "\n", { mode: 0o600 });
      out.BOARD_OWNER_ACCESS_TOKEN = gen;
    }
    out._LOCAL_PASSCODE_FILE = passPath;
  }
  return out;
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export async function createAppServer({ dbPath, mediaDir, envOverrides = {}, fetchRangerLive: customFetchRangerLive, fetchEquipmentLive: customFetchEquipmentLive } = {}) {
  const env = { ...loadLocalEnv(), ...envOverrides };
  const resolvedDb = dbPath || path.join(DATA_DIR, "community.sqlite");
  const resolvedMedia = mediaDir || path.join(DATA_DIR, "media");
  const schemaPath = path.join(COMMUNITY_ROOT, "shared", "schema.sql");

  const { store, close } = createNodeSqliteStore(resolvedDb, schemaPath);
  const media = createFsMediaStore(resolvedMedia, path.join(DOCS_DIR, "boards", "seed-media"));

  const characters = readJsonSafe(path.join(DOCS_DIR, "data", "community_characters.json"));
  const archive = readJsonSafe(path.join(DOCS_DIR, "data", "community_archive_seed.json"));
  const details = readJsonSafe(path.join(DOCS_DIR, "data", "community_ranger_details.json"));
  await seedStoreFromSnapshots(store, characters, archive, details);

  async function handleWebRequest(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return await handleApiRequest(request, {
        store,
        media,
        env,
        staticData: {
          getRangerDetails: () => readJsonSafe(path.join(DOCS_DIR, "data", "community_ranger_details.json")),
          getEquipmentEffects: () => readJsonSafe(path.join(DOCS_DIR, "data", "equipment_effects.json")),
        },
        fetchRangerLive: customFetchRangerLive || fetchRangerLive,
        fetchEquipmentLive: customFetchEquipmentLive || fetchEquipmentLive,
      });
    }

    // Serve docs/ under /line-rangers-pvp/ (matching GitHub Pages base path) as well as /
    let relPath;
    try {
      relPath = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    if (relPath === "/") {
      return new Response(null, { status: 302, headers: { Location: "/line-rangers-pvp/" } });
    }
    if (relPath === "/line-rangers-pvp") {
      return new Response(null, { status: 302, headers: { Location: "/line-rangers-pvp/" } });
    }
    if (relPath === "/line-rangers-pvp/boards") {
      return new Response(null, { status: 302, headers: { Location: "/line-rangers-pvp/boards/" } });
    }
    if (relPath.startsWith("/line-rangers-pvp/")) {
      relPath = relPath.slice("/line-rangers-pvp/".length);
    } else {
      relPath = relPath.replace(/^\/+/, "");
    }
    if (!relPath || relPath.endsWith("/")) relPath += "index.html";
    if (relPath.includes("..") || relPath.includes("\\") || relPath.includes("\0")) {
      return new Response("Forbidden", { status: 403 });
    }

    const docsRoot = path.resolve(DOCS_DIR);
    const fullPath = path.resolve(docsRoot, relPath);
    if (
      (fullPath !== docsRoot && !fullPath.startsWith(docsRoot + path.sep)) ||
      !fs.existsSync(fullPath) ||
      fs.statSync(fullPath).isDirectory()
    ) {
      return new Response("Not Found", { status: 404 });
    }
    const ext = path.extname(fullPath).toLowerCase();
    const mime = MIME_MAP.get(ext) || "application/octet-stream";
    return new Response(fs.readFileSync(fullPath), {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=60",
      },
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const origin = `http://${req.headers.host || "127.0.0.1"}`;
      const fullUrl = new URL(req.url || "/", origin);
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const chunks = [];
      let bodyBytes = 0;
      const MAX_REQ_BODY_BYTES = 20 * 1024 * 1024;
      if (hasBody) {
        for await (const chunk of req) {
          bodyBytes += chunk.length;
          if (bodyBytes > MAX_REQ_BODY_BYTES) {
            res.statusCode = 413;
            res.end("Payload Too Large");
            return;
          }
          chunks.push(chunk);
        }
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) {
          for (const val of v) headers.append(k, val);
        } else if (v !== undefined) {
          headers.set(k, v);
        }
      }
      const webReq = new Request(fullUrl.toString(), {
        method: req.method,
        headers,
        body: hasBody ? Buffer.concat(chunks) : undefined,
      });
      const webRes = await handleWebRequest(webReq);
      res.statusCode = webRes.status;
      for (const [k, v] of webRes.headers.entries()) {
        res.setHeader(k, v);
      }
      if (typeof webRes.headers.getSetCookie === "function") {
        const sc = webRes.headers.getSetCookie();
        if (sc.length) res.setHeader("Set-Cookie", sc);
      }
      if (webRes.body && req.method !== "HEAD") {
        const buf = Buffer.from(await webRes.arrayBuffer());
        res.end(buf);
      } else {
        res.end();
      }
    } catch (err) {
      console.error("Server error:", err);
      res.statusCode = 500;
      res.end("Internal Server Error");
    }
  });

  return { server, store, close, env };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const port = Number(process.env.PORT || 8787);
  const host = process.env.HOST || "127.0.0.1";
  const { server, env } = await createAppServer();
  server.listen(port, host, () => {
    console.log(`LINE Rangers Community Server running at http://${host}:${port}/line-rangers-pvp/`);
    console.log(`Board URL: http://${host}:${port}/line-rangers-pvp/boards/`);
    if (env._LOCAL_PASSCODE_FILE) {
      console.log(`Owner passcode saved to: ${env._LOCAL_PASSCODE_FILE}`);
    }
  });
}

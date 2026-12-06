import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createSqlStore } from "../shared/sql-store.mjs";

export function createNodeSqliteStore(dbPath, schemaPath) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  const schemaSql = fs.readFileSync(schemaPath, "utf8");
  db.exec(schemaSql);

  const driver = {
    async one(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.get(...params) || null;
    },
    async all(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.all(...params);
    },
    async run(sql, params = []) {
      const stmt = db.prepare(sql);
      return stmt.run(...params);
    },
  };

  return {
    store: createSqlStore(driver),
    close: () => db.close(),
  };
}

export function createFsMediaStore(mediaDir, seedMediaDir) {
  fs.mkdirSync(mediaDir, { recursive: true });

  function safeKeyPath(key) {
    const clean = String(key).replace(/^media\//, "").replace(/[^A-Za-z0-9._-]/g, "");
    return path.join(mediaDir, clean);
  }

  return {
    async put(key, bytes, contentType) {
      const target = safeKeyPath(key);
      fs.writeFileSync(target, bytes);
      fs.writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType, size: bytes.length }));
    },
    async putPart(uploadId, partNum, bytes) {
      const partDir = path.join(mediaDir, "_parts", uploadId.replace(/[^A-Za-z0-9-]/g, ""));
      fs.mkdirSync(partDir, { recursive: true });
      fs.writeFileSync(path.join(partDir, `${partNum}.part`), bytes);
    },
    async assembleParts(uploadId, partsTotal, finalKey, contentType) {
      const partDir = path.join(mediaDir, "_parts", uploadId.replace(/[^A-Za-z0-9-]/g, ""));
      const target = safeKeyPath(finalKey);
      const fd = fs.openSync(target, "w");
      let totalSize = 0;
      try {
        for (let i = 1; i <= partsTotal; i += 1) {
          const buf = fs.readFileSync(path.join(partDir, `${i}.part`));
          fs.writeSync(fd, buf);
          totalSize += buf.length;
        }
      } finally {
        fs.closeSync(fd);
      }
      fs.writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType, size: totalSize }));
      fs.rmSync(partDir, { recursive: true, force: true });
    },
    async get(key, rangeHeader) {
      let target;
      let contentType = null;
      if (String(key).startsWith("seed:")) {
        const rel = String(key).slice("seed:".length).replace(/\.\./g, "");
        target = path.resolve(seedMediaDir, path.basename(rel));
      } else {
        target = safeKeyPath(key);
        const metaFile = `${target}.meta.json`;
        if (fs.existsSync(metaFile)) {
          try {
            contentType = JSON.parse(fs.readFileSync(metaFile, "utf8")).contentType;
          } catch {
            contentType = null;
          }
        }
      }
      if (!target || !fs.existsSync(target)) return null;
      const stat = fs.statSync(target);
      const total = stat.size;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (!match || total === 0) {
          return { rangeInvalid: true, totalSize: total };
        }
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
        if (start >= total || end < start) {
          return { rangeInvalid: true, totalSize: total };
        }
        const length = end - start + 1;
        const buf = Buffer.alloc(length);
        const fd = fs.openSync(target, "r");
        try {
          fs.readSync(fd, buf, 0, length, start);
        } finally {
          fs.closeSync(fd);
        }
        return {
          body: buf,
          partial: true,
          contentType,
          contentLength: length,
          contentRange: `bytes ${start}-${end}/${total}`,
        };
      }
      return {
        body: fs.readFileSync(target),
        partial: false,
        contentType,
        contentLength: total,
      };
    },
  };
}

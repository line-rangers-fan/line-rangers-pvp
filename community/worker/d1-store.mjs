import { createSqlStore } from "../shared/sql-store.mjs";

export function createD1Store(db) {
  const driver = {
    async one(sql, params = []) {
      return (await db.prepare(sql).bind(...params).first()) || null;
    },
    async all(sql, params = []) {
      const res = await db.prepare(sql).bind(...params).all();
      return res?.results || [];
    },
    async run(sql, params = []) {
      return await db.prepare(sql).bind(...params).run();
    },
  };
  return createSqlStore(driver);
}

export function createR2MediaStore(bucket) {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    async putPart(uploadId, partNum, bytes) {
      await bucket.put(`parts/${uploadId}/${partNum}`, bytes);
    },
    async assembleParts(uploadId, partsTotal, finalKey, contentType) {
      const chunks = [];
      let total = 0;
      for (let i = 1; i <= partsTotal; i += 1) {
        const obj = await bucket.get(`parts/${uploadId}/${i}`);
        if (!obj) throw new Error("upload_incomplete");
        const buf = new Uint8Array(await obj.arrayBuffer());
        chunks.push(buf);
        total += buf.length;
      }
      const combined = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        combined.set(c, offset);
        offset += c.length;
      }
      await bucket.put(finalKey, combined, { httpMetadata: { contentType } });
      await Promise.all(
        Array.from({ length: partsTotal }, (_, idx) => bucket.delete(`parts/${uploadId}/${idx + 1}`)),
      );
    },
    async get(key, rangeHeader) {
      if (!bucket) return null;
      let options;
      let rangeStart = 0;
      let rangeEnd = null;
      if (rangeHeader && /^bytes=(\d+)-(\d*)$/.test(rangeHeader)) {
        const [, s, e] = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader);
        rangeStart = Number(s);
        if (e) {
          rangeEnd = Number(e);
          options = { range: { offset: rangeStart, length: rangeEnd - rangeStart + 1 } };
        } else {
          options = { range: { offset: rangeStart } };
        }
      }
      const obj = await bucket.get(key, options);
      if (!obj) return null;
      const partial = Boolean(options && obj.range);
      return {
        body: obj.body,
        partial,
        contentType: obj.httpMetadata?.contentType || null,
        contentLength: partial && obj.range ? obj.range.length : obj.size,
        contentRange: partial && obj.range ? `bytes ${obj.range.offset}-${obj.range.offset + obj.range.length - 1}/${obj.size}` : undefined,
      };
    },
  };
}

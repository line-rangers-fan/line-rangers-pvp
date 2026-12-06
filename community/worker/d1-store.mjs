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
      if (partsTotal === 1) {
        const obj = await bucket.get(`parts/${uploadId}/1`);
        if (!obj) throw new Error("upload_incomplete");
        await bucket.put(finalKey, obj.body, { httpMetadata: { contentType } });
        await bucket.delete(`parts/${uploadId}/1`).catch(() => {});
        return;
      }
      if (typeof bucket.createMultipartUpload === "function") {
        const mpu = await bucket.createMultipartUpload(finalKey, { httpMetadata: { contentType } });
        const uploaded = [];
        try {
          for (let i = 1; i <= partsTotal; i += 1) {
            const obj = await bucket.get(`parts/${uploadId}/${i}`);
            if (!obj) throw new Error("upload_incomplete");
            const part = await mpu.uploadPart(i, obj.body);
            uploaded.push(part);
          }
          await mpu.complete(uploaded);
        } catch (err) {
          await mpu.abort().catch(() => {});
          throw err;
        }
        await Promise.all(
          Array.from({ length: partsTotal }, (_, idx) => bucket.delete(`parts/${uploadId}/${idx + 1}`).catch(() => {})),
        );
        return;
      }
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
        Array.from({ length: partsTotal }, (_, idx) => bucket.delete(`parts/${uploadId}/${idx + 1}`).catch(() => {})),
      );
    },
    async get(key, rangeHeader) {
      if (!bucket) return null;
      let options;
      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          const head = await bucket.head(key);
          return head ? { rangeInvalid: true, totalSize: head.size } : null;
        }
        const rangeStart = Number(match[1]);
        const rangeEnd = match[2] ? Number(match[2]) : null;
        if (rangeEnd !== null && rangeEnd < rangeStart) {
          const head = await bucket.head(key);
          return head ? { rangeInvalid: true, totalSize: head.size } : null;
        }
        const head = await bucket.head(key);
        if (!head) return null;
        if (head.size === 0 || rangeStart >= head.size) {
          return { rangeInvalid: true, totalSize: head.size };
        }
        const clampedEnd = rangeEnd !== null ? Math.min(rangeEnd, head.size - 1) : head.size - 1;
        options = { range: { offset: rangeStart, length: clampedEnd - rangeStart + 1 } };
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

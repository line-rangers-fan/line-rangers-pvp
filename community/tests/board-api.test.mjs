import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAppServer } from "../server/index.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=",
  "base64",
);

test("full community backend CRUD, archive preservation, media upload, and owner moderation", async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lr-board-test-"));
  const { server, close } = await createAppServer({
    dbPath: path.join(tmpDir, "test.sqlite"),
    mediaDir: path.join(tmpDir, "media"),
    envOverrides: {
      BOARD_OWNER_ACCESS_TOKEN: "test-owner-pass-2026",
      BOARD_ANON_COOKIE_SECRET: "test-signing-secret-2026",
    },
    fetchRangerLive: async (unit) =>
      unit === "u1600e-mock"
        ? {
            stats: { grade: 9 },
            languages: {
              ja: {
                unitCode: "u1600e-mock",
                language: "ja",
                name: "9★ モックキャラ",
                displayName: "モックキャラ",
                stats: { element: "火", mineral: "1200", type: "敏捷", attackRange: 300 },
                skills: [{ name: "模擬スキル", description: "テスト", effects: ["攻撃力 +100%"] }],
                sourceUrl: "https://rangers.lerico.net/ja/ranger/u1600e-mock",
              },
            },
          }
        : null,
    fetchEquipmentLive: async (item) =>
      item === "eq_mock_wpn_01"
        ? {
            itemCode: "eq_mock_wpn_01",
            grade: 9,
            languages: {
              ja: {
                itemCode: "eq_mock_wpn_01",
                grade: 9,
                name: "モック武器",
                sourceUrl: "https://rangers.lerico.net/ja/equipment/eq_mock_wpn_01",
                basic: [{ label: "体力(%)", value: "+80.0%" }],
                skillPlus: [{ label: "スキル回避率アップ", value: "+10.0%", step: "+2.0%/SKILL+" }],
              },
            },
          }
        : null,
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Session & Activity (2026-12 MHA collab loaded)
  const sesRes = await fetch(`${baseUrl}/api/session`);
  assert.equal(sesRes.status, 200);
  const { viewerToken } = await sesRes.json();
  assert.match(viewerToken, /^v1\./);

  const actRes = await fetch(`${baseUrl}/api/activity?public=1`, {
    headers: { "X-LR-Viewer": viewerToken },
  });
  assert.equal(actRes.status, 200);
  const act = await actRes.json();
  assert.equal(act.month, "2026-12");
  assert.ok(act.topics.some((x) => x.character === "u1650e-mi"));
  assert.ok(act.topics.some((x) => x.character === "u1652e-al"));
  assert.ok(act.availableMonths.includes("2026-11"));
  assert.ok(act.availableMonths.includes("2026-10"));
  assert.ok(act.availableMonths.includes("2026-09"));

  // 2. Preserved archive check (2026-09 & 2026-10) + Nov (2026-11)
  const septRes = await fetch(`${baseUrl}/api/board?month=2026-09&board=2026-09:u1631e-sally`, {
    headers: { "X-LR-Viewer": viewerToken },
  });
  const sept = await septRes.json();
  assert.equal(sept.posts.length, 10);
  assert.equal(sept.writable, false);
  const strengthStrong = sept.poll.find((p) => p.poll === "strength" && p.choice === 0);
  assert.equal(strengthStrong.count, 20);

  const novRes = await fetch(`${baseUrl}/api/board?month=2026-11`, {
    headers: { "X-LR-Viewer": viewerToken },
  });
  const nov = await novRes.json();
  assert.ok(nov.boards.some((b) => b.character === "u1646e-jessica"));
  assert.equal(nov.writable, true);

  // 3. Ranger info endpoint (snapshot + live fallback)
  const riRes = await fetch(`${baseUrl}/api/ranger-info?unit=u1650e-mi&lang=ja`);
  assert.equal(riRes.status, 200);
  const ri = await riRes.json();
  assert.equal(ri.unitCode, "u1650e-mi");
  assert.ok(ri.skills.length >= 2);

  const missingLive = await fetch(`${baseUrl}/api/ranger-info?unit=u9999e-none&lang=ja`);
  assert.equal(missingLive.status, 404);

  // 4. Write flow (profile, vote, post, reply validation, like, helpful)
  const headers = { "Content-Type": "application/json", "X-LR-Viewer": viewerToken };
  const profRes = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "profile", name: "テストレンジャー" }),
  });
  assert.equal(profRes.status, 200);

  const voteRes = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "vote", board: "2026-12:u1650e-mi", poll: "strength", choice: 0 }),
  });
  assert.equal(voteRes.status, 200);

  const postRes = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "post",
      board: "2026-12:u1650e-mi",
      body: "緑谷出久はかなり強い！",
      request: "req-post-1",
    }),
  });
  assert.equal(postRes.status, 200);
  const { id: postId } = await postRes.json();
  assert.ok(postId);

  // Duplicate request key is idempotent
  const postDup = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "post",
      board: "2026-12:u1650e-mi",
      body: "緑谷出久はかなり強い！",
      request: "req-post-1",
    }),
  });
  const dupJson = await postDup.json();
  assert.equal(dupJson.id, postId);

  // Replies reject URLs
  const badReply = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "post", board: "2026-12:u1650e-mi", parent: postId, body: "https://example.com" }),
  });
  assert.equal(badReply.status, 400);

  const goodReply = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "post", board: "2026-12:u1650e-mi", parent: postId, body: "同感です" }),
  });
  assert.equal(goodReply.status, 200);

  const likeRes = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "like", post: postId, liked: true }),
  });
  assert.equal(likeRes.status, 200);

  // 5. Image upload + retrieval
  const form = new FormData();
  form.set("board", "2026-12:u1650e-mi");
  form.set("body", "装備スクショ");
  form.set("file", new File([PNG_1X1], "shot.png", { type: "image/png" }));
  const upRes = await fetch(`${baseUrl}/api/upload`, {
    method: "PUT",
    headers: { "X-LR-Viewer": viewerToken },
    body: form,
  });
  assert.equal(upRes.status, 200);
  const { id: imgPostId } = await upRes.json();
  const imgGet = await fetch(`${baseUrl}/api/media?id=${encodeURIComponent(imgPostId)}`);
  assert.equal(imgGet.status, 200);
  assert.equal(imgGet.headers.get("content-type"), "image/png");

  // 6. Chunked video upload session
  const fakeMp4 = Buffer.alloc(1024, 0x41);
  const vsRes = await fetch(`${baseUrl}/api/upload/session`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      board: "2026-12:u1650e-mi",
      body: "実践動画テスト",
      name: "clip.mp4",
      type: "video/mp4",
      size: fakeMp4.length,
    }),
  });
  assert.equal(vsRes.status, 200);
  const vs = await vsRes.json();
  const vpRes = await fetch(`${baseUrl}/api/upload/part?id=${encodeURIComponent(vs.id)}&part=1`, {
    method: "PUT",
    headers: { "X-LR-Viewer": viewerToken, "Content-Type": "application/octet-stream" },
    body: fakeMp4,
  });
  assert.equal(vpRes.status, 200);
  const vcRes = await fetch(`${baseUrl}/api/upload/complete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: vs.id }),
  });
  assert.equal(vcRes.status, 200);
  const { id: vidPostId } = await vcRes.json();
  const vidGet = await fetch(`${baseUrl}/api/media?id=${encodeURIComponent(vidPostId)}`, {
    headers: { Range: "bytes=0-99" },
  });
  assert.equal(vidGet.status, 206);

  // 7. Owner login & pin moderation
  const badOwner = await fetch(`${baseUrl}/api/owner`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key: "wrong-pass" }),
  });
  assert.equal(badOwner.status, 403);

  const goodOwner = await fetch(`${baseUrl}/api/owner`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key: "test-owner-pass-2026" }),
  });
  assert.equal(goodOwner.status, 200);
  const { ownerToken } = await goodOwner.json();
  const pinRes = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers: { ...headers, "X-LR-Owner": ownerToken },
    body: JSON.stringify({ action: "moderate", operation: "pin", target: postId }),
  });
  assert.equal(pinRes.status, 200);

  const decCheck = await fetch(`${baseUrl}/api/board?month=2026-12&board=2026-12:u1650e-mi`, {
    headers: { "X-LR-Viewer": viewerToken, "X-LR-Owner": ownerToken },
  });
  const dec = await decCheck.json();
  const pinnedPost = dec.posts.find((p) => p.id === postId);
  assert.equal(pinnedPost.pinned, 1);
  assert.equal(pinnedPost.likes, 1);
  assert.equal(pinnedPost.replies, 1);

  // 8. Live ranger & equipment lookup fallback & cache
  const mockRi = await fetch(`${baseUrl}/api/ranger-info?unit=u1600e-mock&lang=ja`);
  assert.equal(mockRi.status, 200);
  const mockJson = await mockRi.json();
  assert.equal(mockJson.displayName, "モックキャラ");

  const eqStaticJa = await fetch(`${baseUrl}/api/equip-info?item=eq_2608_wpn_19&lang=ja`);
  assert.equal(eqStaticJa.status, 200);
  const eqStaticPayload = await eqStaticJa.json();
  assert.equal(eqStaticPayload.itemCode, "eq_2608_wpn_19");
  assert.equal(eqStaticPayload.grade, 9);
  assert.equal(eqStaticPayload.sourceUrl, "https://rangers.lerico.net/ja/equipment/eq_2608_wpn_19");
  assert.ok(Array.isArray(eqStaticPayload.basic) && eqStaticPayload.basic.length >= 1);
  assert.ok(Array.isArray(eqStaticPayload.skillPlus) && eqStaticPayload.skillPlus.length >= 1);
  assert.equal(eqStaticPayload.skillPlus[0].value, "+3.5秒");
  assert.equal(eqStaticPayload.skillPlus[0].step, "SKILL+5");
  assert.equal("switchCode" in eqStaticPayload, false);
  assert.equal("goodGearAttr" in eqStaticPayload, false);

  const eqStaticTh = await fetch(`${baseUrl}/api/equip-info?item=eq_2608_wpn_19&lang=th`);
  assert.equal(eqStaticTh.status, 200);
  const eqStaticThPayload = await eqStaticTh.json();
  assert.equal(eqStaticThPayload.sourceUrl, "https://rangers.lerico.net/en/equipment/eq_2608_wpn_19");

  const eqLive = await fetch(`${baseUrl}/api/equip-info?item=eq_mock_wpn_01&lang=ja`);
  assert.equal(eqLive.status, 200);
  const eqLiveJson = await eqLive.json();
  assert.equal(eqLiveJson.name, "モック武器");
  assert.equal(eqLiveJson.basic[0].value, "+80.0%");
  assert.equal(eqLiveJson.skillPlus[0].step, "+2.0%/SKILL+");

  const eqInvalid = await fetch(`${baseUrl}/api/equip-info?item=../bad&lang=ja`);
  assert.equal(eqInvalid.status, 400);
  const eqMissing = await fetch(`${baseUrl}/api/equip-info?item=eq_9999_wpn_99&lang=ja`);
  assert.equal(eqMissing.status, 404);

  // 9. Future month without releases falls back cleanly when ?month= is omitted
  const futureRes = await fetch(`${baseUrl}/api/board?month=2099-01`, {
    headers: { "X-LR-Viewer": viewerToken },
  });
  const futureExplicit = await futureRes.json();
  assert.equal(futureExplicit.boards.length, 0);
  const defaultRes = await fetch(`${baseUrl}/api/board`, {
    headers: { "X-LR-Viewer": viewerToken },
  });
  const defaultPayload = await defaultRes.json();
  assert.ok(defaultPayload.boards.length >= 1);

  // 10. Security & edge-case guards
  // Anonymous public activity must never mint/leak a cacheable viewerToken
  const anonActRes = await fetch(`${baseUrl}/api/activity?public=1`);
  assert.equal(anonActRes.status, 200);
  const anonAct = await anonActRes.json();
  assert.equal(anonAct.viewerToken, null);
  assert.equal(anonAct.unread, 0);
  assert.match(anonActRes.headers.get("cache-control") || "", /public/);

  // Without X-LR-Owner token, DB role='owner' alone must not grant owner moderation rights
  const noOwnerPin = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-LR-Viewer": viewerToken },
    body: JSON.stringify({ action: "moderate", operation: "unpin", target: postId }),
  });
  assert.equal(noOwnerPin.status, 403);

  // Invalid Range requests must return 416 instead of 500
  const badRange = await fetch(`${baseUrl}/api/media?id=${encodeURIComponent(vidPostId)}`, {
    headers: { Range: "bytes=99999-100000" },
  });
  assert.equal(badRange.status, 416);

  // Re-completing an already completed upload session is idempotent (no 500)
  const vcDup = await fetch(`${baseUrl}/api/upload/complete`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: vs.id }),
  });
  assert.equal(vcDup.status, 200);

  // Hidden media cannot be fetched by regular viewers (404), but owner can still fetch it
  const hideImg = await fetch(`${baseUrl}/api/board`, {
    method: "POST",
    headers: { ...headers, "X-LR-Owner": ownerToken },
    body: JSON.stringify({ action: "moderate", operation: "hide", target: imgPostId }),
  });
  assert.equal(hideImg.status, 200);
  const hiddenPublicGet = await fetch(`${baseUrl}/api/media?id=${encodeURIComponent(imgPostId)}`);
  assert.equal(hiddenPublicGet.status, 404);
  const hiddenOwnerGet = await fetch(`${baseUrl}/api/media?id=${encodeURIComponent(imgPostId)}`, {
    headers: { "X-LR-Owner": ownerToken },
  });
  assert.equal(hiddenOwnerGet.status, 200);

  // Repeated wrong owner passcode triggers 429 rate limit
  for (let i = 0; i < 5; i += 1) {
    const r = await fetch(`${baseUrl}/api/owner`, {
      method: "POST",
      headers,
      body: JSON.stringify({ key: `wrong-${i}` }),
    });
    assert.equal(r.status, 403);
  }
  const lockedOwner = await fetch(`${baseUrl}/api/owner`, {
    method: "POST",
    headers,
    body: JSON.stringify({ key: "test-owner-pass-2026" }),
  });
  assert.equal(lockedOwner.status, 429);
});

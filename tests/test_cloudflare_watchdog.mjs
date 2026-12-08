import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  dataNeedsCollection,
  getHealthSnapshot,
  hasActiveCollection,
  isCalendarAnchorWindow,
  isHourlyBaselineWindow,
  inspectDataHealth,
  runWatchdog,
} from "../infra/cloudflare-watchdog/src/index.mjs";
import {
  cancelStuckWorkflowRun,
  classifyWorkflowRun,
  STUCK_RUN_AFTER_MS,
} from "../infra/cloudflare-watchdog/src/run-liveness.mjs";


test("watchdog cron configuration matches the advertised 15-minute recovery schedule", () => {
  const wrangler = readFileSync(
    new URL("../infra/cloudflare-watchdog/wrangler.toml", import.meta.url),
    "utf8",
  );
  const source = readFileSync(
    new URL("../infra/cloudflare-watchdog/src/index.mjs", import.meta.url),
    "utf8",
  );

  assert.match(wrangler, /crons\s*=\s*\["\*\/15 \* \* \* \*"\]/);
  assert.match(source, /const SCHEDULE = "\*\/15 \* \* \* \*";/);
});


const NOW = Date.parse("2026-08-27T04:00:00Z");
const ENV = {
  GITHUB_REPOSITORY: "line-rangers-fan/line-rangers-pvp",
  DATA_URL: "https://line-rangers-fan.github.io/line-rangers-pvp/data/character_usage_health.json",
  GITHUB_ACTIONS_TOKEN: "test-token",
};

function healthyData(updatedAt, overrides = {}) {
  const pending = () => Object.fromEntries(["hour", "day", "week", "month"].map((period) => [period, {
    comparable: false, rank: null, occurrence_count: null, from_updated_at: null, interval_minutes: null,
  }]));
  return {
    schema_version: 11,
    updated_at: updatedAt,
    target_players: 200,
    sampled_players: 200,
    complete_target: true,
    character_slots: 200,
    unique_characters: 1,
    characters: [{
      unit_code: "u-a", rank: 1, occurrence_count: 200, player_count: 200, adoption_rate: 100,
      change: { periods: pending() },
      equipment_rankings: Object.fromEntries(["WEAPON", "ARMOR", "ACC"].map((kind) => [kind, {
        equipped_occurrence_count: 200, equipped_player_count: 200,
        items: [{item_code: `item-${kind}`, rank: 1, occurrence_count: 200, player_count: 200, change: {periods: pending()}}],
      }])),
    }],
    collection_quality: {
      sample_coverage: 100,
      equipment_fill_rate: 99.9,
      detail_fetch_failures: 0,
      invalid_player_records: 0,
      collection_duration_seconds: 42.5,
      detail_fetch_duration_seconds: 40,
    },
    comparison: {
      reference_mode: "jst_calendar_close_v1",
      calendar_date: new Date(Date.parse(updatedAt) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10),
      periods: {
        hour: { comparable: false },
        day: { comparable: false },
        week: { comparable: false },
        month: { comparable: false },
      },
    },
    ...overrides,
  };
}


function partialSummary(updatedAt, overrides = {}) {
  return healthySummary(updatedAt, {
    sampled_players: 199,
    character_slots: 1990,
    unique_characters: 75,
    complete_target: false,
    validated_full_sample: false,
    validated_publishable_sample: true,
    publication_mode: "partial_after_stale",
    collection_quality: {
      sample_coverage: 99.5,
      equipment_fill_rate: 99.6,
      detail_fetch_failures: 0,
      invalid_player_records: 0,
      collection_duration_seconds: 17.18,
      detail_fetch_duration_seconds: 16.44,
    },
    ...overrides,
  });
}


function healthySummary(updatedAt, overrides = {}) {
  const data = healthyData(updatedAt);
  return {
    health_schema_version: 1,
    source_schema_version: data.schema_version,
    updated_at: data.updated_at,
    target_players: data.target_players,
    sampled_players: data.sampled_players,
    character_slots: data.character_slots,
    unique_characters: data.unique_characters,
    complete_target: data.complete_target,
    validated_full_sample: true,
    collection_quality: data.collection_quality,
    comparison: data.comparison,
    ...overrides,
  };
}


function workflowRuns(runs = []) {
  return new Response(JSON.stringify({workflow_runs: runs}), {status: 200});
}


test("compact verified health summary preserves strict collection checks", () => {
  const now = Date.parse("2026-08-27T04:00:00Z");
  assert.equal(inspectDataHealth(healthySummary("2026-08-27T03:50:00Z"), now).status, "ok");
  assert.equal(
    inspectDataHealth(healthySummary("2026-08-27T03:50:00Z", {validated_full_sample: false}), now).status,
    "invalid_data",
  );
  assert.equal(
    inspectDataHealth(healthySummary("2026-08-27T03:50:00Z", {unique_characters: 0}), now).status,
    "invalid_data",
  );
});


test("workerd-compatible redirect mode preserves health and dispatch redirect guards", async (t) => {
  t.mock.method(console, "warn", () => {});
  const requests = [];
  const dataRedirect = await getHealthSnapshot(ENV, {
    nowMs: NOW,
    fetchImpl: async (url, options) => {
      // Mirrors workerd: unlike Node, it throws for redirect: "error".
      if (!["follow", "manual"].includes(options.redirect)) throw new TypeError("Invalid redirect value");
      assert.equal(options.redirect, "manual");
      requests.push(url);
      return new Response(null, {status: 302, headers: {Location: "https://untrusted.invalid/"}});
    },
  });
  assert.deepEqual(dataRedirect.read_error, {code: "http_error", http_status: 302});
  assert.equal(requests.length, 1);
  const calls = [];
  await assert.rejects(runWatchdog(ENV, {
    nowMs: NOW,
    fetchImpl: async (url, options) => {
      if (!["follow", "manual"].includes(options.redirect)) throw new TypeError("Invalid redirect value");
      assert.equal(options.redirect, "manual");
      calls.push(url);
      if (calls.length === 1) return new Response(JSON.stringify(healthySummary("2026-08-27T03:50:00Z")));
      return new Response(null, {status: 307, headers: {Location: "https://untrusted.invalid/"}});
    },
  }), /GitHub workflow dispatch failed: HTTP 307/);
  assert.equal(calls.length, 3);
  assert.equal(calls.some(url => url.includes("untrusted.invalid")), false);
});

test("fresh data does not dispatch GitHub outside the hourly baseline window", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    return new Response(
      JSON.stringify(healthyData("2026-08-27T03:50:00Z")),
      { status: 200 },
    );
  };

  const result = await runWatchdog(ENV, {
    fetchImpl,
    nowMs: Date.parse("2026-08-27T04:20:00Z"),
  });

  assert.deepEqual(result, { dispatched: false, reason: "fresh" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.redirect, "manual");
});


test("hourly baseline forces a collection even when current data is fresh", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(
        JSON.stringify(healthyData("2026-08-27T03:50:00Z")),
        { status: 200 },
      );
    }
    if (url.includes("/runs?")) return workflowRuns();
    return new Response(null, { status: 204 });
  };

  assert.equal(isHourlyBaselineWindow(NOW), true);
  assert.equal(isHourlyBaselineWindow(Date.parse("2026-08-27T04:20:00Z")), false);
  const result = await runWatchdog(ENV, { fetchImpl, nowMs: NOW });

  assert.deepEqual(result, { dispatched: true, reason: "hourly_baseline" });
  assert.deepEqual(JSON.parse(calls[3].options.body), {
    ref: "main",
    inputs: { force_collection: "true" },
  });
});


test("JST calendar close forces a verified baseline collection", async () => {
  const calls = [];
  const closeWindow = Date.parse("2026-08-30T13:05:00Z"); // 22:05 JST
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(
        JSON.stringify(healthyData("2026-08-30T12:50:00Z")),
        { status: 200 },
      );
    }
    if (url.includes("/runs?")) return workflowRuns();
    return new Response(null, { status: 204 });
  };

  assert.equal(isCalendarAnchorWindow(closeWindow), true);
  assert.equal(
    isCalendarAnchorWindow(Date.parse("2026-08-30T12:05:00Z")),
    false,
  );
  const result = await runWatchdog(ENV, { fetchImpl, nowMs: closeWindow });

  assert.deepEqual(result, { dispatched: true, reason: "calendar_anchor" });
  assert.equal(calls.length, 4);
  assert.deepEqual(JSON.parse(calls[3].options.body), {
    ref: "main",
    inputs: { force_collection: "true" },
  });
});


test("stale data dispatches the guarded collection workflow", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(
        JSON.stringify(healthyData("2026-08-27T02:54:00Z")),
        { status: 200 },
      );
    }
    if (url.includes("/runs?")) return workflowRuns();
    return new Response(null, { status: 204 });
  };

  const result = await runWatchdog(ENV, { fetchImpl, nowMs: NOW });

  assert.deepEqual(result, {
    dispatched: true,
    reason: "stale",
  });
  assert.equal(calls.length, 4);
  assert.match(calls[3].url, /update-character-usage\.yml\/dispatches$/);
  assert.equal(calls[3].options.method, "POST");
  assert.equal(
    calls[3].options.headers.Authorization,
    "Bearer test-token",
  );
});


test("missing and future timestamps request repair", () => {
  assert.equal(dataNeedsCollection({}, NOW), true);
  assert.equal(
    dataNeedsCollection(healthyData("2026-08-27T04:11:00Z"), NOW),
    true,
  );
});


test("an active collection suppresses duplicate repair dispatches", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({url, options});
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(
        JSON.stringify(healthyData("2026-08-27T02:54:00Z")),
        {status: 200},
      );
    }
    if (url.includes("/runs?")) {
      return workflowRuns([{head_branch: "main", status: "in_progress"}]);
    }
    throw new Error("dispatch should not be called");
  };

  assert.equal(
    await hasActiveCollection(ENV.GITHUB_REPOSITORY, ENV.GITHUB_ACTIONS_TOKEN, {fetchImpl}),
    true,
  );
  calls.length = 0;
  const result = await runWatchdog(ENV, {fetchImpl, nowMs: NOW});
  assert.deepEqual(result, {dispatched: false, reason: "collection_active"});
  assert.equal(calls.length, 3);
});


test("health snapshot reports freshness and age", async () => {
  const fetchImpl = async () => new Response(
    JSON.stringify(healthyData("2026-08-27T03:10:00Z")),
    { status: 200 },
  );

  const health = await getHealthSnapshot(ENV, { fetchImpl, nowMs: NOW });

  assert.deepEqual(health, {
    status: "ok",
    service: "line-rangers-pvp-watchdog",
    read_error: null,
    schedule: "*/15 * * * *",
    updated_at: "2026-08-27T03:10:00Z",
    age_minutes: 50,
    sampled_players: 200,
    target_players: 200,
    equipment_fill_rate: 99.9,
    detail_fetch_failures: 0,
    invalid_player_records: 0,
    collection_duration_seconds: 42.5,
    detail_fetch_duration_seconds: 40,
    stale_after_minutes: 60,
    checked_at: "2026-08-27T04:00:00.000Z",
  });
});


test("health inspection distinguishes stale and invalid data", () => {
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T02:54:00Z"),
      NOW,
    ).status,
    "stale",
  );
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T03:10:00Z", { schema_version: 9 }),
      NOW,
    ).status,
    "invalid_data",
  );
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T03:10:00Z", {
        comparison: {
          periods: {
            day: { comparable: false },
            week: { comparable: false },
            month: { comparable: false },
          },
        },
      }),
      NOW,
    ).status,
    "invalid_data",
  );
  assert.equal(inspectDataHealth({}, NOW).status, "unreadable");
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T04:11:00Z"),
      NOW,
    ).status,
    "invalid_timestamp",
  );
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T03:10:00Z", { sampled_players: 199 }),
      NOW,
    ).status,
    "invalid_data",
  );
  assert.equal(
    inspectDataHealth(
      healthyData("2026-08-27T03:10:00Z", {
        collection_quality: {
          ...healthyData("2026-08-27T03:10:00Z").collection_quality,
          detail_fetch_duration_seconds: 60,
          collection_duration_seconds: 30,
        },
      }),
      NOW,
    ).status,
    "invalid_data",
  );
  assert.equal(
    inspectDataHealth(
      healthySummary("2026-08-27T03:10:00Z", {
        collection_quality: {
          ...healthyData("2026-08-27T03:10:00Z").collection_quality,
          equipment_fill_rate: 0,
        },
      }),
      NOW,
    ).status,
    "invalid_data",
  );
});


test("fresh but incomplete data triggers repair", async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(
        JSON.stringify(healthyData("2026-08-27T03:50:00Z", {
          complete_target: false,
        })),
        { status: 200 },
      );
    }
    if (url.includes("/runs?")) return workflowRuns();
    return new Response(null, { status: 204 });
  };

  const result = await runWatchdog(ENV, { fetchImpl, nowMs: NOW });

  assert.deepEqual(result, { dispatched: true, reason: "invalid_data" });
  assert.equal(calls.length, 4);
});


test("watchdog rejects unsafe repository and data URL configuration", async () => {
  await assert.rejects(
    runWatchdog({ ...ENV, GITHUB_REPOSITORY: "owner/repo/extra" }),
    /owner\/repository/,
  );
  await assert.rejects(
    getHealthSnapshot({ ...ENV, DATA_URL: "http://example.test/data.json" }),
    /published ranking JSON URL/,
  );
  await assert.rejects(
    getHealthSnapshot({ ...ENV, DATA_URL: "https://example.test/data.json" }),
    /published ranking JSON URL/,
  );
});


test("oversized published data is treated as unreadable", async () => {
  const originalWarn = console.warn;
  console.warn = () => {};
  let health;
  try {
    health = await getHealthSnapshot(ENV, {
      fetchImpl: async () => new Response(
        "x".repeat(4 * 1024 * 1024 + 1),
        { status: 200 },
      ),
      nowMs: NOW,
    });
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(health.status, "unreadable");
});


test("collection exceeding the deadline requests a repair", () => {
  const data = healthyData("2026-08-27T03:50:00Z", {
    collection_quality: {
      ...healthyData("2026-08-27T03:50:00Z").collection_quality,
      collection_duration_seconds: 15 * 60 + 1,
    },
  });

  assert.equal(inspectDataHealth(data, NOW).status, "invalid_data");
});


test("healthy flags cannot hide corrupt counts or comparison fields", () => {
  const corruptions = [
    data => {data.characters[0].occurrence_count = -1;},
    data => {data.characters[0].occurrence_count = null;},
    data => {data.characters[0].player_count = 201;},
    data => {data.character_slots = 201;},
    data => {data.characters.push(structuredClone(data.characters[0]));},
    data => {data.characters[0].equipment_rankings.WEAPON.items[0].occurrence_count = -1;},
    data => {data.characters[0].equipment_rankings.WEAPON.items[0].player_count = 201;},
    data => {data.characters[0].equipment_rankings.WEAPON.items[0].occurrence_count = 199;},
    data => {delete data.characters[0].change.periods.hour;},
    data => {delete data.characters[0].equipment_rankings.WEAPON.items[0].change;},
    data => {data.comparison.calendar_date = "1900-01-01";},
    data => {data.comparison.periods.hour.comparable = true;},
    data => {data.target_players = data.sampled_players = 199;},
  ];
  for (const corrupt of corruptions) {
    const data = healthyData("2026-08-27T03:50:00Z");
    corrupt(data);
    assert.equal(inspectDataHealth(data, NOW).status, "invalid_data");
  }
});


test("invalid data forces repair outside hourly and closing windows", async () => {
  const data = healthyData("2026-08-27T04:15:00Z");
  data.characters[0].occurrence_count = -1;
  const calls = [];
  const result = await runWatchdog(ENV, {
    nowMs: Date.parse("2026-08-27T04:20:00Z"),
    fetchImpl: async (url, options) => {
      calls.push({url, options});
      if (url.startsWith(ENV.DATA_URL)) {
        return new Response(JSON.stringify(data), {status: 200});
      }
      if (url.includes("/runs?")) return workflowRuns();
      return new Response(null, {status: 204});
    },
  });
  assert.deepEqual(result, {dispatched: true, reason: "invalid_data"});
  assert.equal(JSON.parse(calls[3].options.body).inputs.force_collection, "true");
});


function attachPeriod(data, period, reference) {
  const interval = Math.round((Date.parse(data.updated_at) - Date.parse(reference)) / 6000) / 10;
  data.comparison.periods[period] = {
    comparable: true, updated_at: reference,
    calendar_date: new Date(Date.parse(reference) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10),
  };
  for (const character of data.characters) {
    const rows = [character, ...Object.values(character.equipment_rankings).flatMap(category => category.items)];
    for (const row of rows) row.change.periods[period] = {
      comparable: true, rank: 0, occurrence_count: 0, from_updated_at: reference, interval_minutes: interval,
    };
  }
}


test("valid hourly and fixed closing references remain healthy", () => {
  const data = healthyData("2026-08-30T22:00:00Z"); // Monday 07:00 JST
  attachPeriod(data, "hour", "2026-08-30T21:20:00Z");
  attachPeriod(data, "day", "2026-08-30T13:15:00Z");
  attachPeriod(data, "week", "2026-08-30T13:15:00Z");
  assert.equal(inspectDataHealth(data, Date.parse(data.updated_at)).status, "ok");
  for (const minutes of [30, 60, 90]) {
    attachPeriod(data, "hour", new Date(Date.parse(data.updated_at) - minutes * 60_000).toISOString());
    assert.equal(inspectDataHealth(data, Date.parse(data.updated_at)).status, "ok");
  }
  for (const minutes of [29, 91]) {
    attachPeriod(data, "hour", new Date(Date.parse(data.updated_at) - minutes * 60_000).toISOString());
    assert.equal(inspectDataHealth(data, Date.parse(data.updated_at)).status, "invalid_data");
  }
});


test("wrong close dates and unknown comparable deltas request repair", () => {
  const data = healthyData("2026-08-30T22:00:00Z");
  attachPeriod(data, "day", "2026-08-30T14:15:00Z");
  const badDate = structuredClone(data);
  badDate.comparison.periods.day.calendar_date = "1900-01-01";
  assert.equal(inspectDataHealth(badDate, Date.parse(data.updated_at)).status, "invalid_data");
  const nullDelta = structuredClone(data);
  nullDelta.characters[0].change.periods.day.occurrence_count = null;
  assert.equal(inspectDataHealth(nullDelta, Date.parse(data.updated_at)).status, "invalid_data");
  attachPeriod(data, "day", "2026-08-30T12:59:00Z");
  assert.equal(inspectDataHealth(data, Date.parse(data.updated_at)).status, "invalid_data");
});


test("Python microsecond timestamps do not cause a false rounding alarm", () => {
  const data = healthyData("2026-08-30T22:00:00.000000Z");
  attachPeriod(data, "hour", "2026-08-30T21:00:57.000500Z");
  for (const character of data.characters) {
    const rows = [character, ...Object.values(character.equipment_rankings).flatMap(category => category.items)];
    for (const row of rows) row.change.periods.hour.interval_minutes = 59.0;
  }
  assert.equal(inspectDataHealth(data, Date.parse(data.updated_at)).status, "ok");
});


test("source-stale data requests a repair even when the collection is recent", () => {
  const data = healthyData("2026-08-27T03:55:00Z");
  data.source_freshness = {
    stale: true,
    unchanged_since: "2026-08-27T00:00:00Z",
    unchanged_minutes: 235,
  };
  const now = Date.parse("2026-08-27T04:00:00Z");
  const health = inspectDataHealth(data, now);
  assert.equal(health.status, "source_stale");
  assert.equal(dataNeedsCollection(data, now), true);
});


test("a fresh verified partial sample does not request another collection", async () => {
  const nowMs = Date.parse("2026-08-27T04:20:00Z");
  const summary = partialSummary("2026-08-27T04:10:00Z");
  assert.equal(inspectDataHealth(summary, nowMs).status, "ok");
  const calls = [];
  const result = await runWatchdog(ENV, {
    nowMs,
    fetchImpl: async (url) => {
      calls.push(url);
      return new Response(JSON.stringify(summary), {status: 200});
    },
  });
  assert.deepEqual(result, {dispatched: false, reason: "fresh"});
  assert.equal(calls.length, 1);
});


test("the hourly baseline still collects a fresh partial sample", async () => {
  const summary = partialSummary("2026-08-27T03:50:00Z");
  const calls = [];
  const result = await runWatchdog(ENV, {
    nowMs: NOW,
    fetchImpl: async (url, options = {}) => {
      calls.push({url, options});
      if (url.startsWith(ENV.DATA_URL)) return new Response(JSON.stringify(summary), {status: 200});
      if (url.includes("/runs?")) return workflowRuns();
      return new Response(null, {status: 204});
    },
  });
  assert.deepEqual(result, {dispatched: true, reason: "hourly_baseline"});
  assert.equal(JSON.parse(calls[3].options.body).inputs.force_collection, "true");
});


test("a verified partial sample older than an hour requests repair", async () => {
  const nowMs = Date.parse("2026-08-27T04:20:00Z");
  const summary = partialSummary("2026-08-27T03:10:00Z");
  assert.equal(inspectDataHealth(summary, nowMs).status, "stale");
  const result = await runWatchdog(ENV, {
    nowMs,
    fetchImpl: async (url) => {
      if (url.startsWith(ENV.DATA_URL)) return new Response(JSON.stringify(summary), {status: 200});
      if (url.includes("/runs?")) return workflowRuns();
      return new Response(null, {status: 204});
    },
  });
  assert.deepEqual(result, {dispatched: true, reason: "stale"});
});


test("an unverified short sample is still invalid", () => {
  const summary = partialSummary("2026-08-27T04:10:00Z", {
    validated_publishable_sample: false,
  });
  assert.equal(inspectDataHealth(summary, Date.parse("2026-08-27T04:20:00Z")).status, "invalid_data");
});


test("the committed health summary is not treated as invalid while it is fresh", () => {
  const summary = JSON.parse(readFileSync(
    new URL("../docs/data/character_usage_health.json", import.meta.url),
    "utf8",
  ));
  const updated = Date.parse(summary.updated_at);
  const fresh = inspectDataHealth(summary, updated + 10 * 60_000);
  const aged = inspectDataHealth(summary, updated + 61 * 60_000);
  assert.notEqual(fresh.status, "invalid_data");
  assert.notEqual(fresh.status, "unreadable");
  if (summary.source_freshness?.stale === true || summary.comparison?.source_stale === true) {
    assert.equal(fresh.status, "source_stale");
  } else {
    assert.equal(fresh.status, "ok");
    assert.equal(aged.status, "stale");
    assert.equal(dataNeedsCollection(summary, updated + 10 * 60_000), false);
    assert.equal(dataNeedsCollection(summary, updated + 61 * 60_000), true);
  }
});


test("queued and in-progress runs older than 45 minutes are stuck", () => {
  const nowMs = Date.parse("2026-12-08T05:00:00Z");
  const recent = new Date(nowMs - 10 * 60_000).toISOString();
  const old = new Date(nowMs - STUCK_RUN_AFTER_MS - 60_000).toISOString();
  assert.equal(classifyWorkflowRun({
    head_branch: "main", status: "queued", created_at: recent,
  }, nowMs), "active");
  assert.equal(classifyWorkflowRun({
    head_branch: "main", status: "queued", created_at: old,
  }, nowMs), "stuck");
  assert.equal(classifyWorkflowRun({
    head_branch: "main", status: "in_progress", run_started_at: recent, created_at: old,
  }, nowMs), "active");
  assert.equal(classifyWorkflowRun({
    head_branch: "main", status: "in_progress", run_started_at: old, created_at: old,
  }, nowMs), "stuck");
  assert.equal(classifyWorkflowRun({
    head_branch: "main", status: "in_progress",
  }, nowMs), "active");
  assert.equal(classifyWorkflowRun({
    head_branch: "feature", status: "queued", created_at: old,
  }, nowMs), "ignore");
});


test("a queued run older than 45 minutes is cancelled and does not block repair", async () => {
  const nowMs = Date.parse("2026-08-27T04:20:00Z");
  const created = new Date(nowMs - STUCK_RUN_AFTER_MS - 60_000).toISOString();
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({url, options});
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(JSON.stringify(healthyData("2026-08-27T02:00:00Z")), {status: 200});
    }
    if (url.includes("/runs?")) {
      return workflowRuns([{
        id: 47899825158,
        head_branch: "main",
        status: "queued",
        created_at: created,
        run_started_at: created,
      }]);
    }
    if (url.endsWith("/cancel")) return new Response(null, {status: 202});
    if (url.includes("/dispatches")) return new Response(null, {status: 204});
    throw new Error(`unexpected ${url}`);
  };
  const result = await runWatchdog(ENV, {fetchImpl, nowMs});
  assert.deepEqual(result, {dispatched: true, reason: "stale"});
  const cancel = calls.find((call) => call.url.endsWith("/47899825158/cancel"));
  assert.equal(cancel.options.redirect, "manual");
  assert.equal(calls.some((call) => call.url.endsWith("/force-cancel")), false);
});


test("failed cancellation still allows a repair dispatch", async () => {
  const nowMs = Date.parse("2026-08-27T04:20:00Z");
  const created = new Date(nowMs - 3 * 60 * 60_000).toISOString();
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push(url);
    if (url.startsWith(ENV.DATA_URL)) {
      return new Response(JSON.stringify(healthyData("2026-08-27T02:00:00Z")), {status: 200});
    }
    if (url.includes("/runs?")) {
      return workflowRuns([{
        id: 55,
        head_branch: "main",
        status: "queued",
        created_at: created,
      }]);
    }
    if (url.endsWith("/cancel")) return new Response(null, {status: 302, headers: {Location: "https://untrusted.invalid/steal"}});
    if (url.endsWith("/force-cancel")) return new Response(null, {status: 403});
    if (url.includes("/dispatches")) return new Response(null, {status: 204});
    throw new Error(`unexpected ${url}`);
  };
  const result = await runWatchdog(ENV, {fetchImpl, nowMs});
  assert.deepEqual(result, {dispatched: true, reason: "stale"});
  assert.equal(calls.some((url) => url.includes("untrusted.invalid")), false);
  assert.equal(calls.some((url) => url.endsWith("/55/force-cancel")), true);
});


test("a recently queued run still suppresses a duplicate dispatch", async () => {
  const nowMs = Date.parse("2026-08-27T04:20:00Z");
  const created = new Date(nowMs - 10 * 60_000).toISOString();
  const result = await runWatchdog(ENV, {
    nowMs,
    fetchImpl: async (url) => {
      if (url.startsWith(ENV.DATA_URL)) {
        return new Response(JSON.stringify(healthyData("2026-08-27T02:00:00Z")), {status: 200});
      }
      if (url.includes("/runs?")) {
        return workflowRuns([{
          id: 7,
          head_branch: "main",
          status: "queued",
          created_at: created,
        }]);
      }
      throw new Error(`unexpected ${url}`);
    },
  });
  assert.deepEqual(result, {dispatched: false, reason: "collection_active"});
});


test("cancel requests do not follow redirects", async () => {
  const calls = [];
  const cancelled = await cancelStuckWorkflowRun(
    {id: 9, head_branch: "main", status: "queued"},
    {
      repository: ENV.GITHUB_REPOSITORY,
      token: "test-token",
      fetchImpl: async (url, options) => {
        calls.push({url, redirect: options.redirect});
        return new Response(null, {status: 302, headers: {Location: "https://untrusted.invalid/"}});
      },
    },
  );
  assert.equal(cancelled, false);
  assert.deepEqual(calls.map((call) => call.redirect), ["manual", "manual"]);
  assert.equal(calls.some((call) => call.url.includes("untrusted.invalid")), false);
});

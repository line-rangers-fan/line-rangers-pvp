import {appendFileSync} from "node:fs";

import {
  cancelStuckWorkflowRun,
  partitionWorkflowRuns,
  workflowRunsUrl,
} from "../infra/cloudflare-watchdog/src/run-liveness.mjs";

const token = process.env.GITHUB_TOKEN || "";
const repository = process.env.GITHUB_REPOSITORY || "";
const workflowFile = process.env.WORKFLOW_FILE || "update-character-usage.yml";
const outputPath = process.env.GITHUB_OUTPUT || "";

function writeActive(active) {
  const line = `active=${active ? "true" : "false"}\n`;
  if (outputPath) appendFileSync(outputPath, line);
  process.stdout.write(line);
}

async function readRunPage(status) {
  const response = await fetch(workflowRunsUrl(repository, workflowFile, {status}), {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "line-rangers-pvp-watchdog",
    },
    redirect: "manual",
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`Workflow run lookup was redirected: HTTP ${response.status}`);
  }
  if (!response.ok) {
    throw new Error(`Workflow run lookup failed: HTTP ${response.status}`);
  }
  const body = await response.json();
  if (!Array.isArray(body?.workflow_runs)) {
    throw new Error("Workflow run lookup returned an unexpected payload.");
  }
  return body.workflow_runs;
}

async function main() {
  if (!token || !repository) {
    throw new Error("GITHUB_TOKEN and GITHUB_REPOSITORY are required.");
  }
  const byId = new Map();
  const pages = [await readRunPage(undefined)];
  for (const status of ["queued", "in_progress"]) {
    try {
      pages.push(await readRunPage(status));
    } catch {
      console.warn(
        `Could not list ${status} runs; continuing with the runs already read.`,
      );
    }
  }
  for (const runs of pages) {
    for (const run of runs) {
      if (run?.id != null) byId.set(String(run.id), run);
    }
  }
  const {active, stuck} = partitionWorkflowRuns([...byId.values()], Date.now());
  for (const run of stuck) {
    const cancelled = await cancelStuckWorkflowRun(run, {
      repository,
      token,
      fetchImpl: fetch,
    });
    console.log(
      `stuck run ${run.id} status=${run.status} cancel=${cancelled ? "requested" : "failed"}`,
    );
  }
  if (stuck.length > 0) {
    console.log(
      `Ignored ${stuck.length} stuck run(s) older than 45 minutes so collection can continue.`,
    );
  }
  writeActive(active.length > 0);
}

// Fail open: an inspection problem must not disable recovery.
main().catch((error) => {
  console.warn("Could not inspect active workflow runs; dispatch remains enabled.");
  console.warn(error instanceof Error ? error.message : "inspection failed");
  try {
    writeActive(false);
  } catch {
    // The caller still treats a failed step as fail-open only when this
    // process exits successfully. Keep the exit code at 0 below.
  }
  process.exitCode = 0;
});

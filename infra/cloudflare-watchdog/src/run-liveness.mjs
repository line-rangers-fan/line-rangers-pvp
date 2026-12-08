// A run that never leaves GitHub's queue, or stays in progress past the
// collector's own deadline, must not block the next recovery dispatch.
export const ACTIVE_WORKFLOW_STATUSES = new Set([
  "requested",
  "waiting",
  "pending",
  "queued",
  "in_progress",
]);

const QUEUED_LIKE_STATUSES = new Set([
  "requested",
  "waiting",
  "pending",
  "queued",
]);

export const STUCK_RUN_AFTER_MS = 45 * 60 * 1000;

const REPOSITORY_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const WORKFLOW_FILE_PATTERN = /^[\w.-]+\.ya?ml$/;

export function classifyWorkflowRun(run, nowMs) {
  if (!run || run.head_branch !== "main") return "ignore";
  if (!ACTIVE_WORKFLOW_STATUSES.has(run.status)) return "ignore";
  const queuedLike = QUEUED_LIKE_STATUSES.has(run.status);
  // Queued-like runs have not started: age them from creation. An in-progress
  // run ages from when GitHub actually assigned a runner.
  const stamp = Date.parse(queuedLike ? run.created_at || "" : run.run_started_at || "");
  if (!Number.isFinite(stamp)) return "active";
  if (nowMs - stamp >= STUCK_RUN_AFTER_MS) return "stuck";
  return "active";
}


export function partitionWorkflowRuns(runs, nowMs) {
  const active = [];
  const stuck = [];
  const seen = new Set();
  for (const run of runs || []) {
    const id = run?.id == null ? null : String(run.id);
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const kind = classifyWorkflowRun(run, nowMs);
    if (kind === "active") active.push(run);
    else if (kind === "stuck") stuck.push(run);
  }
  return {active, stuck};
}


export function workflowRunsUrl(repository, workflowFile, {status} = {}) {
  if (!REPOSITORY_PATTERN.test(repository)) {
    throw new Error("Invalid repository for workflow inspection.");
  }
  if (!WORKFLOW_FILE_PATTERN.test(workflowFile)) {
    throw new Error("Invalid workflow file for inspection.");
  }
  const url = new URL(
    `https://api.github.com/repos/${repository}/actions/workflows/${workflowFile}/runs`,
  );
  url.searchParams.set("branch", "main");
  url.searchParams.set("per_page", "30");
  if (status) url.searchParams.set("status", status);
  return url.toString();
}


function cancelAccepted(response) {
  return response?.status === 202 || response?.status === 204 || response?.status === 409;
}


export async function cancelStuckWorkflowRun(
  run,
  {
    repository,
    token,
    fetchImpl,
    userAgent = "line-rangers-pvp-watchdog",
    timeoutMs = 12_000,
  } = {},
) {
  const id = String(run?.id ?? "");
  if (!/^[0-9]+$/.test(id) || !REPOSITORY_PATTERN.test(repository || "")) return false;
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": userAgent,
  };
  const post = async (action) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(
        `https://api.github.com/repos/${repository}/actions/runs/${id}/${action}`,
        {
          method: "POST",
          headers,
          body: "{}",
          redirect: "manual",
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }
  };
  try {
    const cancelled = await post("cancel");
    if (cancelAccepted(cancelled)) return true;
    // A redirect is not a successful cancel, and it must not be followed.
    // force-cancel is a new request to the GitHub runs API, not to Location.
    const forced = await post("force-cancel");
    if (forced && forced.status >= 300 && forced.status < 400) return false;
    return cancelAccepted(forced);
  } catch {
    return false;
  }
}

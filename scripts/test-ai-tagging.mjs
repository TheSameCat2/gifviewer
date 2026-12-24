#!/usr/bin/env node
/**
 * End-to-end test for AI auto-tagging against a mock LM Studio server.
 *
 * Requires the dev server on http://localhost:3000.
 * Run: node scripts/test-ai-tagging.mjs
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const APP = process.env.APP_URL || "http://localhost:3000";
const MOCK_PORT = Number(process.env.MOCK_PORT || 4599);
const DB_PATH = process.env.DB_PATH_OVERRIDE || path.join(ROOT, "data", "gifviewer.db");

const results = [];
function check(condition, label, detail = "") {
  results.push({ ok: Boolean(condition), label, detail });
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
  if (!condition) throw new Error(`Assertion failed: ${label}${detail ? ` (${detail})` : ""}`);
}

async function api(pathname, init = {}) {
  const res = await fetch(`${APP}${pathname}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers || {}) },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 120_000, intervalMs = 250, label = "condition" } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await fn();
    if (value) return value;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function resetAiState(db) {
  db.exec(`
    DELETE FROM ai_job_items;
    DELETE FROM ai_jobs;
    DELETE FROM media_tags;
    UPDATE media SET ai_tagged_at = NULL, ai_model = NULL, ai_notes = NULL;
  `);
}

/**
 * Snapshot everything the test mutates so the developer's real AI tags/jobs
 * and settings survive the run.
 */
function snapshotAiState(db) {
  return {
    media: db
      .prepare("SELECT id, ai_tagged_at, ai_model, ai_notes FROM media")
      .all(),
    mediaTags: db.prepare("SELECT * FROM media_tags").all(),
    jobs: db.prepare("SELECT * FROM ai_jobs").all(),
    jobItems: db.prepare("SELECT * FROM ai_job_items").all(),
    settings: db.prepare("SELECT * FROM app_settings").all(),
  };
}

function restoreAiState(db, snapshot) {
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM ai_job_items").run();
    db.prepare("DELETE FROM ai_jobs").run();
    db.prepare("DELETE FROM media_tags").run();
    const restoreMedia = db.prepare(
      "UPDATE media SET ai_tagged_at = ?, ai_model = ?, ai_notes = ? WHERE id = ?"
    );
    for (const row of snapshot.media) {
      restoreMedia.run(row.ai_tagged_at, row.ai_model, row.ai_notes, row.id);
    }
    const insertMediaTag = db.prepare(
      "INSERT OR IGNORE INTO media_tags (media_id, tag_id, source, confidence, updated_at) VALUES (?, ?, ?, ?, ?)"
    );
    for (const row of snapshot.mediaTags) {
      insertMediaTag.run(
        row.media_id,
        row.tag_id,
        row.source ?? "manual",
        row.confidence ?? null,
        row.updated_at ?? null
      );
    }
    const insertJob = db.prepare(
      `INSERT INTO ai_jobs (id, status, scope_json, total, processed, succeeded, failed, skipped, tags_applied,
                            batch_size, model, base_url, current_media_id, error_message, retry_of, heartbeat_at,
                            created_at, started_at, paused_at, finished_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of snapshot.jobs) {
      insertJob.run(
        row.id, row.status, row.scope_json, row.total, row.processed, row.succeeded,
        row.failed, row.skipped, row.tags_applied, row.batch_size, row.model,
        row.base_url, row.current_media_id, row.error_message, row.retry_of,
        row.heartbeat_at, row.created_at, row.started_at, row.paused_at,
        row.finished_at, row.updated_at
      );
    }
    const insertItem = db.prepare(
      `INSERT INTO ai_job_items (id, job_id, media_id, status, attempts, error, tags_json,
                                 raw_response, duration_ms, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const row of snapshot.jobItems) {
      insertItem.run(
        row.id, row.job_id, row.media_id, row.status, row.attempts, row.error,
        row.tags_json, row.raw_response, row.duration_ms, row.created_at, row.updated_at
      );
    }
    db.prepare("DELETE FROM app_settings").run();
    const insertSetting = db.prepare(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)"
    );
    for (const row of snapshot.settings) {
      insertSetting.run(row.key, row.value, row.updated_at);
    }
  });
  tx();
}

function tagNames(db) {
  return db
    .prepare(
      `SELECT t.name, mt.source, mt.confidence
       FROM media_tags mt JOIN tags t ON t.id = mt.tag_id
       ORDER BY t.name`
    )
    .all();
}

async function main() {
  const health = await api("/api/health");
  check(health.ok, "app health endpoint reachable");

  const db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");
  const snapshot = snapshotAiState(db);

  const folder = db
    .prepare("SELECT id FROM folders WHERE path = 'test'")
    .get();
  check(Boolean(folder), "test media folder indexed (run a scan first)");

  // Seed the vocabulary (idempotent).
  const seed1 = await api("/api/tags/seed", { method: "POST" });
  check(seed1.ok, "starter vocabulary seeded");
  const seed2 = await api("/api/tags/seed", { method: "POST" });
  check(seed2.ok && seed2.json.inserted === 0, "seeding is idempotent");

  resetAiState(db);

  // Start mock LM Studio.
  const mock = spawn(process.execPath, [path.join(__dirname, "mock-lmstudio.mjs"), String(MOCK_PORT)], {
    env: { ...process.env, MOCK_DELAY_MS: "180", MOCK_429_COUNT: "2" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  mock.stdout.on("data", (d) => process.stdout.write(`[mock] ${d}`));
  mock.stderr.on("data", (d) => process.stderr.write(`[mock] ${d}`));

  try {
    const rejectedFile = await api("/api/ai/settings", {
      method: "PUT",
      body: JSON.stringify({ baseUrl: "file:///etc/passwd" }),
    });
    check(rejectedFile.status === 400, "non-http endpoint URL is rejected");

    const rejectedMeta = await api("/api/ai/settings", {
      method: "PUT",
      body: JSON.stringify({ baseUrl: "http://169.254.169.254/latest/meta-data" }),
    });
    check(rejectedMeta.status === 400, "metadata endpoint URL is rejected");

    const rejectedModels = await api(
      `/api/ai/models?baseUrl=${encodeURIComponent("http://169.254.169.254")}`
    );
    check(
      rejectedModels.json?.ok === false && !/ECONN|fetch failed/i.test(rejectedModels.json?.error || ""),
      "model listing refuses link-local addresses without connecting",
      rejectedModels.json?.error || rejectedModels.text
    );

    await waitFor(
      async () => {
        try {
          const res = await fetch(`http://127.0.0.1:${MOCK_PORT}/v1/models`);
          return res.ok;
        } catch {
          return false;
        }
      },
      { timeoutMs: 10_000, label: "mock server" }
    );
    check(true, "mock LM Studio is up");

    const settings = {
      baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`,
      apiKey: "",
      model: "qwen-test-vl",
      batchSize: 4,
      montageFrames: 4,
      montageColumns: 2,
      imageMaxDim: 768,
      maxTags: 8,
      minConfidence: 0,
      temperature: 0,
      maxTokens: 256,
      timeoutSecs: 45,
      jsonMode: true,
      includeExistingTags: true,
      promptNotes: "",
      batchDelayMs: 120,
      maxConsecutiveFailures: 5,
      defaultScope: "folder",
      defaultFolderId: folder.id,
      defaultLimit: 0,
    };

    const save = await api("/api/ai/settings", {
      method: "PUT",
      body: JSON.stringify(settings),
    });
    check(save.ok && save.json.settings.model === "qwen-test-vl", "AI settings saved");
    check(
      save.json.settings.baseUrl === `http://127.0.0.1:${MOCK_PORT}`,
      "saving a /v1 URL keeps the origin",
      save.json.settings.baseUrl
    );
    check(save.json.settings.concurrency === 1, "concurrency defaults to 1");

    const models = await api(
      `/api/ai/models?baseUrl=${encodeURIComponent(settings.baseUrl)}`
    );
    check(
      models.ok && models.json.models.some((m) => m.id === "qwen-test-vl" && m.vision),
      "model list shows the test vision model"
    );

    const test = await api("/api/ai/test", {
      method: "POST",
      body: JSON.stringify(settings),
    });
    check(test.ok && test.json.ok && test.json.visionOk, "connection + vision probe succeeds", test.json.sample || test.json.error);
    const statusAfterTest = await api("/api/ai/status");
    check(
      statusAfterTest.json?.connection?.ok === true,
      "status stays connected when the saved URL was entered with /v1",
      statusAfterTest.json?.connection?.error || ""
    );

    const mediaCount = db
      .prepare("SELECT COUNT(*) AS c FROM media WHERE folder_id = ?")
      .get(folder.id).c;
    check(mediaCount > 5, "test folder has enough media", `${mediaCount} items`);

    // --- Start job, then pause/resume ---
    const start = await api("/api/ai/jobs", {
      method: "POST",
      body: JSON.stringify({
        scope: { type: "folder", folderId: folder.id, limit: 0 },
      }),
    });
    check(start.status === 202 && start.json.job?.id > 0, "job started", `#${start.json?.job?.id}`);
    const jobId = start.json.job.id;

    await waitFor(
      async () => {
        const status = await api("/api/ai/status");
        return status.json?.activeJob?.processed >= 2 && status.json.activeJob.id === jobId;
      },
      { timeoutMs: 60_000, label: "job progress before pause" }
    );

    const paused = await api(`/api/ai/jobs/${jobId}/action`, {
      method: "POST",
      body: JSON.stringify({ action: "pause" }),
    });
    check(paused.ok && paused.json.job.status === "paused", "pause accepted");

    const pausedState = await waitFor(
      async () => {
        const status = await api("/api/ai/status");
        const job = status.json?.activeJob;
        return job?.id === jobId && job.status === "paused" ? job : null;
      },
      { timeoutMs: 30_000, label: "paused status" }
    );
    check(
      pausedState.processed < pausedState.total,
      "pause stopped before the whole queue",
      `${pausedState.processed}/${pausedState.total}`
    );

    const resume = await api(`/api/ai/jobs/${jobId}/action`, {
      method: "POST",
      body: JSON.stringify({ action: "resume" }),
    });
    check(resume.ok && resume.json.job.status === "running", "resume accepted");

    const completed = await waitFor(
      async () => {
        const status = await api("/api/ai/status");
        const job = status.json?.activeJob;
        if (job && job.id === jobId) return null;
        const detail = await api(`/api/ai/jobs/${jobId}`);
        return detail.json?.job?.status === "completed" ? detail.json.job : null;
      },
      { timeoutMs: 120_000, label: "job completion after resume" }
    );
    check(completed.succeeded === completed.total, "all queued items succeeded", `${completed.succeeded}/${completed.total}`);
    check(completed.failed === 0, "no failures");
    check(completed.tagsApplied > 0, "tags were applied", `${completed.tagsApplied} tag links`);

    const tagged = db
      .prepare("SELECT COUNT(*) AS c FROM media WHERE ai_tagged_at IS NOT NULL")
      .get().c;
    check(tagged === mediaCount, "every media item marked AI-tagged", `${tagged}/${mediaCount}`);

    const names = tagNames(db);
    const nameSet = new Set(names.map((n) => n.name));
    check(nameSet.has("white"), "model tag applied: white");
    check(nameSet.has("showing-off"), "model tag applied: showing-off");
    check(nameSet.has("large boobs"), "alias resolved: big tits -> large boobs");
    check(!nameSet.has("not-a-real-tag"), "unknown model tags are ignored");
    check(
      names.every((n) => n.source === "ai"),
      "media_tags recorded source='ai'"
    );

    const detail = await api(`/api/ai/jobs/${jobId}`);
    check(detail.ok && detail.json.job.items.length === mediaCount, "job detail lists every item");
    const doneItems = detail.json.job.items.filter((i) => i.status === "done");
    check(doneItems.length === mediaCount, "every item status is done");
    check(doneItems.every((i) => i.tags.length > 0), "each item recorded its applied tags");

    const montage = await fetch(`${APP}/api/ai/montage/${detail.json.job.items[0].mediaId}`);
    const montageType = montage.headers.get("content-type") || "";
    const montageBytes = (await montage.arrayBuffer()).byteLength;
    check(
      montage.ok && montageType.includes("image/jpeg") && montageBytes > 5_000,
      "montage preview endpoint returns a JPEG",
      `${montageBytes} bytes`
    );

    // --- Tag definition CRUD ---
    const created = await api("/api/tags", {
      method: "POST",
      body: JSON.stringify({
        name: "test-temp-tag",
        description: "Temporary tag created by the e2e test.",
        category: "Other",
        aliases: "temp alias",
        aiEnabled: true,
      }),
    });
    check(created.status === 201, "tag create works");
    const tagId = created.json.tag.id;

    const patched = await api(`/api/tags/${tagId}`, {
      method: "PATCH",
      body: JSON.stringify({ description: "Updated description sent to the AI." }),
    });
    check(
      patched.ok && patched.json.tag.description.includes("Updated"),
      "tag description update works"
    );
    const dup = await api("/api/tags", {
      method: "POST",
      body: JSON.stringify({ name: "test-temp-tag" }),
    });
    check(dup.status === 409, "duplicate tag rejected");
    const deleted = await api(`/api/tags/${tagId}`, { method: "DELETE" });
    check(deleted.ok, "tag delete works");

    // --- Stop path ---
    resetAiState(db);
    const start2 = await api("/api/ai/jobs", {
      method: "POST",
      body: JSON.stringify({
        scope: { type: "folder", folderId: folder.id, limit: 0 },
      }),
    });
    check(start2.status === 202, "second job started");
    const job2 = start2.json.job.id;
    await waitFor(
      async () => {
        const status = await api("/api/ai/status");
        return status.json?.activeJob?.id === job2 && status.json.activeJob.processed >= 1;
      },
      { timeoutMs: 60_000, label: "second job progress" }
    );
    const stopped = await api(`/api/ai/jobs/${job2}/action`, {
      method: "POST",
      body: JSON.stringify({ action: "stop" }),
    });
    check(stopped.ok, "stop accepted");
    const cancelled = await waitFor(
      async () => {
        const detail = await api(`/api/ai/jobs/${job2}`);
        return detail.json?.job?.status === "cancelled" ? detail.json.job : null;
      },
      { timeoutMs: 60_000, label: "cancelled job" }
    );
    check(
      cancelled.skipped > 0,
      "stop marked remaining items skipped",
      `${cancelled.skipped} skipped, ${cancelled.processed}/${cancelled.total} processed`
    );

    // --- Failure path: unreachable endpoint fails the job after the threshold ---
    await api("/api/ai/settings", {
      method: "PUT",
      body: JSON.stringify({ ...settings, baseUrl: "http://127.0.0.1:1", maxConsecutiveFailures: 1 }),
    });
    const start3 = await api("/api/ai/jobs", {
      method: "POST",
      body: JSON.stringify({ scope: { type: "folder", folderId: folder.id, limit: 3 } }),
    });
    check(start3.status === 202, "failure-path job started");
    const job3 = start3.json.job.id;
    const failedJob = await waitFor(
      async () => {
        const detail = await api(`/api/ai/jobs/${job3}`);
        return ["failed", "completed"].includes(detail.json?.job?.status)
          ? detail.json.job
          : null;
      },
      { timeoutMs: 90_000, label: "failed job" }
    );
    check(failedJob.status === "failed", "unreachable endpoint fails the job", failedJob.errorMessage || "");

    console.log("\nAll AI tagging end-to-end checks passed.");
  } finally {
    mock.kill("SIGTERM");
    // Restore the developer's real AI tags, jobs, and settings exactly as they
    // were before the test.
    try {
      restoreAiState(db, snapshot);
    } catch (error) {
      console.error("Failed to restore pre-test AI state:", error);
    }
    db.close();
  }
}

main().catch((error) => {
  console.error("\nE2E TEST FAILED:", error.message);
  process.exitCode = 1;
});

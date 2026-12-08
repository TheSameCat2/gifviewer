/**
 * Persistent job/queue helpers for AI auto-tagging.
 *
 * A job snapshots the media ids it will process into `ai_job_items`, so a
 * pause/resume or a server restart can continue exactly where it left off.
 */
import { getDb } from "@/lib/db";
import { getDescendantFolderIds } from "@/lib/db/folders";
import type { MediaRow } from "@/lib/db/media";
import type {
  AiJobDetail,
  AiJobItemSummary,
  AiJobStatus,
  AiJobSummary,
  AiScope,
  AiSettings,
} from "./types";

interface AiJobRow {
  id: number;
  status: AiJobStatus;
  scope_json: string;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  tags_applied: number;
  batch_size: number;
  model: string;
  base_url: string;
  current_media_id: number | null;
  current_filename: string | null;
  error_message: string | null;
  retry_of: number | null;
  heartbeat_at: string | null;
  created_at: string;
  started_at: string | null;
  paused_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

const JOB_SELECT = `
  SELECT j.*, m.filename AS current_filename
  FROM ai_jobs j
  LEFT JOIN media m ON m.id = j.current_media_id
`;

function parseScope(json: string): AiScope {
  try {
    const parsed = JSON.parse(json) as AiScope;
    return parsed && typeof parsed === "object" ? parsed : { type: "all" };
  } catch {
    return { type: "all" };
  }
}

function toSummary(row: AiJobRow): AiJobSummary {
  return {
    id: row.id,
    status: row.status,
    scope: parseScope(row.scope_json),
    total: row.total,
    processed: row.processed,
    succeeded: row.succeeded,
    failed: row.failed,
    skipped: row.skipped,
    tagsApplied: row.tags_applied,
    model: row.model,
    baseUrl: row.base_url,
    currentMediaId: row.current_media_id,
    currentFilename: row.current_filename,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    heartbeatAt: row.heartbeat_at,
  };
}

export function getJobSummary(id: number): AiJobSummary | null {
  const db = getDb();
  const row = db.prepare(`${JOB_SELECT} WHERE j.id = ?`).get(id) as
    | AiJobRow
    | undefined;
  return row ? toSummary(row) : null;
}

export function getJobInternal(id: number): AiJobRow | null {
  const db = getDb();
  const row = db.prepare("SELECT *, NULL AS current_filename FROM ai_jobs WHERE id = ?").get(id) as
    | AiJobRow
    | undefined;
  return row ?? null;
}

export function listJobs(limit = 10): AiJobSummary[] {
  const db = getDb();
  const rows = db
    .prepare(`${JOB_SELECT} ORDER BY j.id DESC LIMIT ?`)
    .all(limit) as AiJobRow[];
  return rows.map(toSummary);
}

export function getActiveJob(): AiJobSummary | null {
  const db = getDb();
  const row = db
    .prepare(
      `${JOB_SELECT} WHERE j.status IN ('queued','running','paused','stopping') ORDER BY j.id DESC LIMIT 1`
    )
    .get() as AiJobRow | undefined;
  return row ? toSummary(row) : null;
}

export function getJobDetail(id: number, itemLimit = 200): AiJobDetail | null {
  const summary = getJobSummary(id);
  if (!summary) return null;
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT i.id, i.job_id, i.media_id, i.status, i.attempts, i.error,
              i.tags_json, i.duration_ms, m.filename
       FROM ai_job_items i
       LEFT JOIN media m ON m.id = i.media_id
       WHERE i.job_id = ?
       ORDER BY CASE i.status
                  WHEN 'failed' THEN 0
                  WHEN 'running' THEN 1
                  ELSE 2
                END,
                i.id DESC
       LIMIT ?`
    )
    .all(id, itemLimit) as Array<{
    id: number;
    job_id: number;
    media_id: number;
    status: AiJobItemSummary["status"];
    attempts: number;
    error: string | null;
    tags_json: string | null;
    duration_ms: number | null;
    filename: string | null;
  }>;

  const items: AiJobItemSummary[] = rows.map((row) => {
    let tags: string[] = [];
    try {
      const parsed = JSON.parse(row.tags_json ?? "[]");
      if (Array.isArray(parsed)) {
        tags = parsed
          .map((t) => (typeof t === "string" ? t : t?.name))
          .filter((t): t is string => typeof t === "string");
      }
    } catch {
      tags = [];
    }
    return {
      id: row.id,
      jobId: row.job_id,
      mediaId: row.media_id,
      filename: row.filename,
      status: row.status,
      attempts: row.attempts,
      error: row.error,
      tags,
      durationMs: row.duration_ms,
    };
  });

  return { ...summary, items };
}

export function getJobErrors(
  id: number,
  limit = 10
): Array<{ mediaId: number; filename: string | null; error: string }> {
  const db = getDb();
  return db
    .prepare(
      `SELECT i.media_id AS mediaId, m.filename, i.error
       FROM ai_job_items i
       LEFT JOIN media m ON m.id = i.media_id
       WHERE i.job_id = ? AND i.status = 'failed' AND i.error IS NOT NULL
       ORDER BY i.id DESC LIMIT ?`
    )
    .all(id, limit) as Array<{ mediaId: number; filename: string | null; error: string }>;
}

/** Resolve the media ids a new job should process. */
export function resolveScopeMediaIds(
  scope: AiScope,
  retryOf?: number
): number[] {
  const db = getDb();
  let rows: { id: number }[] = [];

  if (scope.mediaIds && scope.mediaIds.length > 0) {
    const placeholders = scope.mediaIds.map(() => "?").join(", ");
    rows = db
      .prepare(`SELECT id FROM media WHERE id IN (${placeholders}) ORDER BY id`)
      .all(...scope.mediaIds) as { id: number }[];
  } else if (scope.type === "failed") {
    if (!retryOf) throw new Error("Retry scope requires a previous job");
    rows = db
      .prepare(
        `SELECT i.media_id AS id
         FROM ai_job_items i
         WHERE i.job_id = ? AND i.status = 'failed'
         ORDER BY i.id`
      )
      .all(retryOf) as { id: number }[];
  } else if (scope.type === "folder") {
    if (!scope.folderId) throw new Error("Folder scope requires a folder");
    const folderIds = [scope.folderId, ...getDescendantFolderIds(scope.folderId)];
    const placeholders = folderIds.map(() => "?").join(", ");
    rows = db
      .prepare(
        `SELECT id FROM media WHERE folder_id IN (${placeholders}) ORDER BY id`
      )
      .all(...folderIds) as { id: number }[];
  } else if (scope.type === "untagged") {
    // ai_tagged_at is the skip marker. resetAiAppliedTags clears it so a
    // later untagged job processes the library again.
    rows = db
      .prepare(
        "SELECT id FROM media WHERE ai_tagged_at IS NULL ORDER BY id"
      )
      .all() as { id: number }[];
  } else {
    rows = db.prepare("SELECT id FROM media ORDER BY id").all() as {
      id: number;
    }[];
  }

  const limit = Math.max(0, Math.floor(scope.limit ?? 0));
  return (limit > 0 ? rows.slice(0, limit) : rows).map((r) => r.id);
}

/** Create a queued job and snapshot its queue items. Returns the job id. */
export function createJob(
  scope: AiScope,
  settings: AiSettings,
  mediaIds: number[],
  retryOf?: number
): number {
  const db = getDb();
  const insertJob = db.prepare(
    `INSERT INTO ai_jobs (status, scope_json, total, batch_size, model, base_url, retry_of)
     VALUES ('queued', ?, ?, ?, ?, ?, ?)`
  );
  const insertItem = db.prepare(
    `INSERT OR IGNORE INTO ai_job_items (job_id, media_id) VALUES (?, ?)`
  );
  let jobId = 0;
  const tx = db.transaction(() => {
    const result = insertJob.run(
      JSON.stringify(scope),
      mediaIds.length,
      settings.batchSize,
      settings.model,
      settings.baseUrl,
      retryOf ?? null
    );
    jobId = Number(result.lastInsertRowid);
    for (const mediaId of mediaIds) {
      insertItem.run(jobId, mediaId);
    }
  });
  tx();
  return jobId;
}

const ALLOWED_JOB_FIELDS = new Set([
  "status",
  "error_message",
  "started_at",
  "paused_at",
  "finished_at",
  "heartbeat_at",
  "current_media_id",
]);

/** Update a job column; timestamps are ISO strings. */
export function updateJob(
  id: number,
  fields: Partial<{
    status: AiJobStatus;
    error_message: string | null;
    started_at: string | null;
    paused_at: string | null;
    finished_at: string | null;
    heartbeat_at: string | null;
    current_media_id: number | null;
    updated_at: string;
  }>
): void {
  const db = getDb();
  const sets: string[] = [];
  const values: Array<string | number | null> = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!ALLOWED_JOB_FIELDS.has(key)) continue;
    sets.push(`${key} = ?`);
    values.push(value as string | number | null);
  }
  if (sets.length === 0) return;
  sets.push("updated_at = datetime('now')");
  db.prepare(`UPDATE ai_jobs SET ${sets.join(", ")} WHERE id = ?`).run(
    ...values,
    id
  );
}

export function incrementJobCounters(
  id: number,
  counters: Partial<{
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
    tags_applied: number;
  }>
): void {
  const db = getDb();
  const allowed = new Set([
    "processed",
    "succeeded",
    "failed",
    "skipped",
    "tags_applied",
  ]);
  const sets: string[] = [];
  const values: number[] = [];
  for (const [key, value] of Object.entries(counters)) {
    if (!allowed.has(key) || typeof value !== "number" || !Number.isFinite(value) || value === 0) {
      continue;
    }
    sets.push(`${key} = ${key} + ?`);
    values.push(value);
  }
  if (sets.length === 0) return;
  sets.push("heartbeat_at = datetime('now')", "updated_at = datetime('now')");
  db.prepare(`UPDATE ai_jobs SET ${sets.join(", ")} WHERE id = ?`).run(
    ...values,
    id
  );
}

/** Next media rows to process, including rows left 'running' by a crash. */
export function getNextPendingMedia(
  jobId: number,
  limit: number
): MediaRow[] {
  const db = getDb();
  if (limit <= 0) return [];
  return db
    .prepare(
      `SELECT m.*
       FROM ai_job_items i
       JOIN media m ON m.id = i.media_id
       WHERE i.job_id = ? AND i.status IN ('pending','running')
       ORDER BY i.id
       LIMIT ?`
    )
    .all(jobId, limit) as MediaRow[];
}

export function markRunningItemsPending(jobId: number): void {
  const db = getDb();
  db.prepare(
    `UPDATE ai_job_items SET status = 'pending', updated_at = datetime('now')
     WHERE job_id = ? AND status = 'running'`
  ).run(jobId);
}

export function markItemRunning(itemJobId: number, mediaId: number): void {
  const db = getDb();
  db.prepare(
    `UPDATE ai_job_items
     SET status = 'running', attempts = attempts + 1, error = NULL, updated_at = datetime('now')
     WHERE job_id = ? AND media_id = ?`
  ).run(itemJobId, mediaId);
}

export function markItemDone(
  jobId: number,
  mediaId: number,
  tags: string[],
  rawResponse: string,
  durationMs: number
): void {
  const db = getDb();
  db.prepare(
    `UPDATE ai_job_items
     SET status = 'done', tags_json = ?, raw_response = ?, duration_ms = ?, updated_at = datetime('now')
     WHERE job_id = ? AND media_id = ?`
  ).run(JSON.stringify(tags), rawResponse.slice(0, 4000), durationMs, jobId, mediaId);
}

export function markItemFailed(
  jobId: number,
  mediaId: number,
  error: string,
  durationMs: number
): void {
  const db = getDb();
  db.prepare(
    `UPDATE ai_job_items
     SET status = 'failed', error = ?, duration_ms = ?, updated_at = datetime('now')
     WHERE job_id = ? AND media_id = ?`
  ).run(error.slice(0, 1000), durationMs, jobId, mediaId);
}

export function markPendingSkipped(jobId: number): number {
  const db = getDb();
  const result = db
    .prepare(
      `UPDATE ai_job_items SET status = 'skipped', updated_at = datetime('now')
       WHERE job_id = ? AND status IN ('pending','running')`
    )
    .run(jobId);
  return result.changes;
}

export function pendingItemCount(jobId: number): number {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS c FROM ai_job_items
       WHERE job_id = ? AND status IN ('pending','running')`
    )
    .get(jobId) as { c: number };
  return row.c;
}

/** Mark jobs left running by a previous server process as paused. */
export function recoverStaleJobs(activeJobIds: number[]): number[] {
  const db = getDb();
  const running = db
    .prepare("SELECT id FROM ai_jobs WHERE status IN ('running','queued')")
    .all() as { id: number }[];
  const stale = running
    .map((r) => r.id)
    .filter((id) => !activeJobIds.includes(id));
  if (stale.length === 0) return [];
  const update = db.prepare(
    `UPDATE ai_jobs
     SET status = 'paused', paused_at = datetime('now'), updated_at = datetime('now'),
         error_message = COALESCE(error_message, 'Server restarted while this job was running; press Resume to continue.')
     WHERE id = ?`
  );
  const tx = db.transaction(() => {
    for (const id of stale) update.run(id);
  });
  tx();
  return stale;
}

/** Most recent job that has failed items, for the Retry action. */
export function findLastJobWithFailures(): AiJobSummary | null {
  const db = getDb();
  const row = db
    .prepare(
      `${JOB_SELECT} WHERE j.failed > 0 ORDER BY j.id DESC LIMIT 1`
    )
    .get() as AiJobRow | undefined;
  return row ? toSummary(row) : null;
}

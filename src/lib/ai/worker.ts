/**
 * In-process worker for AI auto-tagging jobs.
 *
 * Next.js runs one Node process, so a module singleton is enough. The runner
 * map lives on `globalThis` to survive development HMR reloads. Job state is
 * persisted in SQLite so pause/resume and restarts are safe.
 */
import { getDb } from "@/lib/db";
import { getMediaById, getTagsForMedia } from "@/lib/db/media";
import { buildVocabularyIndex, getAiVocabulary } from "@/lib/db/tags";
import { describeError } from "./client";
import { assertEndpointUrl } from "./endpoint";
import { getAiSettings } from "./settings";
import { buildSystemPrompt, tagMediaWithModel } from "./tagging";
import type { AiJobSummary, AiScope, AiSettings, TagDefinition } from "./types";
import {
  createJob,
  findLastJobWithFailures,
  getActiveJob,
  getJobInternal,
  getJobSummary,
  getNextPendingMedia,
  incrementJobCounters,
  markItemDone,
  markItemFailed,
  markItemRunning,
  markPendingSkipped,
  markRunningItemsPending,
  pendingItemCount,
  resolveScopeMediaIds,
  updateJob,
} from "./jobs";

interface Runner {
  abort: AbortController;
}

interface WorkerGlobal {
  __gifviewerAiRunners?: Map<number, Runner>;
}

const workerGlobal = globalThis as unknown as WorkerGlobal;

function runners(): Map<number, Runner> {
  if (!workerGlobal.__gifviewerAiRunners) {
    workerGlobal.__gifviewerAiRunners = new Map();
  }
  return workerGlobal.__gifviewerAiRunners;
}

export function activeRunnerIds(): number[] {
  return Array.from(runners().keys());
}

export function isRunnerActive(jobId: number): boolean {
  return runners().has(jobId);
}

function nowIso(): string {
  return new Date().toISOString();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Run `worker` over `items` with at most `concurrency` calls in flight.
 * The first thrown error stops new work and is rethrown after in-flight calls finish.
 */
async function mapPool<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  let firstError: unknown = null;
  const width = Math.min(
    Math.max(1, Number.isFinite(concurrency) ? Math.round(concurrency) : 1),
    items.length
  );
  const runners = Array.from(
    { length: width },
    async () => {
      while (firstError === null) {
        const index = next;
        next += 1;
        if (index >= items.length) return;
        try {
          await worker(items[index]);
        } catch (error) {
          if (firstError === null) firstError = error;
          return;
        }
      }
    }
  );
  await Promise.all(runners);
  if (firstError !== null) throw firstError;
}

/**
 * Create a job from a scope and start it in the background.
 * Throws if another job is already active or the scope is empty.
 */
export function startAiJob(scope: AiScope): AiJobSummary {
  const existing = getActiveJob();
  if (existing) {
    throw new Error(
      `Job #${existing.id} is already ${existing.status}. Pause, stop, or finish it before starting another.`
    );
  }

  const settings = getAiSettings();
  assertEndpointUrl(settings.baseUrl);
  if (!settings.model.trim()) {
    throw new Error("No model selected. Load a vision model in LM Studio and pick it in Settings.");
  }
  const vocabulary = getAiVocabulary();
  if (vocabulary.length === 0) {
    throw new Error("No AI-enabled tags in the vocabulary. Add tags in the tag editor first.");
  }

  const mediaIds = resolveScopeMediaIds(scope);
  if (mediaIds.length === 0) {
    throw new Error(
      scope.type === "untagged"
        ? "No untagged media matches this scope. Everything has already been processed."
        : "No media matches this scope."
    );
  }

  const jobId = createJob(scope, settings, mediaIds);
  launch(jobId);
  return getJobSummary(jobId)!;
}

/** Re-enqueue the failed items of a finished job as a fresh job. */
export function retryFailedItems(jobId: number): AiJobSummary {
  const existing = getActiveJob();
  if (existing) {
    throw new Error(`Job #${existing.id} is already ${existing.status}.`);
  }
  const source = getJobSummary(jobId);
  if (!source) throw new Error("Job not found");
  const mediaIds = resolveScopeMediaIds({ type: "failed" }, jobId);
  if (mediaIds.length === 0) throw new Error("That job has no failed items");
  const settings = getAiSettings();
  const newJobId = createJob(
    { type: "failed", mediaIds, limit: 0 },
    settings,
    mediaIds,
    jobId
  );
  launch(newJobId);
  return getJobSummary(newJobId)!;
}

function launch(jobId: number): void {
  if (runners().has(jobId)) return;
  const controller = new AbortController();
  runners().set(jobId, { abort: controller });
  void runJob(jobId, controller.signal)
    .catch((error) => {
      console.error(`[ai-worker] job ${jobId} crashed:`, error);
      try {
        updateJob(jobId, {
          status: "failed",
          error_message: describeError(error),
          finished_at: nowIso(),
        });
      } catch {
        // Ignore secondary failures.
      }
    })
    .finally(() => {
      runners().delete(jobId);
    });
}

async function runJob(jobId: number, signal: AbortSignal): Promise<void> {
  const job = getJobInternal(jobId);
  if (!job) return;
  if (job.status === "queued") {
    updateJob(jobId, {
      status: "running",
      started_at: job.started_at ?? nowIso(),
      heartbeat_at: nowIso(),
    });
  } else if (job.status !== "running") {
    if (job.status === "stopping") finalizeCancelled(jobId);
    return;
  }
  markRunningItemsPending(jobId);

  let consecutiveFailures = 0;

  try {
    while (!signal.aborted) {
      const current = getJobInternal(jobId);
      if (!current || current.status !== "running") break;

      // Re-read each batch so dashboard edits apply without restarting the job.
      const settings = getAiSettings();
      const vocabulary = getAiVocabulary();
      const batch = getNextPendingMedia(jobId, settings.batchSize);
      if (batch.length === 0) {
        const remaining = pendingItemCount(jobId);
        if (remaining === 0) {
          updateJob(jobId, {
            status: "completed",
            finished_at: nowIso(),
            current_media_id: null,
            heartbeat_at: nowIso(),
          });
        }
        break;
      }

      const systemPrompt = buildSystemPrompt(settings, vocabulary);
      const vocabularyIndex = buildVocabularyIndex(vocabulary);

      await mapPool(batch, settings.concurrency, async (media) => {
        const before = getJobInternal(jobId);
        if (!before || before.status !== "running" || signal.aborted) return;
        const ok = await processMediaItem(
          jobId,
          media.id,
          settings,
          vocabulary,
          signal,
          systemPrompt,
          vocabularyIndex
        );
        if (ok) {
          consecutiveFailures = 0;
        } else {
          consecutiveFailures += 1;
          if (
            settings.maxConsecutiveFailures > 0 &&
            consecutiveFailures >= settings.maxConsecutiveFailures
          ) {
            throw new Error(
              `Aborting after ${consecutiveFailures} consecutive failures. Last error: ${getJobInternal(jobId)?.error_message ?? "unknown"}`
            );
          }
        }
      });

      const after = getJobInternal(jobId);
      if (!after || after.status !== "running" || signal.aborted) break;
      if (settings.batchDelayMs > 0) {
        await sleep(settings.batchDelayMs, signal);
      }
    }
  } catch (error) {
    const aborted = signal.aborted || (error instanceof Error && error.name === "AbortError");
    if (aborted) {
      finalizeCancelled(jobId);
    } else {
      const skipped = markPendingSkipped(jobId);
      if (skipped > 0) {
        incrementJobCounters(jobId, { skipped, processed: skipped });
      }
      updateJob(jobId, {
        status: "failed",
        error_message: describeError(error),
        finished_at: nowIso(),
        current_media_id: null,
      });
    }
  } finally {
    const final = getJobInternal(jobId);
    if (final && final.status === "stopping") {
      finalizeCancelled(jobId);
    }
  }
}

function finalizeCancelled(jobId: number): void {
  const skipped = markPendingSkipped(jobId);
  if (skipped > 0) {
    incrementJobCounters(jobId, { skipped, processed: skipped });
  }
  updateJob(jobId, {
    status: "cancelled",
    finished_at: nowIso(),
    current_media_id: null,
  });
}

/** Run one media item; returns true on success, false on a per-item failure. */
async function processMediaItem(
  jobId: number,
  mediaId: number,
  settings: AiSettings,
  vocabulary: TagDefinition[],
  signal: AbortSignal,
  systemPrompt?: string,
  vocabularyIndex?: ReturnType<typeof buildVocabularyIndex>
): Promise<boolean> {
  const media = getMediaById(mediaId);
  if (!media) {
    markItemFailed(jobId, mediaId, "Media no longer exists", 0);
    incrementJobCounters(jobId, { processed: 1, failed: 1 });
    return false;
  }

  markItemRunning(jobId, mediaId);
  updateJob(jobId, { current_media_id: mediaId, heartbeat_at: nowIso() });
  const started = Date.now();

  try {
    const existingTags = settings.includeExistingTags
      ? getTagsForMedia(mediaId).map((t) => t.name)
      : [];
    const result = await tagMediaWithModel(media, settings, vocabulary, {
      existingTags,
      signal,
      systemPrompt,
      vocabularyIndex,
    });
    markItemDone(
      jobId,
      mediaId,
      result.applied.map((t) => t.name),
      result.rawContent,
      Date.now() - started
    );
    incrementJobCounters(jobId, {
      processed: 1,
      succeeded: 1,
      tags_applied: result.applied.length,
    });
    updateJob(jobId, { current_media_id: null });
    return true;
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) {
      throw error;
    }
    const message = describeError(error);
    markItemFailed(jobId, mediaId, message, Date.now() - started);
    incrementJobCounters(jobId, { processed: 1, failed: 1 });
    updateJob(jobId, {
      error_message: message,
      current_media_id: null,
    });
    console.warn(`[ai-worker] media ${mediaId} failed: ${message}`);
    return false;
  }
}

/** Pause after the item currently in flight (state is persisted immediately). */
export function pauseAiJob(jobId: number): AiJobSummary {
  const job = getJobInternal(jobId);
  if (!job) throw new Error("Job not found");
  if (!["queued", "running"].includes(job.status)) {
    throw new Error(`Cannot pause a ${job.status} job`);
  }
  updateJob(jobId, { status: "paused", paused_at: nowIso() });
  return getJobSummary(jobId)!;
}

export function resumeAiJob(jobId: number): AiJobSummary {
  const job = getJobInternal(jobId);
  if (!job) throw new Error("Job not found");
  if (job.status !== "paused") throw new Error(`Cannot resume a ${job.status} job`);
  assertEndpointUrl(getAiSettings().baseUrl);
  const active = getActiveJob();
  if (active && active.id !== jobId) {
    throw new Error(`Job #${active.id} is already active`);
  }
  updateJob(jobId, {
    status: "running",
    paused_at: null,
    error_message: job.error_message?.startsWith("Server restarted") ? null : job.error_message,
    heartbeat_at: nowIso(),
  });
  markRunningItemsPending(jobId);
  launch(jobId);
  return getJobSummary(jobId)!;
}

/** Stop a job: aborts the in-flight model request and marks remaining items skipped. */
export function stopAiJob(jobId: number): AiJobSummary {
  const job = getJobInternal(jobId);
  if (!job) throw new Error("Job not found");
  if (["completed", "failed", "cancelled"].includes(job.status)) {
    throw new Error(`Job is already ${job.status}`);
  }
  updateJob(jobId, { status: "stopping" });
  const runner = runners().get(jobId);
  if (runner) {
    runner.abort.abort();
  } else {
    finalizeCancelled(jobId);
  }
  return getJobSummary(jobId)!;
}

/** Last finished job with failures, used by the dashboard retry button. */
export function lastFailedJob(): AiJobSummary | null {
  return findLastJobWithFailures();
}

/** Database handle kept for future diagnostics; ensures the DB is initialized. */
export function ensureWorkerDb(): void {
  getDb();
}

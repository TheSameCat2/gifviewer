/**
 * Aggregated payload consumed by the AI dashboard (single polling endpoint).
 */
import { getAllFolders } from "@/lib/db/folders";
import {
  getAiLibraryStats,
  getTagCounts,
  getTopTagStats,
} from "@/lib/db/tags";
import { getAiSettings, getCachedConnection } from "./settings";
import {
  getActiveJob,
  getJobErrors,
  getJobSummary,
  listJobs,
  recoverStaleJobs,
} from "./jobs";
import { normalizeApiRoot } from "./endpoint";
import { activeRunnerIds } from "./worker";
import type { AiFolderOption, AiStatusResponse } from "./types";

function sameEndpoint(left?: string, right?: string): boolean {
  if (!left || !right) return false;
  try {
    return normalizeApiRoot(left) === normalizeApiRoot(right);
  } catch {
    return false;
  }
}

export function getAiStatusResponse(): AiStatusResponse {
  // A job marked running without an in-process runner was interrupted by a
  // server restart; surface it as paused so the dashboard can resume it.
  recoverStaleJobs(activeRunnerIds());

  const activeJob = getActiveJob();
  const recentJobs = listJobs(8);
  const lastJobWithError =
    recentJobs.find((job) => job.errorMessage) ?? null;
  const failedItems = activeJob ? getJobErrors(activeJob.id, 5) : [];

  const folders: AiFolderOption[] = getAllFolders().map((folder) => ({
    id: folder.id,
    name: folder.name || "/",
    path: folder.path || "/",
  }));

  const connection = getCachedConnection();
  const settings = getAiSettings();
  if (connection.baseUrl && !sameEndpoint(connection.baseUrl, settings.baseUrl)) {
    connection.ok = false;
    connection.error = `Settings point at ${settings.baseUrl}; test the connection again.`;
  }

  return {
    settings,
    connection,
    vocabulary: getTagCounts(),
    library: getAiLibraryStats(),
    activeJob,
    recentJobs,
    tagStats: getTopTagStats(12),
    folders,
    lastError:
      lastJobWithError?.errorMessage ??
      (failedItems[0]?.error ? failedItems[0].error : null),
  };
}

/** Detail for one job plus its most recent failures. */
export function getAiJobDetailPayload(jobId: number) {
  const job = getJobSummary(jobId);
  if (!job) return null;
  return {
    job,
    errors: getJobErrors(jobId, 20),
  };
}

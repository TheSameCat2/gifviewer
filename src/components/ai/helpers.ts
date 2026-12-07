/**
 * Formatting helpers shared by the AI auto-tagging dashboard.
 *
 * Server timestamps come from SQLite (`datetime('now')`, `YYYY-MM-DD HH:MM:SS`
 * in UTC) or from `new Date().toISOString()` for job lifecycle fields, so both
 * shapes need parsing. Keep all date rendering on the client to avoid
 * hydration mismatches.
 */
import type {
  AiFolderOption,
  AiJobStatus,
  AiJobSummary,
  AiScope,
} from "@/lib/ai/types";

export type BadgeVariant =
  | "default"
  | "secondary"
  | "destructive"
  | "outline"
  | "ghost";

const SQLITE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/;

/** Parse a SQLite or ISO timestamp, treating naive values as UTC. */
export function parseTimestamp(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = SQLITE_TIMESTAMP.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  timeStyle: "medium",
});

/** "Dec 7, 2026, 11:28 AM" (local time) or an em dash when missing. */
export function formatDateTime(value: string | null | undefined): string {
  const date = parseTimestamp(value);
  return date ? dateTimeFormatter.format(date) : "—";
}

/** "11:28:03 AM" (local time) or an em dash when missing. */
export function formatTime(value: string | null | undefined): string {
  const date = parseTimestamp(value);
  return date ? timeFormatter.format(date) : "—";
}

/** Compact human duration: "820 ms", "42s", "3m 5s", "2h 4m". */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return "—";
  }
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} ms`;
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins < 60) return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

/** Locale-grouped integer, e.g. 12,480. */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  return value.toLocaleString();
}

export const JOB_STATUS_LABEL: Record<AiJobStatus, string> = {
  queued: "Queued",
  running: "Running",
  paused: "Paused",
  stopping: "Stopping",
  cancelled: "Cancelled",
  completed: "Completed",
  failed: "Failed",
};

export function statusBadgeVariant(status: AiJobStatus): BadgeVariant {
  switch (status) {
    case "running":
    case "completed":
      return "default";
    case "queued":
    case "paused":
    case "stopping":
      return "secondary";
    case "failed":
      return "destructive";
    case "cancelled":
      return "outline";
    default:
      return "outline";
  }
}

/** Human-readable label for a job scope. */
export function formatScope(
  scope: AiScope,
  folders: AiFolderOption[] = []
): string {
  let label: string;
  switch (scope.type) {
    case "untagged":
      label = "Untagged only";
      break;
    case "folder": {
      const folder = folders.find((entry) => entry.id === scope.folderId);
      label = folder
        ? `Folder: ${folder.path}`
        : `Folder #${scope.folderId ?? "?"}`;
      break;
    }
    case "failed":
      label = "Failed items";
      break;
    case "all":
    default:
      label = "All media";
      break;
  }
  if (scope.limit && scope.limit > 0) {
    label += ` · limit ${formatNumber(scope.limit)}`;
  }
  return label;
}

export interface JobProgressMetrics {
  percent: number;
  remaining: number;
  elapsedMs: number;
  /** Items per minute measured from the job start. */
  ratePerMinute: number | null;
  etaMs: number | null;
}

/** Derive progress bar / ETA numbers for a job at a given instant. */
export function computeJobProgress(
  job: AiJobSummary,
  now: number
): JobProgressMetrics {
  const percent =
    job.total > 0 ? Math.min(100, (job.processed / job.total) * 100) : 0;
  const remaining = Math.max(0, job.total - job.processed);
  const started = parseTimestamp(job.startedAt);
  const finished = parseTimestamp(job.finishedAt);
  const elapsedMs = started
    ? Math.max(0, (finished ? finished.getTime() : now) - started.getTime())
    : 0;
  const ratePerMinute =
    started && elapsedMs > 0 ? job.processed / (elapsedMs / 60_000) : null;
  const etaMs =
    ratePerMinute && ratePerMinute > 0
      ? (remaining / ratePerMinute) * 60_000
      : null;
  return { percent, remaining, elapsedMs, ratePerMinute, etaMs };
}

/** True for statuses where the worker is actively moving. */
export function isActiveStatus(status: AiJobStatus | undefined | null): boolean {
  return status === "running" || status === "queued" || status === "stopping";
}

/** Busy action currently in flight on the dashboard. */
export type BusyAction =
  | "start"
  | "pause"
  | "resume"
  | "stop"
  | "retry-failed"
  | "save"
  | null;

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RefreshCwIcon,
  SparklesIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConnectionCard } from "./ConnectionCard";
import { ErrorsCard } from "./ErrorsCard";
import { JobCard } from "./JobCard";
import { LibraryCard } from "./LibraryCard";
import { RecentJobsCard } from "./RecentJobsCard";
import { SettingsCard } from "./SettingsCard";
import { useAiStatus } from "./useAiStatus";
import { formatTime, isActiveStatus, type BusyAction } from "./helpers";
import { cn } from "@/lib/utils";
import type {
  AiJobItemSummary,
  AiJobSummary,
  AiSettings,
} from "@/lib/ai/types";

function DashboardSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading the AI dashboard…</span>
      <div className="h-9 animate-pulse rounded-lg bg-muted" />
      <div className="h-44 animate-pulse rounded-xl bg-muted" />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="h-72 animate-pulse rounded-xl bg-muted lg:col-span-2" />
        <div className="h-72 animate-pulse rounded-xl bg-muted" />
      </div>
    </div>
  );
}

/** Client dashboard: polling, settings state, job actions. */
export function AiDashboard() {
  const {
    status,
    loading,
    error: statusError,
    refresh,
    lastUpdatedAt,
  } = useAiStatus();

  const [form, setForm] = useState<AiSettings | null>(null);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failedItems, setFailedItems] = useState<AiJobItemSummary[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const formInitialized = useRef(false);

  // Seed the editable form once from the first status payload. Later polls must
  // not clobber unsaved edits.
  useEffect(() => {
    if (!status || formInitialized.current) return;
    formInitialized.current = true;
    setForm(status.settings);
  }, [status]);

  const activeJob = status?.activeJob ?? null;
  const activeJobId = activeJob?.id ?? null;
  const activeJobFailed = activeJob?.failed ?? 0;
  const activeJobStatus = activeJob?.status ?? null;
  const live = isActiveStatus(activeJobStatus);

  // Ticker so ETA / elapsed keep moving between status polls.
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [live]);

  // Pull per-item error details while the active job has failures.
  useEffect(() => {
    if (!activeJobId || activeJobFailed === 0) {
      setFailedItems([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`/api/ai/jobs/${activeJobId}`, {
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = (await response.json().catch(() => null)) as
          | { job?: { items?: AiJobItemSummary[] } }
          | null;
        const items =
          payload?.job?.items?.filter((item) => item.status === "failed") ?? [];
        if (!cancelled) setFailedItems(items);
      } catch {
        // Non-fatal: the status payload still carries the latest error.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeJobId, activeJobFailed]);

  const patchForm = useCallback((patch: Partial<AiSettings>) => {
    setForm((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const saveSettings = useCallback(
    async (settings: AiSettings): Promise<AiSettings> => {
      const response = await fetch("/api/ai/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; settings?: AiSettings; error?: string }
        | null;
      if (!response.ok || !payload?.settings) {
        throw new Error(
          payload?.error ?? `Failed to save settings (${response.status})`
        );
      }
      return payload.settings;
    },
    []
  );

  const handleStart = useCallback(async () => {
    if (!form) return;
    setBusy("start");
    setActionError(null);
    setNotice(null);
    try {
      const saved = await saveSettings(form);
      setForm(saved);
      const scope = {
        type:
          saved.defaultScope === "failed"
            ? ("untagged" as const)
            : saved.defaultScope,
        folderId:
          saved.defaultScope === "folder" ? saved.defaultFolderId : null,
        limit: saved.defaultLimit,
      };
      const response = await fetch("/api/ai/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; job?: AiJobSummary; error?: string }
        | null;
      if (!response.ok || !payload?.job) {
        throw new Error(
          payload?.error ?? `Failed to start the job (${response.status})`
        );
      }
      setNotice(
        `Started job #${payload.job.id} for ${payload.job.total} item${
          payload.job.total === 1 ? "" : "s"
        }.`
      );
      await refresh();
    } catch (caught) {
      setActionError(
        caught instanceof Error ? caught.message : "Failed to start the job"
      );
    } finally {
      setBusy(null);
    }
  }, [form, refresh, saveSettings]);

  const runJobAction = useCallback(
    async (
      jobId: number,
      action: "pause" | "resume" | "stop" | "retry-failed",
      busyAction: Exclude<BusyAction, null>
    ) => {
      setBusy(busyAction);
      setActionError(null);
      setNotice(null);
      try {
        const response = await fetch(`/api/ai/jobs/${jobId}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const payload = (await response.json().catch(() => null)) as
          | { ok?: boolean; job?: AiJobSummary; error?: string }
          | null;
        if (!response.ok) {
          throw new Error(
            payload?.error ?? `Job action failed (${response.status})`
          );
        }
        switch (action) {
          case "pause":
            setNotice(`Paused job #${jobId}.`);
            break;
          case "resume":
            setNotice(`Resumed job #${jobId}.`);
            break;
          case "stop":
            setNotice(`Stopping job #${jobId}…`);
            break;
          case "retry-failed":
            setNotice(
              payload?.job
                ? `Started retry job #${payload.job.id} for ${payload.job.total} item${
                    payload.job.total === 1 ? "" : "s"
                  }.`
                : "Started retry job."
            );
            break;
        }
        await refresh();
      } catch (caught) {
        setActionError(
          caught instanceof Error ? caught.message : "Job action failed"
        );
      } finally {
        setBusy(null);
      }
    },
    [refresh]
  );

  const retryJob = useMemo<AiJobSummary | null>(() => {
    if (!status || status.activeJob) return null;
    return (
      status.recentJobs.find(
        (job) =>
          job.failed > 0 &&
          (job.status === "completed" ||
            job.status === "failed" ||
            job.status === "cancelled")
      ) ?? null
    );
  }, [status]);

  const handlePause = useCallback(() => {
    if (activeJobId) void runJobAction(activeJobId, "pause", "pause");
  }, [activeJobId, runJobAction]);

  const handleResume = useCallback(() => {
    if (activeJobId) void runJobAction(activeJobId, "resume", "resume");
  }, [activeJobId, runJobAction]);

  const handleStop = useCallback(() => {
    if (activeJobId) void runJobAction(activeJobId, "stop", "stop");
  }, [activeJobId, runJobAction]);

  const handleRetry = useCallback(() => {
    if (retryJob) void runJobAction(retryJob.id, "retry-failed", "retry-failed");
  }, [retryJob, runJobAction]);

  const handleSaveSettings = useCallback(async () => {
    if (!form) return;
    const saved = await saveSettings(form);
    setForm(saved);
    setNotice("Settings saved.");
    setActionError(null);
    await refresh();
  }, [form, refresh, saveSettings]);

  const dirty = useMemo(() => {
    if (!status || !form) return false;
    return JSON.stringify(form) !== JSON.stringify(status.settings);
  }, [form, status]);

  if (!status && loading) return <DashboardSkeleton />;

  if (!status) {
    return (
      <div className="flex max-w-xl flex-col gap-3">
        <Alert variant="destructive">
          <XCircleIcon />
          <AlertTitle>Could not load the AI dashboard</AlertTitle>
          <AlertDescription>
            {statusError ?? "The status endpoint did not respond."}
          </AlertDescription>
        </Alert>
        <div>
          <Button type="button" onClick={() => void refresh()}>
            <RefreshCwIcon />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  if (!form) return <DashboardSkeleton />;

  return (
    <div className="flex flex-col gap-4">
      {statusError ? (
        <Alert variant="destructive">
          <TriangleAlertIcon />
          <AlertTitle>Status refresh failed</AlertTitle>
          <AlertDescription>
            {statusError} Showing the last successful snapshot.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span
              className={cn(
                "size-2 rounded-full",
                live ? "animate-pulse bg-primary" : "bg-muted-foreground/40"
              )}
              aria-hidden="true"
            />
            {live ? "Live — refreshing every 2s" : "Refreshing every 5s"}
          </span>
          <span>
            {lastUpdatedAt
              ? `Updated ${formatTime(new Date(lastUpdatedAt).toISOString())}`
              : "Loading…"}
          </span>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refresh()}
          disabled={busy !== null}
        >
          <RefreshCwIcon />
          Refresh now
        </Button>
      </div>

      <ConnectionCard
        form={form}
        connection={status.connection}
        onChange={patchForm}
        onStatusRefresh={refresh}
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
          <JobCard
            status={status}
            form={form}
            activeJob={activeJob}
            retryJob={retryJob}
            busy={busy}
            actionError={actionError}
            notice={notice}
            now={now}
            onStart={() => void handleStart()}
            onPause={handlePause}
            onResume={handleResume}
            onStop={handleStop}
            onRetry={handleRetry}
          />
          <RecentJobsCard jobs={status.recentJobs} folders={status.folders} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <LibraryCard status={status} onRefreshStatus={refresh} />
          <ErrorsCard status={status} failedItems={failedItems} />
        </div>
      </div>

      <SettingsCard
        form={form}
        folders={status.folders}
        dirty={dirty}
        onPatch={patchForm}
        onSave={handleSaveSettings}
      />

      <p className="flex items-center justify-center gap-1.5 pb-2 text-xs text-muted-foreground">
        <SparklesIcon className="size-3.5" aria-hidden="true" />
        Powered by your local LM Studio endpoint — no media leaves your network.
      </p>
    </div>
  );
}

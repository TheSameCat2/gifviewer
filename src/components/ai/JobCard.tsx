"use client";

import { useState } from "react";
import Image from "next/image";
import {
  ActivityIcon,
  ImagesIcon,
  Loader2Icon,
  PauseIcon,
  PlayIcon,
  RotateCcwIcon,
  SquareIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Card } from "./Card";
import { MontageDialog } from "./MontageDialog";
import {
  computeJobProgress,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatScope,
  formatTime,
  JOB_STATUS_LABEL,
  statusBadgeVariant,
  type BusyAction,
} from "./helpers";
import type { AiJobSummary, AiSettings, AiStatusResponse } from "@/lib/ai/types";

interface JobCardProps {
  status: AiStatusResponse;
  form: AiSettings;
  activeJob: AiJobSummary | null;
  retryJob: AiJobSummary | null;
  busy: BusyAction;
  actionError: string | null;
  notice: string | null;
  now: number;
  onStart: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onRetry: () => void;
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-background/60 px-2.5 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-mono text-sm font-semibold tabular-nums">
        {formatNumber(value)}
      </dd>
    </div>
  );
}

/** Job controls, live progress, and the current media preview. */
export function JobCard({
  status,
  form,
  activeJob,
  retryJob,
  busy,
  actionError,
  notice,
  now,
  onStart,
  onPause,
  onResume,
  onStop,
  onRetry,
}: JobCardProps) {
  const [montageOpen, setMontageOpen] = useState(false);
  const [montageTarget, setMontageTarget] = useState<{
    mediaId: number;
    filename: string | null;
  } | null>(null);

  const idle = busy === null;
  const canStart = !activeJob && idle && form.model.trim().length > 0;
  const canPause =
    idle && (activeJob?.status === "queued" || activeJob?.status === "running");
  const canResume = idle && activeJob?.status === "paused";
  const canStop =
    idle &&
    (activeJob?.status === "queued" ||
      activeJob?.status === "running" ||
      activeJob?.status === "paused");
  const canRetry = idle && !activeJob && retryJob !== null;

  const startScope =
    form.defaultScope === "failed" ? "untagged" : form.defaultScope;
  const startScopeLabel =
    startScope === "untagged"
      ? `Untagged media (${formatNumber(status.library.untagged)} available)`
      : startScope === "all"
        ? `All media (${formatNumber(status.library.total)} items)`
        : form.defaultFolderId
          ? `Folder: ${
              status.folders.find((folder) => folder.id === form.defaultFolderId)
                ?.path ?? `#${form.defaultFolderId}`
            }`
          : "No folder selected";
  const limitLabel =
    form.defaultLimit > 0
      ? `limit ${formatNumber(form.defaultLimit)}`
      : "no item limit";

  const metrics = activeJob ? computeJobProgress(activeJob, now) : null;

  let phaseText = "";
  if (activeJob) {
    switch (activeJob.status) {
      case "queued":
        phaseText = "Queued — waiting for the worker to pick it up.";
        break;
      case "running":
        if (metrics && metrics.remaining === 0) {
          phaseText = "Finishing up — all queued items have been processed.";
        } else if (metrics && metrics.ratePerMinute) {
          phaseText = `${metrics.ratePerMinute.toFixed(1)} items/min · ETA ${formatDuration(metrics.etaMs)}`;
        } else {
          phaseText = "Measuring throughput…";
        }
        break;
      case "paused":
        phaseText =
          "Paused — press Resume to continue from the next pending item.";
        break;
      case "stopping":
        phaseText =
          "Stopping — finishing the current item, then marking the rest skipped.";
        break;
      default:
        phaseText = "";
    }
  }

  const currentMediaId = activeJob?.currentMediaId ?? null;
  const currentFilename = activeJob?.currentFilename ?? null;

  function openMontage(mediaId: number, filename: string | null) {
    setMontageTarget({ mediaId, filename });
    setMontageOpen(true);
  }

  return (
    <Card
      title="Tagging job"
      description="Start a run, then pause, resume, or stop it at any time."
      icon={<ActivityIcon className="size-4" />}
      action={
        activeJob ? (
          <Badge variant={statusBadgeVariant(activeJob.status)}>
            {JOB_STATUS_LABEL[activeJob.status]}
          </Badge>
        ) : (
          <Badge variant="outline">Idle</Badge>
        )
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={onStart} disabled={!canStart}>
          {busy === "start" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <PlayIcon />
          )}
          {busy === "start" ? "Starting…" : "Start tagging"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onPause}
          disabled={!canPause}
        >
          {busy === "pause" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <PauseIcon />
          )}
          Pause
        </Button>
        <Button type="button" variant="outline" onClick={onResume} disabled={!canResume}>
          {busy === "resume" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <PlayIcon />
          )}
          Resume
        </Button>
        <Button
          type="button"
          variant="destructive"
          onClick={onStop}
          disabled={!canStop}
        >
          {busy === "stop" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <SquareIcon />
          )}
          Stop
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onRetry}
          disabled={!canRetry}
          title={
            retryJob
              ? `Re-queue ${retryJob.failed} failed item${
                  retryJob.failed === 1 ? "" : "s"
                } from job #${retryJob.id}`
              : "No finished job has failed items to retry"
          }
        >
          {busy === "retry-failed" ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <RotateCcwIcon />
          )}
          Retry failed
          {retryJob ? (
            <span className="ml-1 rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
              {retryJob.failed}
            </span>
          ) : null}
        </Button>
      </div>

      <p className="mt-2 text-xs text-muted-foreground">
        Start will save the settings first, then process{" "}
        <span className="text-foreground">{startScopeLabel}</span> ·{" "}
        {limitLabel}.
        {!form.model.trim() ? (
          <span className="text-destructive"> Pick a model first.</span>
        ) : null}
      </p>

      {actionError ? (
        <Alert variant="destructive" className="mt-3">
          <XCircleIcon />
          <AlertTitle>Action failed</AlertTitle>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      ) : null}
      {notice ? (
        <Alert className="mt-3">
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}

      {activeJob && metrics ? (
        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-medium">
              Job #{activeJob.id} · {formatNumber(activeJob.processed)} of{" "}
              {formatNumber(activeJob.total)} processed
            </span>
            <span className="font-mono text-xs text-muted-foreground tabular-nums">
              {metrics.percent.toFixed(0)}%
            </span>
          </div>
          <Progress
            value={metrics.percent}
            aria-label="Job progress"
            aria-valuetext={`${activeJob.processed} of ${activeJob.total} media processed`}
          />
          <p className="text-xs text-muted-foreground" title={phaseText}>
            {phaseText}
            {metrics.elapsedMs > 0
              ? ` · elapsed ${formatDuration(metrics.elapsedMs)}`
              : ""}
          </p>

          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Succeeded" value={activeJob.succeeded} />
            <Stat label="Failed" value={activeJob.failed} />
            <Stat label="Skipped" value={activeJob.skipped} />
            <Stat label="Tags applied" value={activeJob.tagsApplied} />
          </dl>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="truncate" title={formatScope(activeJob.scope, status.folders)}>
              Scope: {formatScope(activeJob.scope, status.folders)}
            </span>
            <span className="truncate font-mono" title={activeJob.model || undefined}>
              Model: {activeJob.model || "—"}
            </span>
            {activeJob.startedAt ? (
              <span>Started {formatDateTime(activeJob.startedAt)}</span>
            ) : null}
            {activeJob.heartbeatAt ? (
              <span>Heartbeat {formatTime(activeJob.heartbeatAt)}</span>
            ) : null}
          </div>

          {activeJob.errorMessage ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>Job reported an error</AlertTitle>
              <AlertDescription>{activeJob.errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          {currentMediaId ? (
            <div className="flex items-center gap-3 rounded-lg border bg-background/60 p-2.5">
              <button
                type="button"
                onClick={() => openMontage(currentMediaId, currentFilename)}
                className="relative size-16 shrink-0 overflow-hidden rounded-md border bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                aria-label={`Preview the montage the model sees for ${
                  currentFilename ?? `media #${currentMediaId}`
                }`}
              >
                <Image
                  src={`/api/thumbs/${currentMediaId}?size=small`}
                  alt=""
                  fill
                  unoptimized
                  sizes="64px"
                  className="object-cover"
                />
              </button>
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-sm font-medium"
                  title={currentFilename ?? undefined}
                >
                  {currentFilename ?? `Media #${currentMediaId}`}
                </p>
                <p className="text-xs text-muted-foreground">
                  Currently processing · media #{currentMediaId}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => openMontage(currentMediaId, currentFilename)}
                  >
                    <ImagesIcon />
                    Preview montage
                  </Button>
                  <a
                    href={`/api/ai/montage/${currentMediaId}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-primary underline underline-offset-2 hover:text-primary/80"
                  >
                    Open raw montage
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No media item in flight right now.
            </p>
          )}
        </div>
      ) : (
        <div className="mt-4 rounded-lg border border-dashed bg-background/40 p-4">
          <p className="text-sm font-medium">No active job</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Jobs run in the background on the server, so you can leave this page
            while tagging continues.
          </p>
        </div>
      )}

      <MontageDialog
        open={montageOpen}
        onOpenChange={setMontageOpen}
        mediaId={montageTarget?.mediaId ?? null}
        filename={montageTarget?.filename ?? null}
        montageFrames={form.montageFrames}
      />
    </Card>
  );
}

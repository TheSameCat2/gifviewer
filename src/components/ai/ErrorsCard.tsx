"use client";

import { useMemo } from "react";
import { TriangleAlertIcon, XCircleIcon } from "lucide-react";
import { Card } from "./Card";
import {
  formatDateTime,
  JOB_STATUS_LABEL,
} from "./helpers";
import type {
  AiJobItemSummary,
  AiStatusResponse,
} from "@/lib/ai/types";

interface ErrorsCardProps {
  status: AiStatusResponse;
  failedItems: AiJobItemSummary[];
}

interface ErrorEntry {
  key: string;
  title: string;
  meta: string | null;
  detail: string;
}

const MAX_ENTRIES = 8;

/** Failures from the active job plus abort/error messages from recent jobs. */
export function ErrorsCard({ status, failedItems }: ErrorsCardProps) {
  const entries = useMemo(() => {
    const next: ErrorEntry[] = [];
    const seen = new Set<string>();

    for (const item of failedItems) {
      const detail = item.error?.trim() || "Unknown error";
      const key = `item-${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({
        key,
        title: item.filename ?? `Media #${item.mediaId}`,
        meta: `Job #${item.jobId} · media #${item.mediaId}${
          item.attempts > 1 ? ` · ${item.attempts} attempts` : ""
        }`,
        detail,
      });
      if (next.length >= MAX_ENTRIES) return next;
    }

    for (const job of status.recentJobs) {
      if (next.length >= MAX_ENTRIES) break;
      if (!job.errorMessage) continue;
      // The active job's failures are already listed per item above.
      if (status.activeJob && job.id === status.activeJob.id) continue;
      const key = `job-${job.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      next.push({
        key,
        title: `Job #${job.id} · ${JOB_STATUS_LABEL[job.status]}`,
        meta: formatDateTime(job.finishedAt ?? job.createdAt),
        detail: job.errorMessage,
      });
    }

    if (next.length === 0 && status.lastError) {
      next.push({
        key: "last-error",
        title: "Last reported error",
        meta: null,
        detail: status.lastError,
      });
    }

    return next;
  }, [failedItems, status.activeJob, status.lastError, status.recentJobs]);

  return (
    <Card
      title="Recent errors"
      description={
        entries.length > 0
          ? "Fix the connection or model, then retry the failed items."
          : "Failures and abort messages from the tagger."
      }
      icon={<TriangleAlertIcon className="size-4" />}
    >
      {entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No errors reported. Items that fail will appear here.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {entries.map((entry) => (
            <li
              key={entry.key}
              className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5"
            >
              <div className="flex items-start gap-2">
                <XCircleIcon
                  className="mt-0.5 size-4 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p
                    className="truncate text-sm font-medium"
                    title={entry.title}
                  >
                    {entry.title}
                  </p>
                  {entry.meta ? (
                    <p className="text-xs text-muted-foreground">
                      {entry.meta}
                    </p>
                  ) : null}
                  <p className="mt-1 text-xs break-words text-destructive">
                    {entry.detail}
                  </p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

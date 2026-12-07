"use client";

import { HistoryIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "./Card";
import {
  formatDateTime,
  formatNumber,
  formatScope,
  JOB_STATUS_LABEL,
  statusBadgeVariant,
} from "./helpers";
import type { AiFolderOption, AiJobSummary } from "@/lib/ai/types";

interface RecentJobsCardProps {
  jobs: AiJobSummary[];
  folders: AiFolderOption[];
}

/** Table of the most recent tagging jobs. */
export function RecentJobsCard({ jobs, folders }: RecentJobsCardProps) {
  return (
    <Card
      title="Recent jobs"
      description="Newest runs first. Counts are captured as the job progresses."
      icon={<HistoryIcon className="size-4" />}
    >
      {jobs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No jobs yet. Start one above and it will show up here.
        </p>
      ) : (
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Job
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Status
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Scope
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Progress
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Tags
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Model
                </th>
                <th scope="col" className="py-1.5 font-medium">
                  Created
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr
                  key={job.id}
                  className="border-b border-border/60 last:border-0"
                >
                  <td className="py-2 pr-3 font-mono text-xs tabular-nums">
                    #{job.id}
                  </td>
                  <td className="py-2 pr-3">
                    <Badge variant={statusBadgeVariant(job.status)}>
                      {JOB_STATUS_LABEL[job.status]}
                    </Badge>
                  </td>
                  <td
                    className="max-w-40 truncate py-2 pr-3 text-xs"
                    title={formatScope(job.scope, folders)}
                  >
                    {formatScope(job.scope, folders)}
                  </td>
                  <td className="py-2 pr-3 text-xs tabular-nums">
                    {formatNumber(job.processed)}/{formatNumber(job.total)}
                    {job.failed > 0 ? (
                      <span className="text-destructive">
                        {" "}
                        · {formatNumber(job.failed)} failed
                      </span>
                    ) : null}
                    {job.skipped > 0 ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · {formatNumber(job.skipped)} skipped
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs tabular-nums">
                    {formatNumber(job.tagsApplied)}
                  </td>
                  <td
                    className="max-w-40 truncate py-2 pr-3 font-mono text-xs"
                    title={job.model || undefined}
                  >
                    {job.model || "—"}
                  </td>
                  <td className="py-2 text-xs whitespace-nowrap text-muted-foreground">
                    {formatDateTime(job.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

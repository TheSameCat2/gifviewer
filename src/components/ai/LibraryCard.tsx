"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Loader2Icon,
  SparklesIcon,
  TagIcon,
  TagsIcon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "./Card";
import { formatNumber } from "./helpers";
import { cn } from "@/lib/utils";
import type { AiStatusResponse } from "@/lib/ai/types";

interface LibraryCardProps {
  status: AiStatusResponse;
  onRefreshStatus: () => Promise<void>;
}

function SummaryStat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: "default" | "muted" | "accent";
}) {
  return (
    <div className="rounded-lg border bg-background/60 px-2.5 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "font-mono text-base font-semibold tabular-nums",
          tone === "accent" && "text-primary",
          tone === "muted" && "text-muted-foreground"
        )}
      >
        {formatNumber(value)}
      </dd>
    </div>
  );
}

interface SeedResponse {
  ok?: boolean;
  inserted?: number;
  enriched?: number;
  total?: number;
  error?: string;
}

/** Vocabulary + library coverage summary. */
export function LibraryCard({ status, onRefreshStatus }: LibraryCardProps) {
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);

  const { library, vocabulary, tagStats } = status;
  const taggedPercent =
    library.total > 0 ? (library.aiTagged / library.total) * 100 : 0;
  const maxCount = Math.max(1, ...tagStats.map((tag) => tag.count));

  async function handleSeed() {
    setSeeding(true);
    setSeedError(null);
    setSeedMessage(null);
    try {
      const response = await fetch("/api/tags/seed", { method: "POST" });
      const payload = (await response.json().catch(() => null)) as
        | SeedResponse
        | null;
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error ?? "Failed to load the starter vocabulary");
      }
      setSeedMessage(
        `Inserted ${formatNumber(payload.inserted ?? 0)} starter tags` +
          (payload.enriched
            ? `, enriched ${formatNumber(payload.enriched)} existing`
            : "") +
          "."
      );
      await onRefreshStatus();
    } catch (caught) {
      setSeedError(
        caught instanceof Error
          ? caught.message
          : "Failed to load the starter vocabulary"
      );
    } finally {
      setSeeding(false);
    }
  }

  return (
    <Card
      title="Vocabulary & library"
      description="How much of the library the tagger has covered."
      icon={<TagIcon className="size-4" />}
      action={<Badge variant="outline">{formatNumber(vocabulary.total)} tags</Badge>}
    >
      <dl className="grid grid-cols-2 gap-2">
        <SummaryStat label="Media items" value={library.total} />
        <SummaryStat label="AI tagged" value={library.aiTagged} tone="accent" />
        <SummaryStat label="Not AI-tagged" value={library.untagged} />
        <SummaryStat label="Manually tagged" value={library.manuallyTagged} />
      </dl>

      <div className="mt-3">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>AI coverage</span>
          <span className="font-mono tabular-nums">
            {taggedPercent.toFixed(0)}%
          </span>
        </div>
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={`${library.aiTagged} of ${library.total} media items AI tagged`}
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.min(100, taggedPercent)}%` }}
          />
        </div>
      </div>

      <div className="mt-4 rounded-lg border bg-background/60 px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">AI-enabled vocabulary</p>
          <p className="font-mono text-xs tabular-nums">
            {formatNumber(vocabulary.aiEnabled)} /{" "}
            {formatNumber(vocabulary.total)}
          </p>
        </div>
        {vocabulary.aiEnabled === 0 ? (
          <div className="mt-2">
            <p className="mb-2 text-xs text-muted-foreground">
              {vocabulary.total === 0
                ? "No tags yet. Load the starter vocabulary to give the model a curated tag list."
                : "None of the existing tags are enabled for AI. Load the starter vocabulary to add the curated list, then enable any tags you want the model to use."}
            </p>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleSeed()}
              disabled={seeding}
            >
              {seeding ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <SparklesIcon />
              )}
              {seeding ? "Loading vocabulary…" : "Load starter vocabulary"}
            </Button>
          </div>
        ) : null}
      </div>

      {seedError ? (
        <Alert variant="destructive" className="mt-2">
          <XCircleIcon />
          <AlertTitle>Could not load vocabulary</AlertTitle>
          <AlertDescription>{seedError}</AlertDescription>
        </Alert>
      ) : null}
      {seedMessage ? (
        <Alert className="mt-2">
          <AlertDescription>{seedMessage}</AlertDescription>
        </Alert>
      ) : null}

      <div className="mt-4">
        <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <TagsIcon className="size-3.5" aria-hidden="true" />
          Top tags by usage
        </h3>
        {tagStats.length === 0 ? (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            No tag usage yet. Tags appear as the tagger applies them.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {tagStats.map((tag) => (
              <li key={tag.id} className="flex items-center gap-2 text-xs">
                <span
                  className="w-28 shrink-0 truncate"
                  title={tag.name}
                >
                  {tag.name}
                </span>
                <span
                  className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
                  aria-hidden="true"
                >
                  <span
                    className="block h-full rounded-full bg-primary/70"
                    style={{
                      width: `${Math.max(2, (tag.count / maxCount) * 100)}%`,
                    }}
                  />
                </span>
                <span className="w-8 shrink-0 text-right font-mono tabular-nums text-muted-foreground">
                  {tag.count}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 text-xs">
        <Link
          href="/tags"
          className="text-primary underline underline-offset-2 hover:text-primary/80"
        >
          Manage vocabulary in the tag editor
        </Link>
        <span className="text-muted-foreground" aria-hidden="true">
          ·
        </span>
        <Link
          href="/"
          className="text-primary underline underline-offset-2 hover:text-primary/80"
        >
          Back to gallery
        </Link>
      </div>
    </Card>
  );
}

"use client";

/**
 * Polls GET /api/ai/status for the dashboard.
 *
 * Cadence follows the task requirement: every 2s while a job is
 * running/queued/stopping, every 5s otherwise. Polling is a self-rescheduling
 * timeout so requests never overlap, and it is torn down on unmount.
 */
import { useCallback, useEffect, useState } from "react";
import type { AiStatusResponse } from "@/lib/ai/types";
import { isActiveStatus } from "./helpers";

const FAST_POLL_MS = 2000;
const SLOW_POLL_MS = 5000;

export interface UseAiStatusResult {
  status: AiStatusResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  lastUpdatedAt: number | null;
}

interface StatusErrorPayload {
  error?: string;
}

export function useAiStatus(): UseAiStatusResult {
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/ai/status", { cache: "no-store" });
      const payload = (await response
        .json()
        .catch(() => null)) as (AiStatusResponse & StatusErrorPayload) | null;
      if (!response.ok) {
        throw new Error(
          payload?.error ?? `Failed to load AI status (${response.status})`
        );
      }
      if (!payload || typeof payload !== "object") {
        throw new Error("AI status endpoint returned an invalid response");
      }
      setStatus(payload);
      setError(null);
      setLastUpdatedAt(Date.now());
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Failed to load AI status"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const fast = isActiveStatus(status?.activeJob?.status);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;

    const schedule = () => {
      timer = window.setTimeout(run, fast ? FAST_POLL_MS : SLOW_POLL_MS);
    };

    async function run() {
      await refresh();
      if (!cancelled) schedule();
    }

    void run();

    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [fast, refresh]);

  return { status, loading, error, refresh, lastUpdatedAt };
}

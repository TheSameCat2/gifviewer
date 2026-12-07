import { NextRequest, NextResponse } from "next/server";
import {
  pauseAiJob,
  resumeAiJob,
  retryFailedItems,
  stopAiJob,
} from "@/lib/ai/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Control an AI tagging job: pause, resume, stop, or retry its failures. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const jobId = Number(id);
  if (!Number.isInteger(jobId) || jobId <= 0) {
    return NextResponse.json({ error: "Invalid job id" }, { status: 400 });
  }

  let body: { action?: string } = {};
  try {
    body = (await request.json()) as { action?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    switch (body.action) {
      case "pause": {
        const job = pauseAiJob(jobId);
        return NextResponse.json({ ok: true, job });
      }
      case "resume": {
        const job = resumeAiJob(jobId);
        return NextResponse.json({ ok: true, job });
      }
      case "stop": {
        const job = stopAiJob(jobId);
        return NextResponse.json({ ok: true, job });
      }
      case "retry-failed": {
        const job = retryFailedItems(jobId);
        return NextResponse.json({ ok: true, job }, { status: 202 });
      }
      default:
        return NextResponse.json(
          { error: "action must be pause, resume, stop, or retry-failed" },
          { status: 400 }
        );
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Action failed" },
      { status: 400 }
    );
  }
}

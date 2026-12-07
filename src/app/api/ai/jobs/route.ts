import { NextRequest, NextResponse } from "next/server";
import { listJobs } from "@/lib/ai/jobs";
import { startAiJob } from "@/lib/ai/worker";
import type { AiScope, AiScopeType } from "@/lib/ai/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SCOPE_TYPES: AiScopeType[] = ["all", "untagged", "folder", "failed"];

function parseScope(input: unknown): AiScope {
  const raw = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;
  const type = SCOPE_TYPES.includes(raw.type as AiScopeType)
    ? (raw.type as AiScopeType)
    : "untagged";
  const folderIdRaw = Number(raw.folderId);
  const limitRaw = Number(raw.limit);
  return {
    type,
    folderId:
      Number.isInteger(folderIdRaw) && folderIdRaw > 0 ? folderIdRaw : null,
    limit:
      Number.isFinite(limitRaw) && limitRaw > 0 ? Math.floor(limitRaw) : 0,
  };
}

export async function GET() {
  return NextResponse.json({ jobs: listJobs(25) });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    // Empty body: use the saved default scope.
  }

  try {
    const scope = parseScope(body.scope ?? body);
    const job = startAiJob(scope);
    return NextResponse.json({ ok: true, job }, { status: 202 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to start job" },
      { status: 400 }
    );
  }
}

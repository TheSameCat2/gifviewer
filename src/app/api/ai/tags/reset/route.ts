import { NextRequest, NextResponse } from "next/server";
import { AiTagResetError, resetAiAppliedTags } from "@/lib/ai/reset-tags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function readFolderId(body: unknown): number | null {
  if (!body || typeof body !== "object") return null;
  const raw = (body as { folderId?: unknown }).folderId;
  if (raw === undefined || raw === null || raw === "") return null;
  const folderId = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isInteger(folderId) || folderId <= 0) {
    throw new AiTagResetError("folderId must be a positive integer", 400);
  }
  return folderId;
}

/**
 * POST /api/ai/tags/reset
 * Delete every AI-applied tag (source='ai') and clear the skip marker so a
 * new job re-tags the library. Manual tags are kept. Optional JSON body
 * `{ "folderId": number }` limits the reset to that folder and its
 * descendants. Refuses with 409 while an AI job is queued, running, paused,
 * or stopping.
 */
export async function POST(request: NextRequest) {
  let body: unknown = {};
  const text = await request.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
  }

  try {
    const result = resetAiAppliedTags(readFolderId(body));
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof AiTagResetError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status }
      );
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to delete AI tags",
      },
      { status: 500 }
    );
  }
}

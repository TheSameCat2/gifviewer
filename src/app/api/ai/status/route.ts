import { NextResponse } from "next/server";
import { getAiStatusResponse } from "@/lib/ai/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(getAiStatusResponse());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load AI status" },
      { status: 500 }
    );
  }
}

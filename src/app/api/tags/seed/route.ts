import { NextResponse } from "next/server";
import { seedStarterTags } from "@/lib/ai/vocabulary";
import { getTagCounts } from "@/lib/db/tags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Insert any missing starter vocabulary tags without touching existing ones. */
export async function POST() {
  try {
    const result = seedStarterTags();
    return NextResponse.json({ ok: true, ...result, counts: getTagCounts() });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to seed tags" },
      { status: 500 }
    );
  }
}

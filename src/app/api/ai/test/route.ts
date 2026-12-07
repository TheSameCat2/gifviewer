import { NextRequest, NextResponse } from "next/server";
import { testConnection } from "@/lib/ai/client";
import {
  getAiSettings,
  normalizeAiSettings,
  setCachedConnection,
} from "@/lib/ai/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const maxDuration = 120;

/** Test the endpoint and verify the selected model can see an image. */
export async function POST(request: NextRequest) {
  let overrides: unknown = {};
  try {
    overrides = await request.json();
  } catch {
    // Empty body is fine: test the saved settings.
  }

  const settings = normalizeAiSettings({
    ...getAiSettings(),
    ...(overrides && typeof overrides === "object" ? overrides : {}),
  });

  const result = await testConnection(settings);
  setCachedConnection(result);
  return NextResponse.json(result);
}

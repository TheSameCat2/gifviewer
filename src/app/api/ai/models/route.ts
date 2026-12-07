import { NextRequest, NextResponse } from "next/server";
import { listModels } from "@/lib/ai/client";
import { getAiSettings } from "@/lib/ai/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List models from LM Studio. Query params can preview an unsaved endpoint. */
export async function GET(request: NextRequest) {
  const settings = getAiSettings();
  const baseUrl = request.nextUrl.searchParams.get("baseUrl")?.trim() || settings.baseUrl;
  const apiKey = request.nextUrl.searchParams.get("apiKey") ?? settings.apiKey;

  try {
    const models = await listModels({ baseUrl, apiKey }, 8000);
    return NextResponse.json({ ok: true, baseUrl, models });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        baseUrl,
        models: [],
        error: error instanceof Error ? error.message : "Failed to list models",
      },
      { status: 200 }
    );
  }
}

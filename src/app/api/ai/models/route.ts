import { NextRequest, NextResponse } from "next/server";
import { describeError, listModels } from "@/lib/ai/client";
import { getAiSettings } from "@/lib/ai/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * List models. The API key is accepted only in a POST body so it is not
 * written to access logs via the query string. GET may preview an unsaved
 * base URL and uses the saved key.
 */
async function list(baseUrl: string, apiKey: string) {
  try {
    const models = await listModels({ baseUrl, apiKey }, 8000);
    return NextResponse.json({ ok: true, baseUrl, models });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      baseUrl,
      models: [],
      error: describeError(error),
    });
  }
}

export async function GET(request: NextRequest) {
  const settings = getAiSettings();
  const baseUrl =
    request.nextUrl.searchParams.get("baseUrl")?.trim() || settings.baseUrl;
  return list(baseUrl, settings.apiKey);
}

export async function POST(request: NextRequest) {
  const settings = getAiSettings();
  let body: { baseUrl?: unknown; apiKey?: unknown } = {};
  try {
    body = (await request.json()) as { baseUrl?: unknown; apiKey?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const baseUrl =
    typeof body.baseUrl === "string" && body.baseUrl.trim()
      ? body.baseUrl.trim()
      : settings.baseUrl;
  const apiKey = typeof body.apiKey === "string" ? body.apiKey : settings.apiKey;
  return list(baseUrl, apiKey);
}

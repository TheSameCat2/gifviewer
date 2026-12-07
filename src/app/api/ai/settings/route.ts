import { NextRequest, NextResponse } from "next/server";
import { getAiSettings, saveAiSettings, setCachedConnection } from "@/lib/ai/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ settings: getAiSettings() });
}

export async function PUT(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  try {
    const before = getAiSettings();
    const settings = saveAiSettings(body);
    if (
      settings.baseUrl !== before.baseUrl ||
      settings.model !== before.model ||
      settings.apiKey !== before.apiKey
    ) {
      setCachedConnection({
        ok: false,
        baseUrl: settings.baseUrl,
        error: "Connection settings changed; test the connection again.",
      });
    }
    return NextResponse.json({ ok: true, settings });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to save settings" },
      { status: 400 }
    );
  }
}

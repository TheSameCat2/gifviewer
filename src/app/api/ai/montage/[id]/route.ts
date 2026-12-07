import { NextRequest, NextResponse } from "next/server";
import { getMediaById } from "@/lib/db/media";
import { getAiSettings } from "@/lib/ai/settings";
import { getMediaPreview } from "@/lib/ai/montage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const maxDuration = 120;

/** Return the exact montage/image that would be sent to the model. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const mediaId = Number(id);
  if (!Number.isInteger(mediaId) || mediaId <= 0) {
    return NextResponse.json({ error: "Invalid media id" }, { status: 400 });
  }
  const media = getMediaById(mediaId);
  if (!media) return NextResponse.json({ error: "Media not found" }, { status: 404 });

  try {
    const force = request.nextUrl.searchParams.get("force") === "1";
    const preview = await getMediaPreview(media, getAiSettings(), { force });
    return new Response(new Uint8Array(preview.buffer), {
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=300",
        "X-Montage-Width": String(preview.width),
        "X-Montage-Height": String(preview.height),
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to build montage" },
      { status: 500 }
    );
  }
}

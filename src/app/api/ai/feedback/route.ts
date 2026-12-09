import { aiTagFeedbackToCsv, listAiTagFeedback } from "@/lib/db/feedback";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/ai/feedback
 * Read-only export of human judgments on AI tags, oldest first.
 * `?format=csv` returns text/csv. The default is JSON. Any other format is 400.
 */
export async function GET(request: Request) {
  const format = new URL(request.url).searchParams.get("format")?.trim().toLowerCase() ?? "json";
  if (format !== "json" && format !== "csv") {
    return Response.json(
      { error: "format must be json or csv" },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const feedback = listAiTagFeedback();
    if (format === "csv") {
      return new Response(aiTagFeedbackToCsv(feedback), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="ai-tag-feedback.csv"',
          "Cache-Control": "no-store",
        },
      });
    }
    return Response.json({ feedback }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Failed to export AI tag feedback",
      },
      { status: 500 }
    );
  }
}

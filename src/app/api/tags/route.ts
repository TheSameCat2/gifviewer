import { NextRequest, NextResponse } from "next/server";
import {
  createTagDefinition,
  getTagCategories,
  listTagDefinitions,
} from "@/lib/db/tags";
import { TAG_CATEGORIES, type TagCategory } from "@/lib/ai/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({
      tags: listTagDefinitions(),
      categories: getTagCategories(),
      allowedCategories: TAG_CATEGORIES,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load tags" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) {
    return NextResponse.json({ error: "name is required" }, { status: 400 });
  }
  if (name.length > 80) {
    return NextResponse.json({ error: "name is too long (max 80)" }, { status: 400 });
  }

  const category =
    typeof body.category === "string" && TAG_CATEGORIES.includes(body.category as TagCategory)
      ? body.category
      : "Other";

  try {
    const tag = createTagDefinition({
      name,
      description: typeof body.description === "string" ? body.description : null,
      category,
      aliases: typeof body.aliases === "string" ? body.aliases : null,
      aiEnabled: body.aiEnabled !== false,
      sortOrder:
        typeof body.sortOrder === "number" && Number.isFinite(body.sortOrder)
          ? Math.round(body.sortOrder)
          : 0,
    });
    return NextResponse.json({ ok: true, tag }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to create tag";
    const duplicate = /already exists/i.test(message);
    return NextResponse.json({ error: message }, { status: duplicate ? 409 : 400 });
  }
}

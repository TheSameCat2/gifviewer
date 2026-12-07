import { NextRequest, NextResponse } from "next/server";
import {
  deleteTagDefinition,
  getTagDefinition,
  updateTagDefinition,
} from "@/lib/db/tags";
import { TAG_CATEGORIES, type TagCategory } from "@/lib/ai/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const tagId = Number(id);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    return NextResponse.json({ error: "Invalid tag id" }, { status: 400 });
  }
  if (!getTagDefinition(tagId)) {
    return NextResponse.json({ error: "Tag not found" }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const patch: Parameters<typeof updateTagDefinition>[1] = {};
  if (typeof body.name === "string") patch.name = body.name;
  if (typeof body.description === "string" || body.description === null) {
    patch.description = body.description as string | null;
  }
  if (typeof body.aliases === "string" || body.aliases === null) {
    patch.aliases = body.aliases as string | null;
  }
  if (typeof body.aiEnabled === "boolean") patch.aiEnabled = body.aiEnabled;
  if (typeof body.sortOrder === "number" && Number.isFinite(body.sortOrder)) {
    patch.sortOrder = Math.round(body.sortOrder);
  }
  if (typeof body.category === "string") {
    patch.category = TAG_CATEGORIES.includes(body.category as TagCategory)
      ? body.category
      : "Other";
  }

  try {
    const tag = updateTagDefinition(tagId, patch);
    return NextResponse.json({ ok: true, tag });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to update tag";
    return NextResponse.json(
      { error: message },
      { status: /already exists/i.test(message) ? 409 : 400 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const tagId = Number(id);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    return NextResponse.json({ error: "Invalid tag id" }, { status: 400 });
  }
  const deleted = deleteTagDefinition(tagId);
  if (!deleted) return NextResponse.json({ error: "Tag not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

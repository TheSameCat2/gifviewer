/**
 * Database helpers for rich tag definitions (descriptions, categories,
 * aliases, AI eligibility) and per-tag usage statistics.
 */
import { getDb } from "./index";
import type { AiLibraryStats, TagDefinition, TagCategory } from "@/lib/ai/types";
import { normalizeTagKey } from "@/lib/ai/vocabulary";

interface TagDefinitionRow {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  aliases: string | null;
  ai_enabled: number;
  sort_order: number;
  created_at: string;
  updated_at: string | null;
  usage_count?: number;
}

function toDefinition(row: TagDefinitionRow): TagDefinition {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    category: row.category,
    aliases: row.aliases,
    aiEnabled: row.ai_enabled === 1,
    sortOrder: row.sort_order ?? 0,
    usageCount: row.usage_count ?? 0,
    createdAt: row.created_at,
  };
}

const DEFINITION_SELECT = `
  SELECT t.id, t.name, t.description, t.category, t.aliases, t.ai_enabled,
         t.sort_order, t.created_at, t.updated_at,
         (SELECT COUNT(*) FROM media_tags mt WHERE mt.tag_id = t.id) AS usage_count
  FROM tags t
`;

/** List every tag definition with usage counts. */
export function listTagDefinitions(): TagDefinition[] {
  const db = getDb();
  const rows = db
    .prepare(`${DEFINITION_SELECT} ORDER BY COALESCE(t.category, 'Other'), t.sort_order, t.name COLLATE NOCASE`)
    .all() as TagDefinitionRow[];
  return rows.map(toDefinition);
}

export function getTagDefinition(id: number): TagDefinition | null {
  const db = getDb();
  const row = db.prepare(`${DEFINITION_SELECT} WHERE t.id = ?`).get(id) as
    | TagDefinitionRow
    | undefined;
  return row ? toDefinition(row) : null;
}

/** AI-enabled vocabulary, ordered for a stable prompt. */
export function getAiVocabulary(): TagDefinition[] {
  const db = getDb();
  const rows = db
    .prepare(
      `${DEFINITION_SELECT}
       WHERE t.ai_enabled = 1
       ORDER BY COALESCE(t.category, 'Other'), t.sort_order, t.name COLLATE NOCASE`
    )
    .all() as TagDefinitionRow[];
  // Only tags with at least a name are usable; description is optional.
  return rows.map(toDefinition).filter((t) => t.name.trim().length > 0);
}

export interface TagUpsertInput {
  name: string;
  description?: string | null;
  category?: string | null;
  aliases?: string | null;
  aiEnabled?: boolean;
  sortOrder?: number;
}

/** Create a tag definition. Throws on duplicate names (case-insensitive). */
export function createTagDefinition(input: TagUpsertInput): TagDefinition {
  const db = getDb();
  const name = input.name.trim();
  if (!name) throw new Error("Tag name is required");
  const existing = db
    .prepare("SELECT id FROM tags WHERE name = ? COLLATE NOCASE")
    .get(name);
  if (existing) throw new Error(`Tag "${name}" already exists`);

  const result = db
    .prepare(
      `INSERT INTO tags (name, description, category, aliases, ai_enabled, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
    )
    .run(
      name,
      input.description ?? null,
      input.category ?? null,
      input.aliases ?? null,
      input.aiEnabled === false ? 0 : 1,
      input.sortOrder ?? 0
    );
  return getTagDefinition(Number(result.lastInsertRowid))!;
}

/** Update a tag definition. Renames are checked for case-insensitive duplicates. */
export function updateTagDefinition(
  id: number,
  input: Partial<TagUpsertInput>
): TagDefinition {
  const db = getDb();
  const current = getTagDefinition(id);
  if (!current) throw new Error("Tag not found");

  const nextName = input.name !== undefined ? input.name.trim() : current.name;
  if (!nextName) throw new Error("Tag name is required");
  if (nextName.toLowerCase() !== current.name.toLowerCase()) {
    const dup = db
      .prepare("SELECT id FROM tags WHERE name = ? COLLATE NOCASE AND id != ?")
      .get(nextName, id);
    if (dup) throw new Error(`Tag "${nextName}" already exists`);
  }

  db.prepare(
    `UPDATE tags
     SET name = ?, description = ?, category = ?, aliases = ?, ai_enabled = ?,
         sort_order = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    nextName,
    input.description !== undefined ? input.description : current.description,
    input.category !== undefined ? input.category : current.category,
    input.aliases !== undefined ? input.aliases : current.aliases,
    input.aiEnabled !== undefined
      ? input.aiEnabled
        ? 1
        : 0
      : current.aiEnabled
        ? 1
        : 0,
    input.sortOrder !== undefined ? input.sortOrder : current.sortOrder,
    id
  );
  return getTagDefinition(id)!;
}

/** Delete a tag definition and all of its media links. */
export function deleteTagDefinition(id: number): boolean {
  const db = getDb();
  const result = db.prepare("DELETE FROM tags WHERE id = ?").run(id);
  return result.changes > 0;
}

/** Usage counts for the dashboard. */
export function getTopTagStats(limit = 12): { id: number; name: string; count: number }[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT t.id, t.name, COUNT(mt.media_id) AS count
       FROM tags t
       LEFT JOIN media_tags mt ON mt.tag_id = t.id
       GROUP BY t.id
       ORDER BY count DESC, t.name COLLATE NOCASE
       LIMIT ?`
    )
    .all(limit) as { id: number; name: string; count: number }[];
}

/** Counts describing how much of the library the AI has seen. */
export function getTagCounts(): { total: number; aiEnabled: number } {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ai_enabled = 1 THEN 1 ELSE 0 END) AS ai_enabled
       FROM tags`
    )
    .get() as { total: number; ai_enabled: number | null };
  return { total: row.total, aiEnabled: row.ai_enabled ?? 0 };
}

/**
 * Resolve a returned model tag name/alias to a canonical tag definition.
 * Case/punctuation/underscore-insensitive; checks names before aliases.
 */
export function buildVocabularyIndex(vocabulary: TagDefinition[]): {
  byKey: Map<string, TagDefinition>;
  byAlias: Map<string, TagDefinition>;
} {
  const byKey = new Map<string, TagDefinition>();
  const byAlias = new Map<string, TagDefinition>();
  for (const tag of vocabulary) {
    byKey.set(normalizeTagKey(tag.name), tag);
  }
  for (const tag of vocabulary) {
    for (const alias of (tag.aliases ?? "")
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean)) {
      const key = normalizeTagKey(alias);
      if (key && !byKey.has(key) && !byAlias.has(key)) {
        byAlias.set(key, tag);
      }
    }
  }
  return { byKey, byAlias };
}

/** Attach AI-applied tags to a media item, recording provenance. */
export function attachAiTags(
  mediaId: number,
  tagIds: number[],
  confidenceByTagId: Map<number, number>,
  model: string,
  notes: string | null
): number {
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO media_tags (media_id, tag_id, source, confidence, updated_at)
     VALUES (?, ?, 'ai', ?, datetime('now'))
     ON CONFLICT(media_id, tag_id) DO NOTHING`
  );
  let inserted = 0;
  const tx = db.transaction(() => {
    for (const tagId of tagIds) {
      const result = insert.run(
        mediaId,
        tagId,
        confidenceByTagId.get(tagId) ?? null
      );
      inserted += result.changes;
    }
    db.prepare(
      `UPDATE media
       SET ai_tagged_at = datetime('now'), ai_model = ?, ai_notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(model, notes, mediaId);
  });
  tx();
  return inserted;
}

/** Mark a media item as seen by the AI without applying any tags. */
export function markMediaAiTagged(
  mediaId: number,
  model: string,
  notes: string | null
): void {
  const db = getDb();
  db.prepare(
    `UPDATE media
     SET ai_tagged_at = datetime('now'), ai_model = ?, ai_notes = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(model, notes, mediaId);
}

/** Library-level AI coverage counts. */
export function getAiLibraryStats(): AiLibraryStats {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN ai_tagged_at IS NOT NULL THEN 1 ELSE 0 END) AS ai_tagged,
              SUM(CASE WHEN ai_tagged_at IS NULL THEN 1 ELSE 0 END) AS untagged,
              SUM(CASE WHEN EXISTS (
                    SELECT 1 FROM media_tags mt
                    WHERE mt.media_id = media.id AND COALESCE(mt.source, 'manual') = 'manual'
                  ) THEN 1 ELSE 0 END) AS manually_tagged
       FROM media`
    )
    .get() as {
    total: number;
    ai_tagged: number | null;
    untagged: number | null;
    manually_tagged: number | null;
  };
  const links = db
    .prepare(
      `SELECT SUM(CASE WHEN source = 'ai' THEN 1 ELSE 0 END) AS ai_applied,
              SUM(CASE WHEN COALESCE(source, 'manual') = 'manual' THEN 1 ELSE 0 END) AS manual_applied
       FROM media_tags`
    )
    .get() as { ai_applied: number | null; manual_applied: number | null };
  return {
    total: row.total,
    aiTagged: row.ai_tagged ?? 0,
    untagged: row.untagged ?? 0,
    manuallyTagged: row.manually_tagged ?? 0,
    aiAppliedTags: links.ai_applied ?? 0,
    manualAppliedTags: links.manual_applied ?? 0,
  };
}

/** Resolve a free-form tag typed by a user to an existing definition (or null). */
export function findTagByName(name: string): TagDefinition | null {
  const db = getDb();
  const row = db
    .prepare(`${DEFINITION_SELECT} WHERE t.name = ? COLLATE NOCASE`)
    .get(name.trim()) as TagDefinitionRow | undefined;
  return row ? toDefinition(row) : null;
}

/** Category list currently present in the DB, for editor filter chips. */
export function getTagCategories(): string[] {
  const db = getDb();
  return (
    db
      .prepare(
        "SELECT DISTINCT category FROM tags WHERE category IS NOT NULL AND category != '' ORDER BY category"
      )
      .all() as { category: string }[]
  ).map((r) => r.category);
}

/** Suggested category ordering for tags created from the editor. */
export const CATEGORY_ORDER: string[] = [
  "Ethnicity",
  "Appearance",
  "Hair",
  "Body",
  "Breasts",
  "Act",
  "Position",
  "Setting",
  "Other",
];

export type { TagCategory };

/**
 * Delete AI-applied tags so auto-tagging can start over.
 *
 * Untagged jobs skip media that already has `ai_tagged_at` set
 * (`resolveScopeMediaIds` in jobs.ts). Clearing that column, plus the
 * companion `ai_model` / `ai_notes` bookkeeping, is what lets the next job
 * tag those items again. Rows in `ai_jobs` / `ai_job_items` are history and
 * are not touched. Manual `media_tags` rows (source 'manual', or unset) are
 * never deleted.
 *
 * This is an automated reset, not a person judging a tag. It deletes AI
 * links directly and must not write `ai_tag_feedback`. Human removals go
 * through `removeMediaTags`.
 */
import { getDb } from "@/lib/db";
import { getDescendantFolderIds, getFolderById } from "@/lib/db/folders";
import { getActiveJob } from "./jobs";

export class AiTagResetError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "AiTagResetError";
    this.status = status;
  }
}

export interface AiTagResetResult {
  /** media_tags rows with source='ai' that were deleted. */
  deleted: number;
  /** Media rows whose AI skip marker was cleared. */
  mediaReset: number;
  /** Null when the whole library was reset. */
  folderId: number | null;
}

function activeJobMessage(id: number, status: string): string {
  if (status === "paused") {
    return `Cannot delete AI tags while job #${id} is paused. Stop it, or resume it and let it finish, before deleting AI tags.`;
  }
  if (status === "stopping") {
    return `Cannot delete AI tags while job #${id} is stopping. Wait until it finishes.`;
  }
  return `Cannot delete AI tags while job #${id} is ${status}. Stop it or wait until it finishes.`;
}

/**
 * Delete source='ai' tag links and clear the per-media skip marker.
 *
 * Pass a folder id to limit the reset to that folder and its descendants.
 * Omit it (or pass null) to reset the whole library. Runs in one transaction
 * and refuses while any AI job is queued, running, paused, or stopping.
 */
export function resetAiAppliedTags(folderId?: number | null): AiTagResetResult {
  const scopedFolderId =
    folderId === undefined || folderId === null ? null : folderId;

  let folderIds: number[] | null = null;
  if (scopedFolderId !== null) {
    if (!Number.isInteger(scopedFolderId) || scopedFolderId <= 0) {
      throw new AiTagResetError("folderId must be a positive integer", 400);
    }
    const folder = getFolderById(scopedFolderId);
    if (!folder) {
      throw new AiTagResetError(
        `Folder #${scopedFolderId} was not found`,
        404
      );
    }
    folderIds = [scopedFolderId, ...getDescendantFolderIds(scopedFolderId)];
  }

  const db = getDb();
  const run = db.transaction((): AiTagResetResult => {
    const active = getActiveJob();
    if (active) {
      throw new AiTagResetError(
        activeJobMessage(active.id, active.status),
        409
      );
    }

    if (folderIds) {
      const placeholders = folderIds.map(() => "?").join(", ");
      const deleted = db
        .prepare(
          `DELETE FROM media_tags
           WHERE source = 'ai'
             AND media_id IN (
               SELECT id FROM media WHERE folder_id IN (${placeholders})
             )`
        )
        .run(...folderIds).changes;
      const mediaReset = db
        .prepare(
          `UPDATE media
           SET ai_tagged_at = NULL,
               ai_model = NULL,
               ai_notes = NULL,
               updated_at = datetime('now')
           WHERE folder_id IN (${placeholders})
             AND (
               ai_tagged_at IS NOT NULL
               OR ai_model IS NOT NULL
               OR ai_notes IS NOT NULL
             )`
        )
        .run(...folderIds).changes;
      return { deleted, mediaReset, folderId: scopedFolderId };
    }

    const deleted = db
      .prepare("DELETE FROM media_tags WHERE source = 'ai'")
      .run().changes;
    const mediaReset = db
      .prepare(
        `UPDATE media
         SET ai_tagged_at = NULL,
             ai_model = NULL,
             ai_notes = NULL,
             updated_at = datetime('now')
         WHERE ai_tagged_at IS NOT NULL
            OR ai_model IS NOT NULL
            OR ai_notes IS NOT NULL`
      )
      .run().changes;
    return { deleted, mediaReset, folderId: null };
  });

  return run();
}

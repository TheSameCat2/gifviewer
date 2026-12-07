"use client";

import type { TagRow } from "@/lib/db/media";
import { MediaTagManager } from "./MediaTagManager";
import { TagVocabularyManager } from "./TagVocabularyManager";

export type TagManagerMode = "media" | "vocabulary";

export interface TagManagerProps {
  mode: TagManagerMode;
  /** Required in media mode. */
  mediaId?: number;
  /** Current tags on the media item (media mode only). */
  appliedTags?: TagRow[];
  /** Receives the full tag list after every add/remove (media mode only). */
  onTagsChanged?: (tags: TagRow[]) => void;
}

/**
 * Single entry point for the tag editor. Media mode edits the tags of one
 * item, vocabulary mode manages the shared tag definitions.
 */
export function TagManager({ mode, mediaId, appliedTags, onTagsChanged }: TagManagerProps) {
  if (mode === "media") {
    if (typeof mediaId !== "number") {
      return (
        <p className="text-sm text-destructive">
          No media item selected for tag editing.
        </p>
      );
    }
    return (
      <MediaTagManager
        mediaId={mediaId}
        appliedTags={appliedTags ?? []}
        onTagsChanged={onTagsChanged}
      />
    );
  }

  return <TagVocabularyManager />;
}

"use client";

import { useState } from "react";
import { ListChecksIcon, TagsIcon } from "lucide-react";
import type { TagRow } from "@/lib/db/media";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TagManager, type TagManagerMode } from "./TagManager";

export interface TagEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called once the close animation has finished (focus restoration point). */
  onClosed?: () => void;
  /** Defaults to "media". */
  mode?: TagManagerMode;
  /** Required in media mode. */
  mediaId?: number;
  mediaFilename?: string;
  /** Current tags on the media item (media mode only). */
  appliedTags?: TagRow[];
  /** Receives the full tag list after every add/remove (media mode only). */
  onTagsChanged?: (tags: TagRow[]) => void;
}

/**
 * Modal wrapper around the tag editor. The fullscreen viewer opens it in media
 * mode; vocabulary mode can be used anywhere a dialog-style editor is wanted.
 */
export function TagEditorDialog({
  open,
  onOpenChange,
  onClosed,
  mode = "media",
  mediaId,
  mediaFilename,
  appliedTags,
  onTagsChanged,
}: TagEditorDialogProps) {
  const canSwitchModes = typeof mediaId === "number";
  const [activeMode, setActiveMode] = useState<TagManagerMode>(mode);

  // Reset to the caller's mode when the dialog closes so the next open starts
  // on the item's tags rather than a stale vocabulary view.
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) setActiveMode(mode);
    onOpenChange(nextOpen);
  };

  const isMediaMode = activeMode === "media" && typeof mediaId === "number";

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (!nextOpen) onClosed?.();
      }}
    >
      <DialogContent className="z-[60] flex h-[min(88vh,44rem)] w-full max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <DialogTitle className="flex items-center gap-1.5">
              <TagsIcon className="size-4" aria-hidden />
              {isMediaMode ? "Edit tags" : "Tag vocabulary"}
            </DialogTitle>
            {canSwitchModes ? (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() =>
                  setActiveMode((current) =>
                    current === "media" ? "vocabulary" : "media"
                  )
                }
              >
                {isMediaMode ? (
                  <>
                    <TagsIcon className="size-3" aria-hidden />
                    Edit vocabulary descriptions
                  </>
                ) : (
                  <>
                    <ListChecksIcon className="size-3" aria-hidden />
                    Back to item tags
                  </>
                )}
              </Button>
            ) : null}
          </div>
          <DialogDescription>
            {isMediaMode && mediaFilename ? (
              <>
                Tags applied to{" "}
                <span className="font-medium text-foreground">
                  {mediaFilename}
                </span>
                .{" "}
              </>
            ) : null}
            Tag descriptions are sent to the AI model so it applies each tag
            consistently.
          </DialogDescription>
        </DialogHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-4 py-3">
            {isMediaMode ? (
              <TagManager
                key={mediaId}
                mode="media"
                mediaId={mediaId}
                appliedTags={appliedTags}
                onTagsChanged={onTagsChanged}
              />
            ) : (
              <TagManager mode="vocabulary" />
            )}
          </div>
        </ScrollArea>

        <DialogFooter className="mx-0 mb-0 rounded-b-xl border-t bg-muted/50 px-4 py-2 sm:justify-end">
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

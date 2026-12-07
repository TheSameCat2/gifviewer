"use client";

import { useState } from "react";
import Image from "next/image";
import { Loader2Icon, TriangleAlertIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface MontageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mediaId: number | null;
  filename: string | null;
  montageFrames?: number;
}

interface MontagePreviewProps {
  mediaId: number;
  label: string;
}

/**
 * The actual montage image. Kept as its own component so the dialog can remount
 * it per media item, which resets the loading/error state without an effect.
 */
function MontagePreview({ mediaId, label }: MontagePreviewProps) {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border bg-muted">
      {failed ? (
        <div className="absolute inset-0 grid place-items-center gap-2 p-4 text-center text-sm text-muted-foreground">
          <TriangleAlertIcon className="size-5" aria-hidden="true" />
          Could not build the montage for this media item.
        </div>
      ) : (
        <>
          {loading ? (
            <div
              className="absolute inset-0 animate-pulse bg-muted"
              aria-hidden="true"
            />
          ) : null}
          <Image
            src={`/api/ai/montage/${mediaId}`}
            alt={`Montage preview for ${label}`}
            fill
            unoptimized
            loading="eager"
            sizes="(min-width: 640px) 42rem, 100vw"
            className="object-contain"
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setFailed(true);
            }}
          />
          {loading ? (
            <div className="absolute inset-0 grid place-items-center">
              <Loader2Icon
                className="size-5 animate-spin text-muted-foreground"
                aria-hidden="true"
              />
              <span className="sr-only">Building montage…</span>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Shows the exact montage image that is sent to the vision model. */
export function MontageDialog({
  open,
  onOpenChange,
  mediaId,
  filename,
  montageFrames,
}: MontageDialogProps) {
  const label = filename ?? (mediaId ? `Media #${mediaId}` : "No media selected");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Montage preview</DialogTitle>
          <DialogDescription>
            The exact image the model receives for {label}
            {montageFrames && montageFrames > 0
              ? ` — up to ${montageFrames} sampled frame${
                  montageFrames === 1 ? "" : "s"
                } arranged into a grid`
              : ""}
            .
          </DialogDescription>
        </DialogHeader>

        {mediaId ? (
          <MontagePreview
            key={`${mediaId}-${open ? "open" : "closed"}`}
            mediaId={mediaId}
            label={label}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            No media item is currently being processed.
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          Generated on demand with the settings currently saved on the server.
        </p>
      </DialogContent>
    </Dialog>
  );
}

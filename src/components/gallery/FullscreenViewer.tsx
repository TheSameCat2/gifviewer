"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  SparklesIcon,
  StarIcon,
  TagsIcon,
  XIcon,
} from "lucide-react";
import { MediaRow, TagRow } from "@/lib/db/media";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TagEditorDialog } from "@/components/tags/TagEditorDialog";

interface FolderOption {
  id: number;
  name: string;
  path: string;
}

interface FullscreenViewerProps {
  item: MediaRow;
  backHref: string;
  previousHref: string | null;
  nextHref: string | null;
  initialTags: TagRow[];
  folderOptions: FolderOption[];
}

function isVideoMime(mimeType: string | null): boolean {
  return mimeType === "video/webm";
}

/** Animated items get an AI montage preview (several frames are sampled). */
function isAnimatedMime(mimeType: string | null): boolean {
  return mimeType === "image/gif" || isVideoMime(mimeType);
}

/** True when digit keys should type into a field instead of setting a star rating. */
function isDigitShortcutBlocked(
  target: EventTarget | null,
  tagInput: HTMLInputElement | null
): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target === tagInput) {
    return tagInput.value.length > 0;
  }
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) {
    return target.type === "text" || target.type === "search" || target.type === "email";
  }
  return false;
}

function formatFileSize(bytes: number | null): string {
  if (bytes === null) return "Unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

async function patchMedia(id: number, body: Record<string, unknown>) {
  const res = await fetch(`/api/media/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return res.json();
}

export function FullscreenViewer({
  item,
  backHref,
  previousHref,
  nextHref,
  initialTags,
  folderOptions,
}: FullscreenViewerProps) {
  const router = useRouter();
  const isVideo = isVideoMime(item.mime_type);
  const isAnimated = isAnimatedMime(item.mime_type);
  const mediaSrc = `/api/media/${item.id}`;

  const [rating, setRating] = useState(item.rating);
  const [tags, setTags] = useState<TagRow[]>(initialTags);
  const [tagInput, setTagInput] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedFolderId, setSelectedFolderId] = useState<number | "">(item.folder_id ?? "");
  const [tagEditorOpen, setTagEditorOpen] = useState(false);

  const tagInputRef = useRef<HTMLInputElement>(null);
  const tagInputShouldFocusRef = useRef(false);

  // Resync local state when the viewed media changes (e.g., Previous/Next navigation)
  useEffect(() => {
    setRating(item.rating);
    setTags(initialTags);
    setSelectedFolderId(item.folder_id ?? "");
    setTagInput("");
    setError(null);
    setPending(false);
    setTagEditorOpen(false);
    tagInputShouldFocusRef.current = false;

    const focusTagInput = () => {
      tagInputRef.current?.focus({ preventScroll: true });
    };
    focusTagInput();

    // Next.js restores focus to the clicked Previous/Next control after
    // client navigation. Recapture the tag field for a brief window.
    const onFocusIn = (event: FocusEvent) => {
      if (event.target !== tagInputRef.current) {
        focusTagInput();
      }
    };
    document.addEventListener("focusin", onFocusIn, true);
    const frame = requestAnimationFrame(focusTagInput);
    const timeout = window.setTimeout(() => {
      document.removeEventListener("focusin", onFocusIn, true);
      focusTagInput();
    }, 150);

    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      document.removeEventListener("focusin", onFocusIn, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- These are initial values that should only trigger reset on item.id change
  }, [item.id, item.folder_id]);

  // Restore tag input focus after a rating or tag mutation
  useEffect(() => {
    if (!pending && tagInputShouldFocusRef.current) {
      tagInputShouldFocusRef.current = false;
      tagInputRef.current?.focus();
    }
  }, [pending]);

  const currentFolderName = folderOptions.find((f) => f.id === item.folder_id)?.name ?? "/";

  const handleRating = useCallback(
    async (r: number) => {
      setPending(true);
      setError(null);
      tagInputShouldFocusRef.current = true;
      try {
        const res = await patchMedia(item.id, { action: "setRating", rating: r });
        setRating(res.rating);
        setTags(res.tags);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to update rating");
      } finally {
        setPending(false);
      }
    },
    [item.id]
  );

  // Left/right always go to the previous/next item, even while the tag
  // input (or other controls) are focused. Capture so the field cannot
  // steal the arrows for caret movement. Number keys 1-5 set the star
  // rating unless the user is already typing a tag.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // The tag editor dialog owns the keyboard while it is open (Escape
      // closes it, arrows move the caret in its fields, digits type).
      if (tagEditorOpen) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.isComposing) return;

      if (e.key === "Escape") {
        e.preventDefault();
        router.push(backHref, { scroll: false });
        return;
      }

      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        if (e.key === "ArrowLeft" && previousHref !== null) {
          router.push(previousHref, { scroll: false });
        } else if (e.key === "ArrowRight" && nextHref !== null) {
          router.push(nextHref, { scroll: false });
        }
        return;
      }

      if (/^[1-5]$/.test(e.key)) {
        if (isDigitShortcutBlocked(e.target, tagInputRef.current)) return;
        e.preventDefault();
        if (pending) return;
        const star = Number(e.key);
        void handleRating(star === rating ? 0 : star);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [backHref, previousHref, nextHref, router, handleRating, rating, pending, tagEditorOpen]);

  const handleAddTag = useCallback(async () => {
    const trimmed = tagInput.trim();
    if (!trimmed) return;
    setPending(true);
    setError(null);
    try {
      const res = await patchMedia(item.id, { action: "addTag", tag: trimmed });
      setTags(res.tags);
      setTagInput("");
      tagInputShouldFocusRef.current = true;
      window.dispatchEvent(
        new CustomEvent("mediaTagsChanged", {
          detail: { mediaId: item.id, hasTags: res.tags.length > 0 },
        })
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add tag");
    } finally {
      setPending(false);
    }
  }, [item.id, tagInput]);

  const handleRemoveTag = useCallback(
    async (tagId: number) => {
      setPending(true);
      setError(null);
      try {
        const res = await patchMedia(item.id, { action: "removeTag", tagId });
        setTags(res.tags);
        window.dispatchEvent(
          new CustomEvent("mediaTagsChanged", {
            detail: { mediaId: item.id, hasTags: res.tags.length > 0 },
          })
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to remove tag");
      } finally {
        setPending(false);
      }
    },
    [item.id]
  );

  // Tag changes made in the editor dialog: sync the badges and notify the grid.
  const handleTagsChanged = useCallback(
    (nextTags: TagRow[]) => {
      setTags(nextTags);
      window.dispatchEvent(
        new CustomEvent("mediaTagsChanged", {
          detail: { mediaId: item.id, hasTags: nextTags.length > 0 },
        })
      );
    },
    [item.id]
  );

  const handleTagEditorOpenChange = useCallback((open: boolean) => {
    setTagEditorOpen(open);
  }, []);

  const handleTagEditorClosed = useCallback(() => {
    // Hand the keyboard back to the inline tag field so the existing typing
    // and 1-5 rating shortcuts keep working as before.
    tagInputRef.current?.focus({ preventScroll: true });
  }, []);

  const handleSort = useCallback(
    async (direction: "earlier" | "later") => {
      setPending(true);
      setError(null);
      try {
        await patchMedia(item.id, { action: "sortMedia", direction });
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to sort");
      } finally {
        setPending(false);
      }
    },
    [item.id, router]
  );

  const handleMove = useCallback(async () => {
    const target = selectedFolderId === "" ? null : Number(selectedFolderId);
    if (target === null) return;
    if (target === item.folder_id) return;
    setPending(true);
    setError(null);
    try {
      const res = await patchMedia(item.id, { action: "moveMedia", targetFolderId: target });
      if (res.moved) {
        router.push(`/?folder=${target}&media=${item.id}`);
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to move");
    } finally {
      setPending(false);
    }
  }, [item.id, item.folder_id, selectedFolderId, router]);

  // --- File operations ---

  const handleCut = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      await fetch("/api/clipboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: item.id, operation: "cut" }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to cut");
    } finally {
      setPending(false);
    }
  }, [item.id]);

  const handleCopy = useCallback(async () => {
    setPending(true);
    setError(null);
    try {
      await fetch("/api/clipboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mediaId: item.id, operation: "copy" }),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to copy");
    } finally {
      setPending(false);
    }
  }, [item.id]);

  const handlePasteHere = useCallback(async () => {
    if (item.folder_id === null) return;
    setPending(true);
    setError(null);
    try {
      await fetch("/api/clipboard", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "paste", targetFolderId: item.folder_id }),
      });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to paste");
    } finally {
      setPending(false);
    }
  }, [item.folder_id, router]);

  const handleDelete = useCallback(async () => {
    const confirmed = window.confirm("Are you sure you want to delete this file? This cannot be undone.");
    if (!confirmed) return;
    setPending(true);
    setError(null);
    try {
      await fetch(`/api/media/${item.id}`, { method: "DELETE" });
      window.dispatchEvent(new CustomEvent("mediaDeleted", { detail: item.id }));
      router.push(backHref);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setPending(false);
    }
  }, [item.id, backHref, router]);

  const handleUpload = useCallback(async () => {
    if (item.folder_id === null) return;
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*,video/webm,.gif";
    input.onchange = async () => {
      if (!input.files) return;
      for (const file of Array.from(input.files)) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("targetFolderId", String(item.folder_id));
        await fetch("/api/upload", { method: "POST", body: fd });
      }
      router.refresh();
    };
    input.click();
  }, [item.folder_id, router]);

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
    >
      {/* Close sits above the centered nav strip. The strip is full-width, so
          without pointer-events-none its empty space swallows Close clicks. */}
      <Button
        variant="secondary"
        size="sm"
        className="absolute left-4 top-4 z-20 bg-black/50 text-white hover:bg-black/70"
        render={<Link href={backHref} scroll={false} />}
      >
        <XIcon data-icon="inline-start" />
        Close
      </Button>

      <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center gap-2">
        {previousHref !== null && (
          <Button
            variant="secondary"
            size="sm"
            className="pointer-events-auto bg-black/50 text-white hover:bg-black/70"
            render={<Link href={previousHref} scroll={false} />}
          >
            <ChevronLeftIcon data-icon="inline-start" />
            Previous
          </Button>
        )}
        {nextHref !== null && (
          <Button
            variant="secondary"
            size="sm"
            className="pointer-events-auto bg-black/50 text-white hover:bg-black/70"
            render={<Link href={nextHref} scroll={false} />}
          >
            Next
            <ChevronRightIcon data-icon="inline-end" />
          </Button>
        )}
      </div>

      {/* Media */}
      <motion.div
        key={item.id}
        className="relative z-0 h-[85vh] w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] p-4"
        initial={{ opacity: 0, scale: 0.985 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: "easeOut" }}
      >
        {isVideo ? (
          <video
            src={mediaSrc}
            controls
            autoPlay
            loop
            playsInline
            className="h-full w-full object-contain"
          />
        ) : (
          <Image
            src={mediaSrc}
            alt={item.filename}
            fill
            unoptimized
            priority
            sizes="100vw"
            className="object-contain"
          />
        )}
      </motion.div>

      {/* Metadata bar */}
      <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/80 to-transparent px-4 py-4">
        <p className="text-center text-sm font-medium text-white">{item.filename}</p>
        <div className="mt-1 flex-center flex justify-center gap-4 text-xs text-zinc-300">
          {item.mime_type && <span>{item.mime_type}</span>}
          {item.file_size !== null && <span>{formatFileSize(item.file_size)}</span>}
          {item.width !== null && item.height !== null && (
            <span>
              {item.width}×{item.height}
            </span>
          )}
          {item.duration_secs !== null && (
            <span>{item.duration_secs.toFixed(1)}s</span>
          )}
        </div>

        {/* Star rating */}
        <div className="mt-2 flex items-center justify-center gap-1">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => handleRating(star === rating ? 0 : star)}
              disabled={pending}
              className={`rounded p-0.5 transition-colors disabled:opacity-50 ${
                star <= rating ? "text-amber-400" : "text-zinc-500 hover:text-amber-300"
              }`}
              aria-label={`Rate ${star} star${star !== 1 ? "s" : ""}`}
            >
              <StarIcon
                className="size-5"
                fill={star <= rating ? "currentColor" : "none"}
              />
            </button>
          ))}
          {rating > 0 && (
            <button
              type="button"
              onClick={() => handleRating(0)}
              disabled={pending}
              className="ml-1 text-xs text-zinc-400 hover:text-zinc-200 disabled:opacity-50"
            >
              clear
            </button>
          )}
        </div>

        {/* Tags */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1">
          {tags.map((tag) => (
            <Badge
              key={tag.id}
              variant="secondary"
              className="gap-1 bg-white/20 pr-1 text-white"
            >
              {tag.name}
              {tag.source === "ai" && (
                <span
                  className="rounded bg-white/25 px-1 text-[9px] font-semibold tracking-wide uppercase"
                  title="Applied by the AI"
                  aria-label="Applied by the AI"
                >
                  AI
                </span>
              )}
              <button
                type="button"
                onClick={() => handleRemoveTag(tag.id)}
                disabled={pending}
                className="rounded-full p-0.5 hover:bg-white/20 disabled:opacity-50"
                aria-label={`Remove tag ${tag.name}`}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
          <div className="flex items-center gap-1">
            <input
              ref={tagInputRef}
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddTag()}
              placeholder="add tag"
              autoFocus
              data-testid="add-tag-input"
              className="w-24 rounded bg-white/10 px-2 py-0.5 text-xs text-white placeholder-zinc-400 outline-none ring-1 ring-white/30 focus:ring-2 focus:ring-white"
            />
            <button
              onClick={handleAddTag}
              disabled={pending || !tagInput.trim()}
              className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
            >
              +
            </button>
          </div>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => setTagEditorOpen(true)}
            className="bg-white/20 text-white hover:bg-white/30"
            title="Edit tags"
          >
            <TagsIcon data-icon="inline-start" />
            Edit tags
          </Button>
          {isAnimated && (
            <a
              href={`/api/ai/montage/${item.id}`}
              target="_blank"
              rel="noreferrer"
              title="Preview what the AI sees"
              className="inline-flex items-center gap-1 rounded bg-white/20 px-2 py-1 text-xs text-white transition-colors hover:bg-white/30"
            >
              <SparklesIcon className="size-3" aria-hidden />
              AI montage
            </a>
          )}
        </div>

        {/* Move / Sort controls */}
        <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
          <span className="text-xs text-zinc-400">Sort:</span>
          <button
            onClick={() => handleSort("earlier")}
            disabled={pending}
            className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
            aria-label="Move earlier"
          >
            ← Earlier
          </button>
          <button
            onClick={() => handleSort("later")}
            disabled={pending}
            className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
            aria-label="Move later"
          >
            Later →
          </button>
          <span className="mx-1 text-zinc-500">|</span>
          <span className="text-xs text-zinc-400">
            Folder: <span className="text-zinc-300">{currentFolderName}</span>
          </span>
          <select
            value={selectedFolderId}
            onChange={(e) => setSelectedFolderId(e.target.value === "" ? "" : Number(e.target.value))}
            disabled={pending}
            className="rounded bg-white/10 px-2 py-0.5 text-xs text-white disabled:opacity-50"
          >
            <option value="">-- Select --</option>
            {folderOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.name || "/"}
              </option>
            ))}
          </select>
          <button
            onClick={handleMove}
            disabled={pending || selectedFolderId === "" || selectedFolderId === item.folder_id}
            className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
          >
            Move
          </button>
        </div>

        {/* File operations */}
        <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">
          <button
            onClick={handleCut}
            disabled={pending}
            className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
          >
            ✂ Cut
          </button>
          <button
            onClick={handleCopy}
            disabled={pending}
            className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
          >
            📋 Copy
          </button>
          {item.folder_id !== null && (
            <button
              onClick={handlePasteHere}
              disabled={pending}
              className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
            >
              📌 Paste here
            </button>
          )}
          {item.folder_id !== null && (
            <button
              onClick={handleUpload}
              disabled={pending}
              className="rounded bg-white/20 px-2 py-0.5 text-xs text-white hover:bg-white/30 disabled:opacity-50"
            >
              + Upload
            </button>
          )}
          <span className="mx-1 text-zinc-500">|</span>
          <button
            onClick={handleDelete}
            disabled={pending}
            className="rounded bg-red-600/40 px-2 py-0.5 text-xs text-white hover:bg-red-600/60 disabled:opacity-50"
          >
            🗑 Delete
          </button>
        </div>

        {error && <p className="mt-1 text-center text-xs text-red-400">{error}</p>}
        {pending && <p className="mt-1 text-center text-xs text-zinc-400">…</p>}
      </div>

      <TagEditorDialog
        open={tagEditorOpen}
        onOpenChange={handleTagEditorOpenChange}
        onClosed={handleTagEditorClosed}
        mediaId={item.id}
        mediaFilename={item.filename}
        appliedTags={tags}
        onTagsChanged={handleTagsChanged}
      />
    </motion.div>
  );
}

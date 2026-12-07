"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertTriangleIcon,
  Loader2Icon,
  PlusIcon,
  SparklesIcon,
} from "lucide-react";
import type { TagRow } from "@/lib/db/media";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  TagApiError,
  addTagToMedia,
  createTag,
  errorMessage,
  removeTagFromMedia,
} from "./tag-api";
import { useTagVocabulary } from "./useTagVocabulary";
import {
  AppliedByAiBadge,
  TagFilters,
  buildCategoryOptions,
  fieldInputClass,
  filterTags,
  groupTagsByCategory,
} from "./tag-shared";

interface MediaTagManagerProps {
  mediaId: number;
  /** Tags currently applied to the media item; the manager owns the copy after mount. */
  appliedTags: TagRow[];
  /** Called with the full applied tag list after every add/remove. */
  onTagsChanged?: (tags: TagRow[]) => void;
}

/**
 * Media mode of the tag editor: check/uncheck the vocabulary against one
 * media item and create new tags on the fly.
 */
export function MediaTagManager({
  mediaId,
  appliedTags,
  onTagsChanged,
}: MediaTagManagerProps) {
  const {
    vocabulary,
    categories,
    allowedCategories,
    loading,
    loadError,
    loadVocabulary,
  } = useTagVocabulary();

  const [applied, setApplied] = useState<TagRow[]>(appliedTags);
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [busyTagId, setBusyTagId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newTagName, setNewTagName] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const appliedIds = useMemo(() => new Set(applied.map((tag) => tag.id)), [applied]);

  const categoryOptions = useMemo(
    () => buildCategoryOptions(vocabulary, categories),
    [vocabulary, categories]
  );

  const filtered = useMemo(
    () => filterTags(vocabulary, query, categoryFilter),
    [vocabulary, query, categoryFilter]
  );

  const groups = useMemo(
    () => groupTagsByCategory(filtered, allowedCategories),
    [filtered, allowedCategories]
  );

  async function setTagApplied(tagId: number, tagName: string, next: boolean) {
    setBusyTagId(tagId);
    setError(null);
    setNotice(null);
    try {
      const nextTags = next
        ? await addTagToMedia(mediaId, tagName)
        : await removeTagFromMedia(mediaId, tagId);
      setApplied(nextTags);
      onTagsChanged?.(nextTags);
      // Usage counts on the vocabulary are now stale; refresh silently.
      void loadVocabulary(true);
    } catch (err) {
      setError(errorMessage(err, "Failed to update the tag"));
    } finally {
      setBusyTagId(null);
    }
  }

  async function handleCreateAndApply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newTagName.trim();
    if (!name) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      let created = false;
      try {
        await createTag({ name, category: "Other", aiEnabled: false });
        created = true;
      } catch (err) {
        // A duplicate just means the tag already exists — apply it by name.
        if (!(err instanceof TagApiError) || err.status !== 409) throw err;
      }
      const nextTags = await addTagToMedia(mediaId, name);
      setApplied(nextTags);
      onTagsChanged?.(nextTags);
      setNewTagName("");
      await loadVocabulary(true);
      setNotice(
        created
          ? `Created “${name}” and applied it. Add a description in the vocabulary so the AI knows when to use it.`
          : `“${name}” was already in the vocabulary — applied it.`
      );
    } catch (err) {
      setError(errorMessage(err, "Failed to add the tag"));
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4">
      <Alert>
        <SparklesIcon aria-hidden />
        <AlertDescription>
          Tag descriptions are sent to the AI model so it applies each tag
          consistently.{" "}
          <Link
            href="/tags"
            className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
          >
            Edit the vocabulary
          </Link>{" "}
          to refine them.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertTriangleIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      {/* Applied tags first */}
      <section aria-labelledby="applied-tags-heading" className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 id="applied-tags-heading" className="text-sm font-semibold">
            Applied to this item
          </h3>
          <span className="text-xs text-muted-foreground">
            {applied.length === 0
              ? "None"
              : `${applied.length} tag${applied.length === 1 ? "" : "s"}`}
          </span>
        </div>
        {applied.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            No tags applied yet. Check a tag in the vocabulary below to apply
            it.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {applied.map((tag) => (
              <li
                key={tag.id}
                className="flex items-center gap-1.5 rounded-full border bg-secondary/60 py-1 pr-2.5 pl-2"
              >
                <Checkbox
                  id={`applied-tag-${tag.id}`}
                  checked
                  disabled={busyTagId === tag.id}
                  onCheckedChange={(checked) => {
                    if (!checked) void setTagApplied(tag.id, tag.name, false);
                  }}
                  aria-label={`Remove tag ${tag.name}`}
                />
                <label
                  htmlFor={`applied-tag-${tag.id}`}
                  className="cursor-pointer text-xs font-medium"
                >
                  {tag.name}
                </label>
                <AppliedByAiBadge source={tag.source} />
                {busyTagId === tag.id && (
                  <Loader2Icon
                    className="size-3 animate-spin text-muted-foreground"
                    aria-hidden
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Full vocabulary */}
      <section aria-labelledby="vocabulary-heading" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="vocabulary-heading" className="text-sm font-semibold">
            Vocabulary
          </h3>
          <span className="text-xs text-muted-foreground">
            {filtered.length} of {vocabulary.length} tags
          </span>
        </div>

        <TagFilters
          query={query}
          onQueryChange={setQuery}
          categoryFilter={categoryFilter}
          onCategoryChange={setCategoryFilter}
          categoryOptions={categoryOptions}
          searchPlaceholder="Search tags…"
        />

        {loadError && (
          <Alert variant="destructive">
            <AlertTriangleIcon aria-hidden />
            <AlertDescription>
              {loadError}{" "}
              <button
                type="button"
                onClick={() => void loadVocabulary()}
                className="font-medium underline underline-offset-2"
              >
                Retry
              </button>
            </AlertDescription>
          </Alert>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
            Loading tags…
          </p>
        ) : vocabulary.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            The vocabulary is empty. Create a tag below, or{" "}
            <Link href="/tags" className="underline underline-offset-2">
              load the starter vocabulary
            </Link>
            .
          </p>
        ) : filtered.length === 0 ? (
          <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
            No tags match this search.
          </p>
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <div key={group.category} className="space-y-1.5">
                <h4 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                  {group.category}
                </h4>
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {group.tags.map((tag) => {
                    const isApplied = appliedIds.has(tag.id);
                    return (
                      <div
                        key={tag.id}
                        className={cn(
                          "flex items-start gap-2 rounded-md border p-2 transition-colors hover:bg-muted/50",
                          isApplied && "border-primary/40 bg-primary/5"
                        )}
                      >
                        <Checkbox
                          id={`media-tag-${tag.id}`}
                          className="mt-0.5"
                          checked={isApplied}
                          disabled={busyTagId === tag.id}
                          aria-label={
                            isApplied
                              ? `Remove tag ${tag.name}`
                              : `Apply tag ${tag.name}`
                          }
                          onCheckedChange={(checked) =>
                            void setTagApplied(tag.id, tag.name, checked)
                          }
                        />
                        <label
                          htmlFor={`media-tag-${tag.id}`}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <span className="flex flex-wrap items-center gap-1 text-sm font-medium">
                            {tag.name}
                            {!tag.aiEnabled && (
                              <span className="rounded border px-1 text-[9px] font-normal tracking-wide text-muted-foreground uppercase">
                                AI off
                              </span>
                            )}
                            {busyTagId === tag.id && (
                              <Loader2Icon
                                className="size-3 animate-spin text-muted-foreground"
                                aria-hidden
                              />
                            )}
                          </span>
                          {tag.description ? (
                            <span className="mt-0.5 line-clamp-2 block text-xs text-muted-foreground">
                              {tag.description}
                            </span>
                          ) : (
                            <span className="mt-0.5 block text-xs text-muted-foreground italic">
                              No description yet — the AI may apply this tag
                              inconsistently.
                            </span>
                          )}
                        </label>
                        <span
                          className="shrink-0 text-[11px] text-muted-foreground"
                          title={`${tag.usageCount ?? 0} media item(s) use this tag`}
                        >
                          {tag.usageCount ?? 0}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* New tag */}
      <form
        className="space-y-2 rounded-lg border bg-muted/30 p-3"
        onSubmit={handleCreateAndApply}
      >
        <label htmlFor="new-media-tag" className="block text-sm font-semibold">
          Create a new tag and apply it
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="new-media-tag"
            value={newTagName}
            onChange={(event) => setNewTagName(event.target.value)}
            placeholder="e.g. leather jacket"
            maxLength={80}
            className={cn(fieldInputClass, "max-w-xs flex-1")}
          />
          <Button
            type="submit"
            size="sm"
            disabled={creating || !newTagName.trim()}
          >
            {creating ? (
              <Loader2Icon className="animate-spin" data-icon="inline-start" />
            ) : (
              <PlusIcon data-icon="inline-start" />
            )}
            {creating ? "Adding…" : "Add & apply"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          New tags start excluded from the AI vocabulary until you add a
          description on the{" "}
          <Link href="/tags" className="underline underline-offset-2">
            tag page
          </Link>
          .
        </p>
      </form>
    </div>
  );
}

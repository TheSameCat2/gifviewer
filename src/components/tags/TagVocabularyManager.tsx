"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  AlertTriangleIcon,
  CheckIcon,
  Loader2Icon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { TagDefinition } from "@/lib/ai/types";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import {
  createTag,
  deleteTag,
  errorMessage,
  seedStarterVocabulary,
  updateTag,
} from "./tag-api";
import { useTagVocabulary } from "./useTagVocabulary";
import {
  AiToggle,
  TagFilters,
  buildCategoryOptions,
  fieldInputClass,
  fieldSelectClass,
  fieldTextareaClass,
  filterTags,
} from "./tag-shared";

interface TagDraft {
  name: string;
  description: string;
  category: string;
  aliases: string;
  aiEnabled: boolean;
  sortOrder: string;
}

interface CreateDraft {
  name: string;
  description: string;
  category: string;
  aliases: string;
  aiEnabled: boolean;
}

type SaveState = "idle" | "saving" | "saved" | "error";

const EMPTY_CREATE_DRAFT: CreateDraft = {
  name: "",
  description: "",
  category: "Other",
  aliases: "",
  aiEnabled: true,
};

const EMPTY_TAG_DRAFT: TagDraft = {
  name: "",
  description: "",
  category: "Other",
  aliases: "",
  aiEnabled: true,
  sortOrder: "0",
};

/**
 * Vocabulary mode of the tag editor: full CRUD over the shared tag
 * definitions, with AI-facing descriptions as the primary focus.
 */
export function TagVocabularyManager() {
  const {
    vocabulary,
    setVocabulary,
    categories,
    allowedCategories,
    loading,
    loadError,
    loadVocabulary,
  } = useTagVocabulary();

  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [createDraft, setCreateDraft] = useState<CreateDraft>(EMPTY_CREATE_DRAFT);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<TagDraft>(EMPTY_TAG_DRAFT);
  const [rowError, setRowError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [aiBusyId, setAiBusyId] = useState<number | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timeout);
  }, [notice]);

  const aiEnabledCount = useMemo(
    () => vocabulary.filter((tag) => tag.aiEnabled).length,
    [vocabulary]
  );

  const categoryOptions = useMemo(
    () => buildCategoryOptions(vocabulary, categories),
    [vocabulary, categories]
  );

  const filtered = useMemo(
    () => filterTags(vocabulary, query, categoryFilter),
    [vocabulary, query, categoryFilter]
  );

  const originalTag = useMemo(
    () => (editingId === null ? null : vocabulary.find((tag) => tag.id === editingId) ?? null),
    [editingId, vocabulary]
  );

  const draftDirty = useMemo(() => {
    if (!originalTag) return false;
    return (
      draft.name !== originalTag.name ||
      draft.description !== (originalTag.description ?? "") ||
      draft.category !== (originalTag.category ?? "Other") ||
      draft.aliases !== (originalTag.aliases ?? "") ||
      draft.aiEnabled !== originalTag.aiEnabled ||
      draft.sortOrder !== String(originalTag.sortOrder ?? 0)
    );
  }, [draft, originalTag]);

  function updateDraft(patch: Partial<TagDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (saveState === "saved" || saveState === "error") setSaveState("idle");
  }

  function startEdit(tag: TagDefinition) {
    setEditingId(tag.id);
    setDraft({
      name: tag.name,
      description: tag.description ?? "",
      category: tag.category ?? "Other",
      aliases: tag.aliases ?? "",
      aiEnabled: tag.aiEnabled,
      sortOrder: String(tag.sortOrder ?? 0),
    });
    setRowError(null);
    setSaveState("idle");
  }

  function cancelEdit() {
    setEditingId(null);
    setRowError(null);
    setSaveState("idle");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = createDraft.name.trim();
    if (!name) {
      setCreateError("Tag name is required");
      return;
    }
    setCreating(true);
    setCreateError(null);
    setError(null);
    setNotice(null);
    try {
      const tag = await createTag({
        name,
        description: createDraft.description.trim() || null,
        category: createDraft.category,
        aliases: createDraft.aliases.trim() || null,
        aiEnabled: createDraft.aiEnabled,
        sortOrder: 0,
      });
      setCreateDraft(EMPTY_CREATE_DRAFT);
      setCreateOpen(false);
      // Make sure the new tag is visible even if a search/filter is active.
      setQuery("");
      setCategoryFilter("all");
      await loadVocabulary(true);
      setNotice(
        `Created “${tag.name}”. Add a description so the AI applies it consistently.`
      );
      startEdit(tag);
    } catch (err) {
      setCreateError(errorMessage(err, "Failed to create the tag"));
    } finally {
      setCreating(false);
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>, tag: TagDefinition) {
    event.preventDefault();
    const name = draft.name.trim();
    if (!name) {
      setRowError("Tag name is required");
      setSaveState("error");
      return;
    }
    setSaveState("saving");
    setRowError(null);
    setError(null);
    const parsedSort = Number(draft.sortOrder);
    try {
      const updated = await updateTag(tag.id, {
        name,
        description: draft.description.trim() || null,
        category: draft.category,
        aliases: draft.aliases.trim() || null,
        aiEnabled: draft.aiEnabled,
        sortOrder: Number.isFinite(parsedSort) ? Math.round(parsedSort) : 0,
      });
      setVocabulary((current) =>
        current.map((existing) => (existing.id === updated.id ? updated : existing))
      );
      setSaveState("saved");
      setNotice(`Saved “${updated.name}”.`);
      void loadVocabulary(true);
    } catch (err) {
      setRowError(errorMessage(err, "Failed to save the tag"));
      setSaveState("error");
    }
  }

  async function handleDelete(tag: TagDefinition) {
    const usage = tag.usageCount ?? 0;
    const message =
      usage > 0
        ? `Delete tag “${tag.name}”? It will be removed from ${usage} media item${
            usage === 1 ? "" : "s"
          }. This cannot be undone.`
        : `Delete tag “${tag.name}”? This cannot be undone.`;
    if (!window.confirm(message)) return;

    setDeletingId(tag.id);
    setError(null);
    setNotice(null);
    try {
      await deleteTag(tag.id);
      setVocabulary((current) => current.filter((existing) => existing.id !== tag.id));
      if (editingId === tag.id) cancelEdit();
      setNotice(`Deleted “${tag.name}”.`);
      void loadVocabulary(true);
    } catch (err) {
      setError(errorMessage(err, "Failed to delete the tag"));
    } finally {
      setDeletingId(null);
    }
  }

  async function handleToggleAi(tag: TagDefinition) {
    setAiBusyId(tag.id);
    setError(null);
    try {
      const updated = await updateTag(tag.id, { aiEnabled: !tag.aiEnabled });
      setVocabulary((current) =>
        current.map((existing) => (existing.id === updated.id ? updated : existing))
      );
      setNotice(
        updated.aiEnabled
          ? `“${updated.name}” is included in the AI vocabulary.`
          : `“${updated.name}” is excluded from the AI vocabulary.`
      );
    } catch (err) {
      setError(errorMessage(err, "Failed to update the AI toggle"));
    } finally {
      setAiBusyId(null);
    }
  }

  async function handleSeed() {
    setSeeding(true);
    setError(null);
    setNotice(null);
    try {
      const result = await seedStarterVocabulary();
      await loadVocabulary(true);
      const inserted = typeof result.inserted === "number" ? result.inserted : 0;
      setNotice(
        inserted > 0
          ? `Loaded the starter vocabulary (${inserted} new tag${
              inserted === 1 ? "" : "s"
            }).`
          : "The starter vocabulary is already loaded."
      );
    } catch (err) {
      setError(errorMessage(err, "Failed to load the starter vocabulary"));
    } finally {
      setSeeding(false);
    }
  }

  const editCategoryChoices = useMemo(() => {
    const choices = new Set(allowedCategories);
    if (draft.category) choices.add(draft.category);
    if (originalTag?.category) choices.add(originalTag.category);
    return [...choices];
  }, [allowedCategories, draft.category, originalTag?.category]);

  return (
    <div className="space-y-4">
      <Alert>
        <SparklesIcon aria-hidden />
        <AlertDescription>
          Descriptions are sent to the AI model with every tagging request.
          Precise, concrete descriptions keep a tag applied consistently; vague
          ones make the model drift.
        </AlertDescription>
      </Alert>

      {error && (
        <Alert variant="destructive">
          <AlertTriangleIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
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
      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => setCreateOpen((open) => !open)}
            aria-expanded={createOpen}
          >
            {createOpen ? (
              <XIcon data-icon="inline-start" />
            ) : (
              <PlusIcon data-icon="inline-start" />
            )}
            {createOpen ? "Close form" : "New tag"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void loadVocabulary()}
            disabled={loading}
          >
            <RefreshCwIcon
              data-icon="inline-start"
              className={loading ? "animate-spin" : undefined}
            />
            Refresh
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {vocabulary.length} tag{vocabulary.length === 1 ? "" : "s"} ·{" "}
          {aiEnabledCount} AI-enabled
        </p>
      </div>

      {createOpen && (
        <form
          className="space-y-3 rounded-lg border bg-card p-4"
          onSubmit={handleCreate}
        >
          <h2 className="text-sm font-semibold">Create a tag</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label htmlFor="create-tag-name" className="text-xs font-medium">
                Name
              </label>
              <input
                id="create-tag-name"
                required
                maxLength={80}
                value={createDraft.name}
                onChange={(event) =>
                  setCreateDraft((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                placeholder="e.g. outdoor"
                className={fieldInputClass}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="create-tag-category" className="text-xs font-medium">
                Category
              </label>
              <select
                id="create-tag-category"
                value={createDraft.category}
                onChange={(event) =>
                  setCreateDraft((current) => ({
                    ...current,
                    category: event.target.value,
                  }))
                }
                className={fieldSelectClass}
              >
                {allowedCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label
              htmlFor="create-tag-description"
              className="text-xs font-medium"
            >
              Description for the AI{" "}
              <span className="font-normal text-muted-foreground">
                (strongly recommended)
              </span>
            </label>
            <textarea
              id="create-tag-description"
              rows={2}
              value={createDraft.description}
              onChange={(event) =>
                setCreateDraft((current) => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              placeholder="What qualifies for this tag, and what does not."
              className={fieldTextareaClass}
            />
            <p className="text-xs text-muted-foreground">
              The model reads this when deciding whether to apply the tag.
              Without a description the AI has no guidance for it.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1">
              <label htmlFor="create-tag-aliases" className="text-xs font-medium">
                Aliases{" "}
                <span className="font-normal text-muted-foreground">
                  (comma separated)
                </span>
              </label>
              <input
                id="create-tag-aliases"
                value={createDraft.aliases}
                onChange={(event) =>
                  setCreateDraft((current) => ({
                    ...current,
                    aliases: event.target.value,
                  }))
                }
                placeholder="alternate names the model might return"
                className={fieldInputClass}
              />
            </div>
            <div className="flex items-end pb-1.5">
              <label
                htmlFor="create-tag-ai"
                className="flex cursor-pointer items-center gap-2 text-sm"
              >
                <Checkbox
                  id="create-tag-ai"
                  aria-label="Include in AI vocabulary"
                  checked={createDraft.aiEnabled}
                  onCheckedChange={(checked) =>
                    setCreateDraft((current) => ({
                      ...current,
                      aiEnabled: checked,
                    }))
                  }
                />
                Include in AI vocabulary
              </label>
            </div>
          </div>
          {createError && (
            <Alert variant="destructive">
              <AlertTriangleIcon aria-hidden />
              <AlertDescription>{createError}</AlertDescription>
            </Alert>
          )}
          <div className="flex items-center gap-2">
            <Button
              type="submit"
              size="sm"
              disabled={creating || !createDraft.name.trim()}
            >
              {creating ? (
                <Loader2Icon className="animate-spin" data-icon="inline-start" />
              ) : (
                <PlusIcon data-icon="inline-start" />
              )}
              {creating ? "Creating…" : "Create tag"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setCreateOpen(false);
                setCreateError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {!loading && vocabulary.length === 0 && (
        <div className="rounded-lg border border-dashed p-6 text-center">
          <SparklesIcon
            className="mx-auto size-6 text-muted-foreground"
            aria-hidden
          />
          <h2 className="mt-2 text-sm font-semibold">The vocabulary is empty</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            Load the starter vocabulary for a curated set of tags with
            descriptions written for the AI, or create your first tag above.
          </p>
          <Button
            className="mt-3"
            size="sm"
            onClick={() => void handleSeed()}
            disabled={seeding}
          >
            {seeding ? (
              <Loader2Icon className="animate-spin" data-icon="inline-start" />
            ) : (
              <SparklesIcon data-icon="inline-start" />
            )}
            {seeding ? "Loading…" : "Load starter vocabulary"}
          </Button>
        </div>
      )}

      <TagFilters
        query={query}
        onQueryChange={setQuery}
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        categoryOptions={categoryOptions}
        searchPlaceholder="Search name, description, or alias…"
      />

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
          Loading tags…
        </p>
      ) : vocabulary.length > 0 && filtered.length === 0 ? (
        <p className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
          No tags match your search.
        </p>
      ) : (
        <ul className="space-y-2">
          {filtered.map((tag) =>
            editingId === tag.id ? (
              <li
                key={tag.id}
                className="rounded-lg border bg-card p-3 ring-1 ring-ring/30"
              >
                <form
                  className="space-y-3"
                  onSubmit={(event) => void handleSave(event, tag)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">Editing “{tag.name}”</h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      onClick={cancelEdit}
                      aria-label="Close the editor"
                    >
                      <XIcon />
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor={`edit-tag-name-${tag.id}`}
                        className="text-xs font-medium"
                      >
                        Name
                      </label>
                      <input
                        id={`edit-tag-name-${tag.id}`}
                        required
                        maxLength={80}
                        value={draft.name}
                        onChange={(event) =>
                          updateDraft({ name: event.target.value })
                        }
                        className={fieldInputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor={`edit-tag-category-${tag.id}`}
                        className="text-xs font-medium"
                      >
                        Category
                      </label>
                      <select
                        id={`edit-tag-category-${tag.id}`}
                        value={draft.category}
                        onChange={(event) =>
                          updateDraft({ category: event.target.value })
                        }
                        className={fieldSelectClass}
                      >
                        {editCategoryChoices.map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor={`edit-tag-description-${tag.id}`}
                      className="text-xs font-medium"
                    >
                      Description for the AI
                    </label>
                    <textarea
                      id={`edit-tag-description-${tag.id}`}
                      rows={3}
                      value={draft.description}
                      onChange={(event) =>
                        updateDraft({ description: event.target.value })
                      }
                      placeholder="Describe exactly when this tag should be applied."
                      className={fieldTextareaClass}
                    />
                    <p className="text-xs text-muted-foreground">
                      This text is sent to the model so it applies the tag
                      consistently. One or two concrete sentences work best:
                      say what qualifies, and what does not.
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
                    <div className="space-y-1">
                      <label
                        htmlFor={`edit-tag-aliases-${tag.id}`}
                        className="text-xs font-medium"
                      >
                        Aliases{" "}
                        <span className="font-normal text-muted-foreground">
                          (comma separated)
                        </span>
                      </label>
                      <input
                        id={`edit-tag-aliases-${tag.id}`}
                        value={draft.aliases}
                        onChange={(event) =>
                          updateDraft({ aliases: event.target.value })
                        }
                        placeholder="alternate names the model might return"
                        className={fieldInputClass}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor={`edit-tag-sort-${tag.id}`}
                        className="text-xs font-medium"
                      >
                        Sort order
                      </label>
                      <input
                        id={`edit-tag-sort-${tag.id}`}
                        type="number"
                        value={draft.sortOrder}
                        onChange={(event) =>
                          updateDraft({ sortOrder: event.target.value })
                        }
                        className={cn(fieldInputClass, "w-20")}
                      />
                    </div>
                    <div className="flex items-end pb-1.5">
                      <label
                        htmlFor={`edit-tag-ai-${tag.id}`}
                        className="flex cursor-pointer items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={`edit-tag-ai-${tag.id}`}
                          aria-label="AI enabled"
                          checked={draft.aiEnabled}
                          onCheckedChange={(checked) =>
                            updateDraft({ aiEnabled: checked })
                          }
                        />
                        AI enabled
                      </label>
                    </div>
                  </div>

                  {rowError && (
                    <Alert variant="destructive">
                      <AlertTriangleIcon aria-hidden />
                      <AlertDescription>{rowError}</AlertDescription>
                    </Alert>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={saveState === "saving"}
                    >
                      {saveState === "saving" ? (
                        <Loader2Icon
                          className="animate-spin"
                          data-icon="inline-start"
                        />
                      ) : (
                        <SaveIcon data-icon="inline-start" />
                      )}
                      Save changes
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={cancelEdit}
                    >
                      Done
                    </Button>
                    <span
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-1 text-xs text-muted-foreground"
                    >
                      {saveState === "saving" && (
                        <>
                          <Loader2Icon
                            className="size-3 animate-spin"
                            aria-hidden
                          />
                          Saving…
                        </>
                      )}
                      {saveState === "saved" && (
                        <>
                          <CheckIcon
                            className="size-3 text-emerald-600 dark:text-emerald-400"
                            aria-hidden
                          />
                          Saved
                        </>
                      )}
                      {saveState !== "saving" &&
                        saveState !== "saved" &&
                        draftDirty &&
                        "Unsaved changes"}
                    </span>
                  </div>
                </form>
              </li>
            ) : (
              <li key={tag.id} className="rounded-lg border bg-card/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold">{tag.name}</span>
                      <Badge variant="outline" className="h-5">
                        {tag.category ?? "Uncategorized"}
                      </Badge>
                      <AiToggle
                        enabled={tag.aiEnabled}
                        disabled={aiBusyId === tag.id}
                        onToggle={() => void handleToggleAi(tag)}
                      />
                      <span className="text-xs text-muted-foreground">
                        {tag.usageCount ?? 0} use
                        {(tag.usageCount ?? 0) === 1 ? "" : "s"}
                      </span>
                      {aiBusyId === tag.id && (
                        <Loader2Icon
                          className="size-3 animate-spin text-muted-foreground"
                          aria-hidden
                        />
                      )}
                    </div>
                    <p
                      className={cn(
                        "mt-1 text-sm",
                        tag.description
                          ? "text-muted-foreground"
                          : "text-amber-600 italic dark:text-amber-400"
                      )}
                    >
                      {tag.description ??
                        "No description — the AI has no guidance for this tag."}
                    </p>
                    {tag.aliases && (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        Aliases: {tag.aliases}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => startEdit(tag)}
                    >
                      <PencilIcon data-icon="inline-start" />
                      Edit
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => void handleDelete(tag)}
                      disabled={deletingId === tag.id}
                      aria-label={`Delete tag ${tag.name}`}
                    >
                      {deletingId === tag.id ? (
                        <Loader2Icon className="animate-spin" />
                      ) : (
                        <Trash2Icon />
                      )}
                    </Button>
                  </div>
                </div>
              </li>
            )
          )}
        </ul>
      )}
    </div>
  );
}

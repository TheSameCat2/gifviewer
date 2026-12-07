"use client";

import type { TagDefinition } from "@/lib/ai/types";
import { BotIcon, SearchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** Shared form-control styling for the tag editor. */
export const fieldInputClass =
  "h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50";

export const fieldTextareaClass =
  "w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50";

export const fieldSelectClass =
  "h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50";

export interface CategoryOption {
  value: string;
  label: string;
}

/** Build the category filter options from the vocabulary (adds Uncategorized when needed). */
export function buildCategoryOptions(
  vocabulary: TagDefinition[],
  categories: string[]
): CategoryOption[] {
  const options: CategoryOption[] = categories.map((category) => ({
    value: category,
    label: category,
  }));
  if (vocabulary.some((tag) => !tag.category || tag.category.trim() === "")) {
    options.push({ value: "__none__", label: "Uncategorized" });
  }
  return options;
}

export function matchesCategoryFilter(tag: TagDefinition, categoryFilter: string): boolean {
  if (categoryFilter === "all") return true;
  if (categoryFilter === "__none__") {
    return !tag.category || tag.category.trim() === "";
  }
  return (tag.category ?? "").toLowerCase() === categoryFilter.toLowerCase();
}

/** Case-insensitive search across name, description and aliases. */
export function filterTags(
  tags: TagDefinition[],
  query: string,
  categoryFilter: string
): TagDefinition[] {
  const needle = query.trim().toLowerCase();
  return tags.filter((tag) => {
    if (!matchesCategoryFilter(tag, categoryFilter)) return false;
    if (!needle) return true;
    return (
      tag.name.toLowerCase().includes(needle) ||
      (tag.description ?? "").toLowerCase().includes(needle) ||
      (tag.aliases ?? "").toLowerCase().includes(needle)
    );
  });
}

export interface TagGroup {
  category: string;
  tags: TagDefinition[];
}

/** Group tags by category, honouring the vocabulary's preferred category order. */
export function groupTagsByCategory(
  tags: TagDefinition[],
  categoryOrder: string[]
): TagGroup[] {
  const groups = new Map<string, TagDefinition[]>();
  for (const tag of tags) {
    const category = tag.category?.trim() ? tag.category.trim() : "Uncategorized";
    const existing = groups.get(category);
    if (existing) existing.push(tag);
    else groups.set(category, [tag]);
  }

  const rank = (category: string) => {
    const index = categoryOrder.indexOf(category);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };

  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([category, groupTags]) => ({
      category,
      tags: [...groupTags].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      ),
    }));
}

interface TagFiltersProps {
  query: string;
  onQueryChange: (value: string) => void;
  categoryFilter: string;
  onCategoryChange: (value: string) => void;
  categoryOptions: CategoryOption[];
  searchPlaceholder?: string;
  className?: string;
}

/** Search field + category select shared by both editor modes. */
export function TagFilters({
  query,
  onQueryChange,
  categoryFilter,
  onCategoryChange,
  categoryOptions,
  searchPlaceholder = "Search tags…",
  className,
}: TagFiltersProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      <div className="relative min-w-48 flex-1">
        <SearchIcon
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={searchPlaceholder}
          aria-label="Search tags"
          className={cn(fieldInputClass, "pl-7")}
        />
      </div>
      <select
        value={categoryFilter}
        onChange={(event) => onCategoryChange(event.target.value)}
        aria-label="Filter tags by category"
        className={fieldSelectClass}
      >
        <option value="all">All categories</option>
        {categoryOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Subtle "AI" badge for tags a model applied to a media item. */
export function AppliedByAiBadge({ source }: { source?: string | null }) {
  if (source !== "ai") return null;
  return (
    <Badge
      variant="secondary"
      className="h-4 gap-0.5 px-1 text-[9px] font-semibold tracking-wide uppercase"
      title="Applied by the AI"
    >
      AI
    </Badge>
  );
}

interface AiToggleProps {
  enabled: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

/** Small per-tag AI-vocabulary switch used in the vocabulary list. */
export function AiToggle({ enabled, disabled, onToggle }: AiToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={
        enabled
          ? "Exclude this tag from the AI vocabulary"
          : "Include this tag in the AI vocabulary"
      }
      title={
        enabled
          ? "Sent to the AI as part of its vocabulary"
          : "Not sent to the AI"
      }
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full border px-1.5 text-[10px] font-semibold tracking-wide uppercase transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50",
        enabled
          ? "border-primary/40 bg-primary/10 text-primary"
          : "border-border bg-muted text-muted-foreground hover:text-foreground"
      )}
    >
      <BotIcon className="size-2.5" aria-hidden />
      {enabled ? "AI" : "AI off"}
    </button>
  );
}

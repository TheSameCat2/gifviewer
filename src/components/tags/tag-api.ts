/**
 * Client-side helpers for the tag vocabulary and per-media tag endpoints.
 *
 * Kept in one place so the tag manager / dialog components only deal with
 * typed values instead of raw fetch boilerplate and error parsing.
 */
import type { TagDefinition } from "@/lib/ai/types";
import type { TagRow } from "@/lib/db/media";

export interface TagVocabularyResponse {
  tags: TagDefinition[];
  /** Categories currently present in the DB (for filter selects). */
  categories: string[];
  /** Categories the API accepts when creating/updating a tag. */
  allowedCategories: string[];
}

export interface TagWriteInput {
  name: string;
  description?: string | null;
  category?: string | null;
  aliases?: string | null;
  aiEnabled?: boolean;
  sortOrder?: number;
}

export interface SeedResult {
  ok: boolean;
  inserted?: number;
  counts?: { total: number; aiEnabled: number };
}

/** Error carrying the HTTP status so callers can special-case duplicates (409). */
export class TagApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TagApiError";
    this.status = status;
  }
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

async function readErrorBody(response: Response): Promise<string> {
  const data = (await response.json().catch(() => null)) as { error?: string } | null;
  return data?.error ?? `Request failed (HTTP ${response.status})`;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new TagApiError(await readErrorBody(response), response.status);
  }
  return (await response.json()) as T;
}

export async function fetchTagVocabulary(): Promise<TagVocabularyResponse> {
  const data = await request<Partial<TagVocabularyResponse>>("/api/tags");
  return {
    tags: data.tags ?? [],
    categories: data.categories ?? [],
    allowedCategories: data.allowedCategories ?? [],
  };
}

export async function createTag(input: TagWriteInput): Promise<TagDefinition> {
  const data = await request<{ tag: TagDefinition }>("/api/tags", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(input),
  });
  return data.tag;
}

export async function updateTag(
  id: number,
  patch: Partial<TagWriteInput>
): Promise<TagDefinition> {
  const data = await request<{ tag: TagDefinition }>(`/api/tags/${id}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(patch),
  });
  return data.tag;
}

export async function deleteTag(id: number): Promise<void> {
  await request<{ ok: boolean }>(`/api/tags/${id}`, { method: "DELETE" });
}

export async function seedStarterVocabulary(): Promise<SeedResult> {
  return request<SeedResult>("/api/tags/seed", { method: "POST" });
}

/** Attach a tag (by name, creating it implicitly if needed) to a media item. */
export async function addTagToMedia(mediaId: number, tagName: string): Promise<TagRow[]> {
  const data = await request<{ tags?: TagRow[] }>(`/api/media/${mediaId}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify({ action: "addTag", tag: tagName }),
  });
  return data.tags ?? [];
}

export async function removeTagFromMedia(mediaId: number, tagId: number): Promise<TagRow[]> {
  const data = await request<{ tags?: TagRow[] }>(`/api/media/${mediaId}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify({ action: "removeTag", tagId }),
  });
  return data.tags ?? [];
}

export { errorMessage };

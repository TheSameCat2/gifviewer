/**
 * Shared types for the AI auto-tagging feature.
 *
 * These types are the contract between the server (API routes + worker) and the
 * client dashboard / tag editor. Keep them JSON-serializable.
 */

export type AiJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "stopping"
  | "cancelled"
  | "completed"
  | "failed";

export type AiScopeType = "all" | "untagged" | "folder" | "failed";

export interface AiScope {
  type: AiScopeType;
  /** Folder id for `type: "folder"` (descendants are included). */
  folderId?: number | null;
  /** Optional cap on the number of media items to enqueue. 0 = no cap. */
  limit?: number;
  /** When set (e.g. retry-failed) these exact media ids are enqueued. */
  mediaIds?: number[];
}

export interface AiSettings {
  /** OpenAI-compatible base URL, e.g. http://localhost:1234 */
  baseUrl: string;
  /** Optional bearer token (LM Studio usually accepts any value). */
  apiKey: string;
  /** Model id as reported by /v1/models. Empty until the user picks one. */
  model: string;
  /** Number of media items fetched from the queue at a time. */
  batchSize: number;
  /** How many model requests may be in flight at once. 1 for a single local model. */
  concurrency: number;
  /** Animated GIF frames sampled into the montage. */
  montageFrames: number;
  /** Montage grid columns. */
  montageColumns: number;
  /** Longest edge (px) of a single image/montage tile sent to the model. */
  imageMaxDim: number;
  /** Maximum number of tags applied per media item. */
  maxTags: number;
  /** Drop model suggestions below this confidence (0 = keep all valid tags). */
  minConfidence: number;
  /** Sampling temperature. */
  temperature: number;
  /** Reasoning effort for thinking models. "none" disables thinking (fastest). */
  reasoningEffort: "default" | "none" | "low" | "medium" | "high";
  /** Max completion tokens. */
  maxTokens: number;
  /** Per-request timeout in seconds (montage generation excluded). */
  timeoutSecs: number;
  /** Ask the model to answer with JSON (LM Studio `response_format`). */
  jsonMode: boolean;
  /** Include the media item's current tags as context for the model. */
  includeExistingTags: boolean;
  /** Extra instructions appended to the system prompt. */
  promptNotes: string;
  /** Pause between batches (ms). */
  batchDelayMs: number;
  /** Abort a job after this many consecutive failures (0 = never). */
  maxConsecutiveFailures: number;
  /** Default scope shown in the dashboard. */
  defaultScope: AiScopeType;
  /** Default folder id for folder-scoped jobs. */
  defaultFolderId: number | null;
  /** Default per-job item cap (0 = all). */
  defaultLimit: number;
}

export type TagCategory =
  | "Ethnicity"
  | "Appearance"
  | "Hair"
  | "Body"
  | "Breasts"
  | "Act"
  | "Position"
  | "Setting"
  | "Other";

export const TAG_CATEGORIES: TagCategory[] = [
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

export interface TagDefinition {
  id: number;
  name: string;
  description: string | null;
  category: string | null;
  aliases: string | null;
  aiEnabled: boolean;
  sortOrder: number;
  usageCount?: number;
  createdAt?: string;
}

export interface AiJobSummary {
  id: number;
  status: AiJobStatus;
  scope: AiScope;
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  skipped: number;
  tagsApplied: number;
  model: string;
  baseUrl: string;
  currentMediaId: number | null;
  currentFilename: string | null;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  heartbeatAt: string | null;
}

export interface AiJobItemSummary {
  id: number;
  jobId: number;
  mediaId: number;
  filename: string | null;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  attempts: number;
  error: string | null;
  tags: string[];
  durationMs: number | null;
}

export interface AiJobDetail extends AiJobSummary {
  items: AiJobItemSummary[];
}

export interface AiModelInfo {
  id: string;
  type?: string;
  vision?: boolean;
}

export interface AiConnectionInfo {
  ok: boolean;
  baseUrl?: string;
  models?: AiModelInfo[];
  error?: string;
  checkedAt?: string;
  latencyMs?: number;
  visionOk?: boolean;
  sample?: string;
}

export interface AiLibraryStats {
  total: number;
  aiTagged: number;
  untagged: number;
  manuallyTagged: number;
  /** media_tags rows written by the model (source = 'ai'). */
  aiAppliedTags: number;
  /** media_tags rows a person applied (source is 'manual' or unset). */
  manualAppliedTags: number;
}

export interface AiTagStat {
  id: number;
  name: string;
  count: number;
}

export interface AiFolderOption {
  id: number;
  name: string;
  path: string;
}

export interface AiStatusResponse {
  settings: AiSettings;
  connection: AiConnectionInfo;
  vocabulary: {
    total: number;
    aiEnabled: number;
  };
  library: AiLibraryStats;
  activeJob: AiJobSummary | null;
  recentJobs: AiJobSummary[];
  tagStats: AiTagStat[];
  folders: AiFolderOption[];
  /** Last recorded job failure reason, if any. */
  lastError: string | null;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  baseUrl: "http://localhost:1234",
  apiKey: "",
  model: "",
  batchSize: 5,
  concurrency: 1,
  montageFrames: 6,
  montageColumns: 3,
  imageMaxDim: 1024,
  maxTags: 8,
  minConfidence: 0,
  temperature: 0.1,
  reasoningEffort: "none",
  maxTokens: 2048,
  timeoutSecs: 300,
  jsonMode: true,
  includeExistingTags: true,
  promptNotes: "",
  batchDelayMs: 0,
  maxConsecutiveFailures: 5,
  defaultScope: "untagged",
  defaultFolderId: null,
  defaultLimit: 0,
};

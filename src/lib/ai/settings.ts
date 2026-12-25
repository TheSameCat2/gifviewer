/**
 * Persistent AI settings stored in the `app_settings` table, plus the cached
 * LM Studio connection test result shown on the dashboard.
 */
import { getDb } from "@/lib/db";
import { assertEndpointUrl, normalizeApiRoot } from "./endpoint";
import {
  AiConnectionInfo,
  AiSettings,
  DEFAULT_AI_SETTINGS,
} from "./types";

const SETTINGS_KEY = "ai_settings";
const CONNECTION_KEY = "ai_connection";

/** Clamp a numeric setting into a safe range, falling back when not finite. */
function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function envInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Canonicalize a valid endpoint to its origin. An invalid value is returned
 * trimmed so the dashboard can still display it; saving and requests reject it.
 */
function coerceBaseUrl(value: unknown, fallback: string): string {
  const candidate =
    typeof value === "string" && value.trim() ? value.trim() : fallback;
  try {
    return normalizeApiRoot(candidate);
  } catch {
    return candidate.replace(/\/+$/, "");
  }
}

/** Pure defaults, with env overrides applied (server only). */
export function getDefaultAiSettings(): AiSettings {
  return {
    ...DEFAULT_AI_SETTINGS,
    baseUrl: coerceBaseUrl(
      process.env.LMSTUDIO_BASE_URL ?? DEFAULT_AI_SETTINGS.baseUrl,
      DEFAULT_AI_SETTINGS.baseUrl
    ),
    apiKey: process.env.LMSTUDIO_API_KEY ?? "",
    model: process.env.LMSTUDIO_MODEL ?? "",
    concurrency: envInt(
      "LMSTUDIO_CONCURRENCY",
      DEFAULT_AI_SETTINGS.concurrency,
      1,
      8
    ),
    timeoutSecs: envInt(
      "LMSTUDIO_TIMEOUT_SECS",
      DEFAULT_AI_SETTINGS.timeoutSecs,
      10,
      900
    ),
  };
}

/** Coerce an untrusted object into a complete, safe AiSettings value. */
export function normalizeAiSettings(input: unknown): AiSettings {
  const base = getDefaultAiSettings();
  const raw = (input && typeof input === "object" ? input : {}) as Record<
    string,
    unknown
  >;

  const scope = ["all", "untagged", "folder", "failed"].includes(
    String(raw.defaultScope)
  )
    ? (raw.defaultScope as AiSettings["defaultScope"])
    : base.defaultScope;

  const folderIdRaw = Number(raw.defaultFolderId);
  const defaultFolderId =
    Number.isInteger(folderIdRaw) && folderIdRaw > 0 ? folderIdRaw : null;

  return {
    baseUrl: coerceBaseUrl(raw.baseUrl, base.baseUrl),
    apiKey: typeof raw.apiKey === "string" ? raw.apiKey : base.apiKey,
    model: typeof raw.model === "string" ? raw.model.trim() : base.model,
    batchSize: Math.round(clampNumber(raw.batchSize, base.batchSize, 1, 50)),
    concurrency: Math.round(
      clampNumber(raw.concurrency, base.concurrency, 1, 8)
    ),
    montageFrames: Math.round(
      clampNumber(raw.montageFrames, base.montageFrames, 1, 24)
    ),
    montageColumns: Math.round(
      clampNumber(raw.montageColumns, base.montageColumns, 1, 8)
    ),
    imageMaxDim: Math.round(
      clampNumber(raw.imageMaxDim, base.imageMaxDim, 256, 2048)
    ),
    maxTags: Math.round(clampNumber(raw.maxTags, base.maxTags, 1, 30)),
    minConfidence: clampNumber(raw.minConfidence, base.minConfidence, 0, 1),
    temperature: clampNumber(raw.temperature, base.temperature, 0, 2),
    reasoningEffort: ["default", "none", "low", "medium", "high"].includes(
      String(raw.reasoningEffort)
    )
      ? (raw.reasoningEffort as AiSettings["reasoningEffort"])
      : base.reasoningEffort,
    maxTokens: Math.round(
      clampNumber(raw.maxTokens, base.maxTokens, 64, Number.MAX_SAFE_INTEGER)
    ),
    timeoutSecs: Math.round(
      clampNumber(raw.timeoutSecs, base.timeoutSecs, 10, 900)
    ),
    jsonMode: typeof raw.jsonMode === "boolean" ? raw.jsonMode : base.jsonMode,
    includeExistingTags:
      typeof raw.includeExistingTags === "boolean"
        ? raw.includeExistingTags
        : base.includeExistingTags,
    promptNotes:
      typeof raw.promptNotes === "string"
        ? raw.promptNotes.slice(0, 4000)
        : base.promptNotes,
    batchDelayMs: Math.round(
      clampNumber(raw.batchDelayMs, base.batchDelayMs, 0, 30000)
    ),
    maxConsecutiveFailures: Math.round(
      clampNumber(
        raw.maxConsecutiveFailures,
        base.maxConsecutiveFailures,
        0,
        100
      )
    ),
    defaultScope: scope,
    defaultFolderId,
    defaultLimit: Math.round(
      clampNumber(raw.defaultLimit, base.defaultLimit, 0, 1000000)
    ),
  };
}

function readJsonSetting<T>(key: string): T | null {
  const db = getDb();
  const row = db
    .prepare("SELECT value FROM app_settings WHERE key = ?")
    .get(key) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

function writeJsonSetting(key: string, value: unknown): void {
  const db = getDb();
  db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
  ).run(key, JSON.stringify(value));
}

/** Load saved AI settings, filling in defaults/env for any missing fields. */
export function getAiSettings(): AiSettings {
  const stored = readJsonSetting<Partial<AiSettings>>(SETTINGS_KEY);
  return normalizeAiSettings({ ...getDefaultAiSettings(), ...(stored ?? {}) });
}

/** Merge and persist a partial settings patch, returning the normalized result. */
export function saveAiSettings(patch: unknown): AiSettings {
  const current = readJsonSetting<Partial<AiSettings>>(SETTINGS_KEY) ?? {};
  const patchObject =
    patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};
  const merged = normalizeAiSettings({
    ...getDefaultAiSettings(),
    ...current,
    ...patchObject,
  });
  // Reject before writing so a bad URL cannot replace a working endpoint.
  assertEndpointUrl(merged.baseUrl);
  writeJsonSetting(SETTINGS_KEY, merged);
  return merged;
}

/** Load the cached connection test result. */
export function getCachedConnection(): AiConnectionInfo {
  return (
    readJsonSetting<AiConnectionInfo>(CONNECTION_KEY) ?? {
      ok: false,
      error: "Not tested yet",
    }
  );
}

export function setCachedConnection(info: AiConnectionInfo): void {
  writeJsonSetting(CONNECTION_KEY, info);
}

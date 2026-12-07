/**
 * Persistent AI settings stored in the `app_settings` table, plus the cached
 * LM Studio connection test result shown on the dashboard.
 */
import { getDb } from "@/lib/db";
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

function normalizeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed;
}

/** Pure defaults, with env overrides applied (server only). */
export function getDefaultAiSettings(): AiSettings {
  return {
    ...DEFAULT_AI_SETTINGS,
    baseUrl: normalizeBaseUrl(
      process.env.LMSTUDIO_BASE_URL ?? DEFAULT_AI_SETTINGS.baseUrl
    ),
    apiKey: process.env.LMSTUDIO_API_KEY ?? "",
    model: process.env.LMSTUDIO_MODEL ?? "",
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
    baseUrl: normalizeBaseUrl(
      typeof raw.baseUrl === "string" && raw.baseUrl.trim()
        ? raw.baseUrl
        : base.baseUrl
    ),
    apiKey: typeof raw.apiKey === "string" ? raw.apiKey : base.apiKey,
    model: typeof raw.model === "string" ? raw.model.trim() : base.model,
    batchSize: Math.round(clampNumber(raw.batchSize, base.batchSize, 1, 50)),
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
    maxTokens: Math.round(clampNumber(raw.maxTokens, base.maxTokens, 64, 8192)),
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
  const merged = normalizeAiSettings({ ...getDefaultAiSettings(), ...current, ...(patch as object) });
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

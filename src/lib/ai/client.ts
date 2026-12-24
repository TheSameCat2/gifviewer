/**
 * Minimal OpenAI-compatible client for LM Studio.
 *
 * LM Studio exposes `/v1/models` and `/v1/chat/completions`, and its native
 * REST API at `/api/v0/models` with model type information (llm / vlm).
 * The base URL may be entered as `http://host:1234`, `http://host:1234/v1`,
 * or a prefixed root such as `https://api.fireworks.ai/inference/v1`; the
 * prefix is preserved and the `/v1` suffix is normalized here.
 */
import sharp from "sharp";
import { assertResolvedHost, EndpointError, normalizeApiRoot } from "./endpoint";
import type { AiConnectionInfo, AiModelInfo, AiSettings } from "./types";

export { normalizeApiRoot };

export class LmStudioError extends Error {
  status?: number;
  body?: string;

  constructor(message: string, status?: number, body?: string) {
    super(message);
    this.name = "LmStudioError";
    this.status = status;
    this.body = body;
  }
}

/** Paths (including any base path prefix) this client may call or follow. */
function apiPaths(baseUrl: string): Set<string> {
  const rootPath = new URL(normalizeApiRoot(baseUrl)).pathname.replace(
    /\/$/,
    ""
  );
  return new Set([
    `${rootPath}/v1/models`,
    `${rootPath}/v1/chat/completions`,
    `${rootPath}/api/v0/models`,
  ]);
}

/** Error text for logs and the dashboard, including the fetch cause (ECONNREFUSED, DNS, …). */
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause;
    const causeName = cause instanceof Error ? cause.name : "";
    if (error.name === "TimeoutError" || causeName === "TimeoutError") {
      return "Request timed out";
    }
    if (error.name === "AbortError" || causeName === "AbortError") {
      return "Cancelled";
    }
    if (
      cause instanceof Error &&
      cause.message &&
      !error.message.includes(cause.message)
    ) {
      return `${error.message}: ${cause.message}`;
    }
    return error.message;
  }
  return String(error);
}

/**
 * Fetch the configured endpoint. Redirects stay on the same origin and may
 * only land on the three LM Studio paths this client calls.
 */
async function fetchLmStudio(
  url: string,
  init: RequestInit = {},
  allowedPaths: Set<string>
): Promise<Response> {
  const target = new URL(url);
  await assertResolvedHost(target.hostname);
  const response = await fetch(url, { ...init, redirect: "manual" });
  if (response.status < 300 || response.status >= 400) return response;

  const location = response.headers.get("location");
  await response.body?.cancel().catch(() => undefined);
  if (!location) {
    throw new LmStudioError(
      `LM Studio redirected without a Location header (HTTP ${response.status})`,
      response.status
    );
  }
  const next = new URL(location, url);
  const method = (init.method ?? "GET").toUpperCase();
  if (
    next.origin !== target.origin ||
    !allowedPaths.has(next.pathname) ||
    next.username ||
    next.password
  ) {
    throw new LmStudioError(
      "Refusing to follow a redirect off the configured LM Studio endpoint",
      response.status
    );
  }
  if (method !== "GET" && method !== "HEAD" && response.status !== 307 && response.status !== 308) {
    throw new LmStudioError(
      "Refusing to follow a redirect that would drop the request body",
      response.status
    );
  }
  await assertResolvedHost(next.hostname);
  return fetch(next, { ...init, redirect: "error" });
}

export function modelsUrl(baseUrl: string): string {
  return `${normalizeApiRoot(baseUrl)}/v1/models`;
}

export function completionsUrl(baseUrl: string): string {
  return `${normalizeApiRoot(baseUrl)}/v1/chat/completions`;
}

export function nativeModelsUrl(baseUrl: string): string {
  return `${normalizeApiRoot(baseUrl)}/api/v0/models`;
}

function authHeaders(apiKey: string): Record<string, string> {
  return apiKey.trim() ? { Authorization: `Bearer ${apiKey.trim()}` } : {};
}

async function safeJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new LmStudioError(
      `LM Studio returned non-JSON (HTTP ${res.status})`,
      res.status,
      text.slice(0, 500)
    );
  }
}

function extractErrorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const err = obj.error;
    if (typeof err === "string") return err;
    if (err && typeof err === "object" && "message" in err) {
      return String((err as { message: unknown }).message);
    }
    if (typeof obj.message === "string") return obj.message;
  }
  return fallback;
}

/** List models, preferring LM Studio's native endpoint for vision metadata. */
export async function listModels(
  settings: Pick<AiSettings, "baseUrl" | "apiKey">,
  timeoutMs = 10_000
): Promise<AiModelInfo[]> {
  const headers = { ...authHeaders(settings.apiKey) };
  const allowedPaths = apiPaths(settings.baseUrl);

  // Native endpoint: includes `type: "vlm"` for vision models.
  try {
    const res = await fetchLmStudio(
      nativeModelsUrl(settings.baseUrl),
      {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      },
      allowedPaths
    );
    if (res.ok) {
      const data = (await res.json()) as {
        data?: Array<{ id?: string; type?: string; state?: string }>;
      };
      if (Array.isArray(data.data)) {
        return data.data
          .filter((m) => typeof m.id === "string")
          .map((m) => ({
            id: m.id as string,
            type: m.type,
            vision: m.type === "vlm",
          }));
      }
    }
  } catch (error) {
    // A rejected endpoint is not a missing native API; don't try the other path.
    if (error instanceof EndpointError) throw error;
    // Fall through to the OpenAI-compatible endpoint.
  }

  const res = await fetchLmStudio(
    modelsUrl(settings.baseUrl),
    {
      headers,
      signal: AbortSignal.timeout(timeoutMs),
    },
    allowedPaths
  );
  const data = await safeJson(res);
  if (!res.ok) {
    throw new LmStudioError(
      extractErrorMessage(data, `Model listing failed (HTTP ${res.status})`),
      res.status
    );
  }
  const list = (data as { data?: Array<{ id?: string }> }).data;
  if (!Array.isArray(list)) {
    throw new LmStudioError("Unexpected /v1/models response");
  }
  return list
    .filter((m) => typeof m.id === "string")
    .map((m) => ({ id: m.id as string }));
}

interface ChatMessage {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      >;
}

export interface ChatCompletionResult {
  content: string;
  reasoning?: string;
  raw: unknown;
  latencyMs: number;
}

const MAX_RATE_LIMIT_RETRIES = 5;
const MAX_RATE_LIMIT_WAIT_MS = 120_000;

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.max(0, Math.ceil(Number(trimmed) * 1000));
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isFinite(timestamp)) {
    return Math.max(0, timestamp - Date.now());
  }
  return null;
}

/** How long to wait before retrying a 429: Retry-After, the body hint, or backoff. */
function rateLimitDelayMs(res: Response, data: unknown, attempt: number): number {
  const headerMs = parseRetryAfterMs(res.headers.get("retry-after"));
  if (headerMs !== null) return Math.min(headerMs, MAX_RATE_LIMIT_WAIT_MS);

  const message = extractErrorMessage(data, "");
  const match = message.match(/retry after\s+(\d+(?:\.\d+)?)\s*(?:s\b|sec|seconds?)/i);
  if (match) {
    return Math.min(Number(match[1]) * 1000, MAX_RATE_LIMIT_WAIT_MS);
  }
  return Math.min(1000 * 2 ** attempt, 30_000);
}

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** POST a chat completion, retrying once without response_format if rejected. */
export async function chatCompletion(
  settings: AiSettings,
  messages: ChatMessage[],
  opts: { signal?: AbortSignal; timeoutMs?: number; jsonMode?: boolean } = {}
): Promise<ChatCompletionResult> {
  const timeoutMs = opts.timeoutMs ?? settings.timeoutSecs * 1000;
  const started = Date.now();
  const url = completionsUrl(settings.baseUrl);
  const allowedPaths = apiPaths(settings.baseUrl);

  const body: Record<string, unknown> = {
    model: settings.model,
    messages,
    temperature: settings.temperature,
    max_tokens: settings.maxTokens,
    stream: false,
  };
  if (opts.jsonMode ?? settings.jsonMode) {
    body.response_format = { type: "json_object" };
  }
  if (settings.reasoningEffort && settings.reasoningEffort !== "default") {
    body.reasoning_effort = settings.reasoningEffort;
  }

  const doFetch = async (withJsonMode: boolean): Promise<Response> => {
    const payload = { ...body };
    if (!withJsonMode) delete payload.response_format;
    const signals: AbortSignal[] = [AbortSignal.timeout(timeoutMs)];
    if (opts.signal) signals.push(opts.signal);
    return fetchLmStudio(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(settings.apiKey),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.any(signals),
      },
      allowedPaths
    );
  };

  let jsonMode = opts.jsonMode ?? settings.jsonMode;
  let rateLimitRetries = 0;
  let res: Response;
  let data: unknown;
  for (;;) {
    res = await doFetch(jsonMode);
    data = await safeJson(res);

    if (!res.ok && jsonMode) {
      const message = extractErrorMessage(data, "");
      if (/response_format|json_object|json mode|unsupported/i.test(message)) {
        jsonMode = false;
        continue;
      }
    }

    if (res.status === 429 && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
      const waitMs = rateLimitDelayMs(res, data, rateLimitRetries);
      rateLimitRetries += 1;
      console.warn(
        `[ai-client] rate limited; retry ${rateLimitRetries}/${MAX_RATE_LIMIT_RETRIES} in ${Math.round(waitMs / 1000)}s`
      );
      await waitForRetry(waitMs, opts.signal);
      continue;
    }
    break;
  }

  if (!res.ok) {
    throw new LmStudioError(
      extractErrorMessage(data, `Chat completion failed (HTTP ${res.status})`),
      res.status,
      typeof data === "object" ? JSON.stringify(data).slice(0, 800) : undefined
    );
  }

  const choice = (
    data as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
          reasoning_content?: string;
          reasoning?: string;
        };
      }>;
    }
  ).choices?.[0];
  if (!choice?.message) {
    throw new LmStudioError("LM Studio response had no choices");
  }

  let content = "";
  if (typeof choice.message.content === "string") {
    content = choice.message.content;
  } else if (Array.isArray(choice.message.content)) {
    content = choice.message.content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("");
  }

  return {
    content,
    reasoning: choice.message.reasoning_content ?? choice.message.reasoning,
    raw: data,
    latencyMs: Date.now() - started,
  };
}

/** 64x64 checkerboard PNG used to verify the selected model accepts images. */
async function buildProbeImage(): Promise<string> {
  const size = 64;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">
    <rect width="${size}" height="${size}" fill="#1d4ed8"/>
    <rect width="32" height="32" fill="#f59e0b"/>
    <rect x="32" y="32" width="32" height="32" fill="#f59e0b"/>
  </svg>`;
  const buffer = await sharp(Buffer.from(svg)).png().toBuffer();
  return `data:image/png;base64,${buffer.toString("base64")}`;
}

/**
 * Test connectivity (model listing) and, when a model is selected, verify that
 * the model accepts an image and returns a short answer.
 */
export async function testConnection(
  settings: AiSettings
): Promise<AiConnectionInfo> {
  const started = Date.now();
  let baseUrl = settings.baseUrl;
  try {
    baseUrl = normalizeApiRoot(settings.baseUrl);
    const models = await listModels(settings);
    const result: AiConnectionInfo = {
      ok: true,
      baseUrl,
      models,
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
    };
    if (!settings.model) {
      return {
        ...result,
        ok: false,
        error: "Server reachable, but no model selected.",
      };
    }
    if (!models.some((m) => m.id === settings.model)) {
      return {
        ...result,
        ok: false,
        error: `Model "${settings.model}" is not loaded on the server.`,
      };
    }

    const image = await buildProbeImage();
    const chat = await chatCompletion(
      { ...settings, maxTokens: 512, jsonMode: false, temperature: 0 },
      [
        {
          role: "system",
          content:
            "You are a connectivity probe. Answer with one short sentence.",
        },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: "Describe the colors in this image in five words or fewer.",
            },
            { type: "image_url", image_url: { url: image } },
          ],
        },
      ],
      { timeoutMs: 90_000 }
    );
    const sample = chat.content.trim().slice(0, 300);
    return {
      ...result,
      ok: sample.length > 0,
      visionOk: sample.length > 0,
      sample,
      latencyMs: Date.now() - started,
      error: sample.length > 0 ? undefined : "Model returned an empty answer.",
    };
  } catch (error) {
    return {
      ok: false,
      baseUrl,
      error: describeError(error),
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - started,
    };
  }
}

export type { ChatMessage };

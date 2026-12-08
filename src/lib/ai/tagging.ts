/**
 * Prompt construction, model-response parsing, and applying AI tags.
 */
import type { MediaRow } from "@/lib/db/media";
import type { TagDefinition } from "./types";
import type { AiSettings } from "./types";
import { buildVocabularyIndex, attachAiTags, markMediaAiTagged } from "@/lib/db/tags";
import { buildMediaImagePayload } from "./montage";
import { chatCompletion, type ChatMessage } from "./client";

export interface ModelTagSuggestion {
  tag: TagDefinition;
  confidence: number;
  rawName: string;
}

export interface TagMediaResult {
  suggestions: ModelTagSuggestion[];
  applied: TagDefinition[];
  notes: string | null;
  warnings: string[];
  rawContent: string;
  latencyMs: number;
  montage: {
    width: number;
    height: number;
    frameCount: number;
    kind: string;
  };
}

/** Format the full allowed vocabulary for the prompt. */
export function formatVocabulary(vocabulary: TagDefinition[]): string {
  const byCategory = new Map<string, TagDefinition[]>();
  for (const tag of vocabulary) {
    const category = tag.category?.trim() || "Other";
    const list = byCategory.get(category) ?? [];
    list.push(tag);
    byCategory.set(category, list);
  }
  const lines: string[] = [];
  for (const [category, tags] of byCategory) {
    lines.push(`## ${category}`);
    for (const tag of tags) {
      const parts = [`- ${tag.name}`];
      if (tag.description) parts.push(`: ${tag.description}`);
      if (tag.aliases) parts.push(` (aliases: ${tag.aliases})`);
      lines.push(parts.join(""));
    }
  }
  return lines.join("\n");
}

export function buildSystemPrompt(
  settings: AiSettings,
  vocabulary?: TagDefinition[]
): string {
  const base = `You are an expert visual tagger for a private adult media library. You are given one image: either a contact sheet of frames sampled from an animated clip or video (frames are numbered in reading order) or a single still image.

Respond with STRICT JSON only — no markdown, no code fences, no commentary outside the JSON:
{"people":{"women":0,"men":0},"position":"on back | on top | bent over | side | standing | none | unclear","acts":"one short list of what is physically happening","tags":[{"name":"<exact allowed tag>","confidence":0.0}],"notes":"one short sentence"}
Fill people, position and acts before choosing tags. Count partly visible people. Tags must agree with these fields.

Rules:
- Use ONLY tags from the ALLOWED TAGS list. Return the canonical tag name exactly as written. Aliases are listed only to help you recognise a tag; never return an alias.
- Return at most ${settings.maxTags} tags. Prefer a few confident tags over many speculative ones.
- Include appearance, body/breasts, the sex act(s), position, setting, and production style only when clearly visible. Hair is NOT additive: return exactly one hair colour for the main woman (ignore men's hair) unless multiple women clearly differ; omit hair colour if the head is not visible, the clip is black-and-white or heavily tinted, or the colour is ambiguous.
- For a contact sheet, consider all frames; a tag applies only if it is clearly shown for the main subject in at least one frame.
- If blowjob, deepthroat, facefucking, cunnilingus, rimming, atm or 69 applies, also include oral.
- Act tags describe what is happening in frame; appearance tags are a separate axis. Prefer the most specific act tag but allow co-occurrence. Roughness tags (rough, spanking, hairpulling, choking, facefucking, apocalypse) need visible force. Cum tags (cumshot, facial, creampie, bukkake, titcum) need visible semen.
- Do not infer a tag from filename or framing alone; only tag what is visually evident.
- confidence is a number from 0 to 1.
- If the media is not adult content or cannot be classified, return {"tags":[],"notes":"reason"}.
- Never mention or describe minors; if a subject appears underage, return no tags and set notes to "possible minor - excluded".`;
  const extra = settings.promptNotes.trim();
  const sections = [base];
  if (extra) {
    sections.push(`Additional instructions from the library owner:\n${extra}`);
  }
  // Keep the static vocabulary in the system message so per-item user context
  // (media type, existing human tags, image) never invalidates KV prefix cache.
  if (vocabulary && vocabulary.length > 0) {
    sections.push(
      `ALLOWED TAGS (canonical name: description (aliases)):\n${formatVocabulary(vocabulary)}`
    );
  }
  return sections.join("\n\n");
}

export function buildUserPrompt(
  media: MediaRow,
  _vocabulary: TagDefinition[],
  existingTags: string[],
  kind?: "image" | "montage" | "video-montage"
): string {
  const resolved =
    kind ??
    (media.media_type === "animated"
      ? "montage"
      : media.media_type === "video"
        ? "video-montage"
        : "image");
  const kindLabel =
    resolved === "montage"
      ? "animated clip (contact sheet of sampled frames)"
      : resolved === "video-montage"
        ? "video (contact sheet of sampled frames)"
        : "still image";

  const context: string[] = [
    `Media type: ${kindLabel}.`,
    existingTags.length > 0
      ? `Tags already applied by a human (do not repeat them, but use them as context): ${existingTags.join(", ")}.`
      : "",
  ].filter(Boolean);

  return `${context.join("\n")}

Classify the attached image using only the allowed tags. Return JSON only.`;
}

interface ParsedResponse {
  suggestions: Array<{ name: string; confidence: number }>;
  notes: string | null;
  /** Scene read before tags. Null when the model omits a field or it is unusable. */
  people: { women: number; men: number } | null;
  position: string | null;
  acts: string | null;
}

function coerceConfidence(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return 0.5;
  if (n > 1 && n <= 100) return n / 100;
  return Math.min(1, Math.max(0, n));
}

function readCount(value: unknown): number | null {
  if (typeof value === "boolean") return null;
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.trunc(n);
}

/** Keep scene fields when they are usable; never fail the tag parse because of them. */
function readScene(obj: Record<string, unknown>): {
  people: { women: number; men: number } | null;
  position: string | null;
  acts: string | null;
} {
  let people: { women: number; men: number } | null = null;
  const rawPeople = obj.people;
  if (rawPeople && typeof rawPeople === "object" && !Array.isArray(rawPeople)) {
    const record = rawPeople as Record<string, unknown>;
    const women = readCount(record.women);
    const men = readCount(record.men);
    if (women !== null && men !== null) people = { women, men };
  }
  const position =
    typeof obj.position === "string" && obj.position.trim()
      ? obj.position.trim()
      : null;
  const acts =
    typeof obj.acts === "string" && obj.acts.trim() ? obj.acts.trim() : null;
  return { people, position, acts };
}

/** Extract and parse the JSON object returned by the model. */
export function parseModelResponse(content: string): ParsedResponse {
  let text = content.trim();
  if (!text) throw new Error("Model returned an empty response");

  // Strip code fences / leading prose by locating the outermost JSON object.
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first >= 0 && last > first) {
    text = text.slice(first, last + 1);
  }
  text = text
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Model response was not valid JSON: ${content.slice(0, 240)}`);
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Model response JSON was not an object");
  }
  const obj = parsed as Record<string, unknown>;
  const rawTags = obj.tags;
  const suggestions: Array<{ name: string; confidence: number }> = [];

  const pushTag = (value: unknown) => {
    if (typeof value === "string") {
      if (value.trim()) suggestions.push({ name: value.trim(), confidence: 0.7 });
      return;
    }
    if (value && typeof value === "object") {
      const tag = value as Record<string, unknown>;
      const name =
        typeof tag.name === "string"
          ? tag.name
          : typeof tag.tag === "string"
            ? tag.tag
            : typeof tag.label === "string"
              ? tag.label
              : "";
      if (!name.trim()) return;
      suggestions.push({
        name: name.trim(),
        confidence: coerceConfidence(tag.confidence ?? tag.score ?? tag.probability),
      });
    }
  };

  if (Array.isArray(rawTags)) rawTags.forEach(pushTag);
  else if (typeof rawTags === "string") {
    rawTags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .forEach((t) => suggestions.push({ name: t, confidence: 0.7 }));
  }

  const notes =
    typeof obj.notes === "string"
      ? obj.notes.slice(0, 500)
      : typeof obj.reason === "string"
        ? obj.reason.slice(0, 500)
        : null;

  return { suggestions, notes, ...readScene(obj) };
}

/** Resolve model suggestions against the vocabulary, de-duplicate, and cap. */
export function resolveSuggestions(
  parsed: ParsedResponse,
  vocabulary: TagDefinition[],
  settings: AiSettings,
  precomputedIndex?: ReturnType<typeof buildVocabularyIndex>
): { matched: ModelTagSuggestion[]; warnings: string[] } {
  const { byKey, byAlias } = precomputedIndex ?? buildVocabularyIndex(vocabulary);
  const seen = new Map<number, ModelTagSuggestion>();
  const warnings: string[] = [];

  for (const suggestion of parsed.suggestions) {
    const key = suggestion.name
      .toLowerCase()
      .replace(/[_-]+/g, " ")
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const tag = byKey.get(key) ?? byAlias.get(key);
    if (!tag) {
      warnings.push(`Unknown tag ignored: ${suggestion.name}`);
      continue;
    }
    if (suggestion.confidence < settings.minConfidence) {
      warnings.push(
        `Low confidence tag ignored: ${tag.name} (${suggestion.confidence.toFixed(2)})`
      );
      continue;
    }
    const existing = seen.get(tag.id);
    if (!existing || suggestion.confidence > existing.confidence) {
      seen.set(tag.id, {
        tag,
        confidence: suggestion.confidence,
        rawName: suggestion.name,
      });
    }
  }

  const matched = Array.from(seen.values())
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, settings.maxTags);
  return { matched, warnings };
}

/**
 * Send one media item to the vision model, parse the response, and (unless
 * `apply` is false) persist the tags plus AI bookkeeping.
 */
export async function tagMediaWithModel(
  media: MediaRow,
  settings: AiSettings,
  vocabulary: TagDefinition[],
  options: {
    existingTags?: string[];
    signal?: AbortSignal;
    apply?: boolean;
    systemPrompt?: string;
    vocabularyIndex?: ReturnType<typeof buildVocabularyIndex>;
  } = {}
): Promise<TagMediaResult> {
  if (vocabulary.length === 0) {
    throw new Error(
      "No AI-enabled tags in the vocabulary. Add tags in the tag editor first."
    );
  }
  if (!settings.model) throw new Error("No model selected");

  const payload = await buildMediaImagePayload(media, settings);
  const systemPrompt =
    options.systemPrompt ?? buildSystemPrompt(settings, vocabulary);
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: buildUserPrompt(
            media,
            vocabulary,
            options.existingTags ?? [],
            payload.kind
          ),
        },
        { type: "image_url", image_url: { url: payload.dataUrl } },
      ],
    },
  ];

  const completion = await chatCompletion(settings, messages, {
    signal: options.signal,
  });
  // Reasoning models (e.g. Qwen 4) may spend the whole token budget on
  // reasoning and leave `content` empty. Fall back to extracting JSON from
  // the reasoning text rather than failing the item outright.
  const finalContent = completion.content.trim()
    ? completion.content
    : (completion.reasoning ?? "").trim();
  if (!finalContent) {
    throw new Error(
      `Model returned no final answer (possibly out of tokens). Increase Max tokens (currently ${settings.maxTokens}).`
    );
  }
  const parsed = parseModelResponse(finalContent);
  const { matched, warnings } = resolveSuggestions(
    parsed,
    vocabulary,
    settings,
    options.vocabularyIndex
  );

  if (options.apply !== false) {
    if (matched.length > 0) {
      const confidenceByTagId = new Map(
        matched.map((m) => [m.tag.id, m.confidence])
      );
      attachAiTags(
        media.id,
        matched.map((m) => m.tag.id),
        confidenceByTagId,
        settings.model,
        parsed.notes
      );
    } else {
      markMediaAiTagged(media.id, settings.model, parsed.notes);
    }
  }

  return {
    suggestions: matched,
    applied: matched.map((m) => m.tag),
    notes: parsed.notes,
    warnings,
    // Full model text, including people/position/acts. Not a rebuilt tag object.
    rawContent: finalContent.slice(0, 4000),
    latencyMs: completion.latencyMs,
    montage: {
      width: payload.width,
      height: payload.height,
      frameCount: payload.frameCount,
      kind: payload.kind,
    },
  };
}

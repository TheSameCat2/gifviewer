/**
 * Append-only human judgments on AI-applied tags, kept for a future tagger.
 *
 * A rejection is written only when a person removes a media_tags row whose
 * source is 'ai' (single or bulk). The automated reset in reset-tags.ts
 * deletes those rows itself and must not call this module. Confirmations are
 * written when a person adds a tag the model had already applied; the live
 * link stays source='ai', so the gallery looks the same.
 *
 * `model` is media.ai_model at judgment time: the last model recorded for
 * that item, which is the model that applied the tag when the item was
 * tagged once and then reviewed. Confidence is the value stored on the link.
 */
import type Database from "better-sqlite3";
import { getDb } from "./index";

export type AiTagVerdict = "reject" | "confirm";

export interface AiTagFeedback {
  id: number;
  mediaId: number;
  tagId: number;
  tagName: string;
  verdict: AiTagVerdict;
  confidence: number | null;
  model: string | null;
  createdAt: string;
}

interface FeedbackRow {
  id: number;
  media_id: number;
  tag_id: number;
  tag_name: string;
  verdict: string;
  confidence: number | null;
  model: string | null;
  created_at: string;
}

const RECORD_SQL = `
  INSERT INTO ai_tag_feedback (
    media_id, tag_id, tag_name, verdict, confidence, model
  )
  SELECT mt.media_id, mt.tag_id, t.name, ?, mt.confidence, m.ai_model
  FROM media_tags mt
  JOIN tags t ON t.id = mt.tag_id
  LEFT JOIN media m ON m.id = mt.media_id
  WHERE mt.media_id = ? AND mt.tag_id = ? AND mt.source = 'ai'
`;

function recordVerdict(
  database: Database.Database,
  mediaId: number,
  tagId: number,
  verdict: AiTagVerdict
): void {
  database.prepare(RECORD_SQL).run(verdict, mediaId, tagId);
}

/** Append a reject when the link is an AI tag. No-op for any other row. */
export function recordAiTagRejection(
  database: Database.Database,
  mediaId: number,
  tagId: number
): void {
  recordVerdict(database, mediaId, tagId, "reject");
}

/**
 * Append a confirm when the link is an AI tag. No-op when the person is
 * applying a tag the model had not already attached.
 */
export function recordAiTagConfirmation(
  database: Database.Database,
  mediaId: number,
  tagId: number
): void {
  recordVerdict(database, mediaId, tagId, "confirm");
}

function toFeedback(row: FeedbackRow): AiTagFeedback {
  return {
    id: row.id,
    mediaId: row.media_id,
    tagId: row.tag_id,
    tagName: row.tag_name,
    verdict: row.verdict === "confirm" ? "confirm" : "reject",
    confidence: row.confidence,
    model: row.model,
    createdAt: row.created_at,
  };
}

/** Every judgment, oldest first, for the training export. */
export function listAiTagFeedback(): AiTagFeedback[] {
  const database = getDb();
  const rows = database
    .prepare(
      `SELECT id, media_id, tag_id, tag_name, verdict, confidence, model, created_at
       FROM ai_tag_feedback
       ORDER BY created_at ASC, id ASC`
    )
    .all() as FeedbackRow[];
  return rows.map(toFeedback);
}

const CSV_COLUMNS = [
  "id",
  "mediaId",
  "tagId",
  "tagName",
  "verdict",
  "confidence",
  "model",
  "createdAt",
] as const;

function csvField(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** RFC-style CSV with a header row. Null confidence and model are empty. */
export function aiTagFeedbackToCsv(rows: AiTagFeedback[]): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const row of rows) {
    lines.push(CSV_COLUMNS.map((column) => csvField(row[column])).join(","));
  }
  return `${lines.join("\n")}\n`;
}

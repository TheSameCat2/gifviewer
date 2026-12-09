/**
 * Human judgments on AI-applied tags: removals are logged, the automated
 * reset is not, and GET /api/ai/feedback exports the log.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gifviewer-ai-feedback-"));
process.env.DB_PATH = path.join(dir, "test.db");

const { getDb } = await import("../src/lib/db/index.ts");
const { addMediaTag, readRemoveTagIds, removeMediaTag, removeMediaTags } = await import(
  "../src/lib/db/media.ts"
);
const { deleteTagDefinition } = await import("../src/lib/db/tags.ts");
const { listAiTagFeedback } = await import("../src/lib/db/feedback.ts");
const { resetAiAppliedTags } = await import("../src/lib/ai/reset-tags.ts");
const { GET } = await import("../src/app/api/ai/feedback/route.ts");

const TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

function db() {
  return getDb();
}

function insertFolder(name) {
  const result = db()
    .prepare("INSERT INTO folders (path, name) VALUES (?, ?)")
    .run(name, name);
  return Number(result.lastInsertRowid);
}

function insertMedia({ relativePath, folderId = null, model = "review-model" }) {
  const result = db()
    .prepare(
      `INSERT INTO media (relative_path, filename, folder_id, ai_tagged_at, ai_model, ai_notes)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      relativePath,
      path.basename(relativePath),
      folderId,
      model ? "2026-01-01 00:00:00" : null,
      model,
      model ? "seen" : null
    );
  return Number(result.lastInsertRowid);
}

function insertTag(name) {
  const result = db().prepare("INSERT INTO tags (name) VALUES (?)").run(name);
  return Number(result.lastInsertRowid);
}

function linkTag(mediaId, tagId, source, confidence = null, updatedAt = "2026-02-02 00:00:00") {
  db()
    .prepare(
      `INSERT INTO media_tags (media_id, tag_id, source, confidence, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(mediaId, tagId, source, confidence, updatedAt);
}

function linkRow(mediaId, tagId) {
  return db()
    .prepare(
      `SELECT source, confidence, updated_at
       FROM media_tags
       WHERE media_id = ? AND tag_id = ?`
    )
    .get(mediaId, tagId);
}

function feedbackRows() {
  return db()
    .prepare(
      `SELECT media_id, tag_id, tag_name, verdict, confidence, model, created_at
       FROM ai_tag_feedback
       ORDER BY id`
    )
    .all();
}

function judgment(row) {
  return {
    media_id: row.media_id,
    tag_id: row.tag_id,
    tag_name: row.tag_name,
    verdict: row.verdict,
    confidence: row.confidence,
    model: row.model,
  };
}

describe("ai tag feedback", { concurrency: 1 }, () => {
  before(() => {
    getDb();
  });

  beforeEach(() => {
    db().exec(`
      DELETE FROM ai_tag_feedback;
      DELETE FROM ai_job_items;
      DELETE FROM ai_jobs;
      DELETE FROM media_tags;
      DELETE FROM media;
      DELETE FROM tags;
      DELETE FROM folders;
    `);
  });

  after(() => {
    try {
      getDb().close();
    } catch {
      // The process is exiting anyway.
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("removing an AI tag records the rejection and drops the link", () => {
    const mediaId = insertMedia({ relativePath: "clip.gif", model: "qwen-vl" });
    const tagId = insertTag("smile");
    linkTag(mediaId, tagId, "ai", 0.91);

    const tags = removeMediaTag(mediaId, tagId);

    assert.deepEqual(tags, []);
    const rows = feedbackRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].media_id, mediaId);
    assert.equal(rows[0].tag_id, tagId);
    assert.equal(rows[0].tag_name, "smile");
    assert.equal(rows[0].verdict, "reject");
    assert.equal(rows[0].confidence, 0.91);
    assert.equal(rows[0].model, "qwen-vl");
    assert.match(rows[0].created_at, TIMESTAMP);
    assert.equal(linkRow(mediaId, tagId), undefined);
  });

  test("keeps a confidence of zero and a missing model", () => {
    const mediaId = insertMedia({ relativePath: "zero.gif", model: null });
    const tagId = insertTag("uncertain");
    linkTag(mediaId, tagId, "ai", 0);

    removeMediaTag(mediaId, tagId);

    assert.deepEqual(
      feedbackRows().map(judgment),
      [
        {
          media_id: mediaId,
          tag_id: tagId,
          tag_name: "uncertain",
          verdict: "reject",
          confidence: 0,
          model: null,
        },
      ]
    );
  });

  test("removing a manual or legacy tag records nothing", () => {
    const mediaId = insertMedia({ relativePath: "hand.gif" });
    const manualId = insertTag("hand-tag");
    const legacyId = insertTag("legacy-tag");
    linkTag(mediaId, manualId, "manual", null);
    linkTag(mediaId, legacyId, null, 0.5);

    removeMediaTag(mediaId, manualId);
    removeMediaTag(mediaId, legacyId);
    removeMediaTag(mediaId, manualId);

    assert.deepEqual(feedbackRows(), []);
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM media_tags").get().c, 0);
  });

  test("bulk removal logs each AI tag once and still deletes manual tags", () => {
    const mediaId = insertMedia({ relativePath: "bulk.gif", model: "bulk-model" });
    const aiA = insertTag("alpha");
    const aiB = insertTag("beta");
    const hand = insertTag("hand");
    linkTag(mediaId, aiA, "ai", 0.8);
    linkTag(mediaId, aiB, "ai", 0.2);
    linkTag(mediaId, hand, "manual");

    removeMediaTags(mediaId, [aiA, hand, aiB, aiA]);

    assert.deepEqual(
      feedbackRows().map(judgment),
      [
        {
          media_id: mediaId,
          tag_id: aiA,
          tag_name: "alpha",
          verdict: "reject",
          confidence: 0.8,
          model: "bulk-model",
        },
        {
          media_id: mediaId,
          tag_id: aiB,
          tag_name: "beta",
          verdict: "reject",
          confidence: 0.2,
          model: "bulk-model",
        },
      ]
    );
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM media_tags").get().c, 0);
  });

  test("removeTag ids from the UI and from a bulk body are logged", () => {
    const mediaId = insertMedia({ relativePath: "api.gif", model: "api-model" });
    const one = insertTag("one");
    const two = insertTag("two");
    const three = insertTag("three");
    const hand = insertTag("kept");
    linkTag(mediaId, one, "ai", 0.7);
    linkTag(mediaId, two, "ai", 0.6);
    linkTag(mediaId, three, "ai", 0.5);
    linkTag(mediaId, hand, "manual");

    const singleIds = readRemoveTagIds({ tagId: one });
    assert.deepEqual(singleIds, [one]);
    const afterSingle = removeMediaTags(mediaId, singleIds);
    assert.deepEqual(
      afterSingle.map((tag) => tag.name).sort(),
      ["kept", "three", "two"]
    );

    const bulkIds = readRemoveTagIds({ tagIds: [two, hand, three] });
    assert.deepEqual(bulkIds, [two, hand, three]);
    assert.deepEqual(removeMediaTags(mediaId, bulkIds), []);
    assert.equal(readRemoveTagIds({ tagId: "1", tagIds: [] }), null);
    assert.equal(readRemoveTagIds({}), null);
    assert.equal(readRemoveTagIds({ tagIds: [two, 0] }), null);

    assert.deepEqual(
      feedbackRows().map((row) => [row.tag_name, row.verdict, row.confidence]),
      [
        ["one", "reject", 0.7],
        ["two", "reject", 0.6],
        ["three", "reject", 0.5],
      ]
    );
    assert.equal(linkRow(mediaId, hand), undefined);
  });

  test("re-adding an AI tag confirms it and leaves the AI row unchanged", () => {
    const mediaId = insertMedia({ relativePath: "confirm.gif", model: "confirm-model" });
    const tagId = insertTag("Smile");
    linkTag(mediaId, tagId, "ai", 0.77, "2024-04-04 04:04:04");
    const before = linkRow(mediaId, tagId);

    const tags = addMediaTag(mediaId, "smile");

    assert.equal(tags.length, 1);
    assert.equal(tags[0].source, "ai");
    assert.equal(tags[0].confidence, 0.77);
    assert.deepEqual(linkRow(mediaId, tagId), before);
    const rows = feedbackRows();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].verdict, "confirm");
    assert.equal(rows[0].tag_id, tagId);
    assert.equal(rows[0].tag_name, "Smile");
    assert.equal(rows[0].confidence, 0.77);
    assert.equal(rows[0].model, "confirm-model");
    assert.match(rows[0].created_at, TIMESTAMP);

    addMediaTag(mediaId, "SMILE");
    assert.equal(feedbackRows().length, 2);
    assert.deepEqual(linkRow(mediaId, tagId), before);
  });

  test("a new manual tag and a repeat manual tag write no feedback", () => {
    const mediaId = insertMedia({ relativePath: "manual.gif" });
    const existing = insertTag("already");
    linkTag(mediaId, existing, "manual", null, "2020-01-01 00:00:00");
    const before = linkRow(mediaId, existing);

    addMediaTag(mediaId, "already");
    const created = addMediaTag(mediaId, "fresh");

    assert.deepEqual(feedbackRows(), []);
    assert.deepEqual(linkRow(mediaId, existing), before);
    const fresh = created.find((tag) => tag.name === "fresh");
    assert.ok(fresh);
    assert.equal(fresh.source, "manual");
    assert.equal(
      db().prepare("SELECT ai_enabled FROM tags WHERE name = 'fresh'").get().ai_enabled,
      0
    );
  });

  test("a later removal appends a reject after a confirm", () => {
    const mediaId = insertMedia({ relativePath: "flip.gif", model: "flip-model" });
    const tagId = insertTag("pose");
    linkTag(mediaId, tagId, "ai", 0.3);

    addMediaTag(mediaId, "pose");
    removeMediaTag(mediaId, tagId);

    assert.deepEqual(
      feedbackRows().map((row) => row.verdict),
      ["confirm", "reject"]
    );
    assert.equal(listAiTagFeedback().map((row) => row.verdict).join(","), "confirm,reject");
  });

  test("reset deletes AI tags and does not log rejections", () => {
    const mediaId = insertMedia({ relativePath: "reset.gif", model: "reset-model" });
    const otherId = insertMedia({ relativePath: "other.gif", model: "reset-model" });
    const ai = insertTag("ai-tag");
    const judged = insertTag("judged");
    const hand = insertTag("hand");
    linkTag(mediaId, ai, "ai", 0.9);
    linkTag(mediaId, judged, "ai", 0.1);
    linkTag(mediaId, hand, "manual");
    linkTag(otherId, ai, "ai", 0.4);
    removeMediaTag(mediaId, judged);
    assert.equal(feedbackRows().length, 1);

    const result = resetAiAppliedTags();

    assert.equal(result.deleted, 2);
    assert.deepEqual(
      feedbackRows().map((row) => [row.tag_name, row.verdict]),
      [["judged", "reject"]]
    );
    assert.deepEqual(
      db()
        .prepare("SELECT media_id, tag_id, source FROM media_tags ORDER BY media_id, tag_id")
        .all(),
      [{ media_id: mediaId, tag_id: hand, source: "manual" }]
    );
  });

  test("folder reset does not log", () => {
    const folderId = insertFolder("kept-folder");
    const outside = insertFolder("outside");
    const mediaId = insertMedia({
      relativePath: "in-folder.gif",
      folderId,
      model: "folder-model",
    });
    const otherId = insertMedia({
      relativePath: "outside.gif",
      folderId: outside,
      model: "folder-model",
    });
    const tagId = insertTag("scene");
    linkTag(mediaId, tagId, "ai", 0.55);
    linkTag(otherId, tagId, "ai", 0.15);

    const scoped = resetAiAppliedTags(folderId);

    assert.equal(scoped.deleted, 1);
    assert.deepEqual(feedbackRows(), []);
    assert.equal(linkRow(mediaId, tagId), undefined);
    assert.equal(linkRow(otherId, tagId).source, "ai");
    assert.equal(linkRow(otherId, tagId).confidence, 0.15);
  });

  test("deleting a tag definition does not log cascade removals", () => {
    const first = insertMedia({ relativePath: "a.gif" });
    const second = insertMedia({ relativePath: "b.gif" });
    const tagId = insertTag("retired");
    linkTag(first, tagId, "ai", 0.2);
    linkTag(second, tagId, "ai", 0.3);

    assert.equal(deleteTagDefinition(tagId), true);
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM media_tags").get().c, 0);
    assert.deepEqual(feedbackRows(), []);
  });

  test("deleting the media item keeps the feedback row", () => {
    const mediaId = insertMedia({ relativePath: "gone.gif", model: "gone-model" });
    const tagId = insertTag("gone-tag");
    linkTag(mediaId, tagId, "ai", 0.66);
    removeMediaTag(mediaId, tagId);

    db().prepare("DELETE FROM media WHERE id = ?").run(mediaId);

    assert.equal(feedbackRows().length, 1);
    assert.equal(feedbackRows()[0].media_id, mediaId);
    assert.equal(feedbackRows()[0].verdict, "reject");
  });

  test("GET /api/ai/feedback exports JSON and CSV and rejects other formats", async () => {
    const empty = await GET(new Request("http://localhost/api/ai/feedback"));
    assert.equal(empty.status, 200);
    assert.equal(empty.headers.get("cache-control"), "no-store");
    assert.deepEqual(await empty.json(), { feedback: [] });

    const emptyCsv = await GET(
      new Request("http://localhost/api/ai/feedback?format=csv")
    );
    assert.equal(emptyCsv.headers.get("content-type"), "text/csv; charset=utf-8");
    assert.equal(
      await emptyCsv.text(),
      "id,mediaId,tagId,tagName,verdict,confidence,model,createdAt\n"
    );

    const mediaId = insertMedia({ relativePath: "export.gif", model: 'model, "v2"' });
    const rejectId = insertTag('say "hi", pal');
    const confirmId = insertTag("kept");
    linkTag(mediaId, rejectId, "ai", 0.25);
    linkTag(mediaId, confirmId, "ai", null);
    addMediaTag(mediaId, "kept");
    removeMediaTag(mediaId, rejectId);

    const jsonResponse = await GET(
      new Request("http://localhost/api/ai/feedback?format=JSON")
    );
    assert.equal(jsonResponse.status, 200);
    const payload = await jsonResponse.json();
    assert.equal(payload.feedback.length, 2);
    assert.deepEqual(
      payload.feedback.map((row) => ({
        mediaId: row.mediaId,
        tagId: row.tagId,
        tagName: row.tagName,
        verdict: row.verdict,
        confidence: row.confidence,
        model: row.model,
      })),
      [
        {
          mediaId,
          tagId: confirmId,
          tagName: "kept",
          verdict: "confirm",
          confidence: null,
          model: 'model, "v2"',
        },
        {
          mediaId,
          tagId: rejectId,
          tagName: 'say "hi", pal',
          verdict: "reject",
          confidence: 0.25,
          model: 'model, "v2"',
        },
      ]
    );
    assert.match(payload.feedback[0].createdAt, TIMESTAMP);
    assert.ok(payload.feedback[0].id < payload.feedback[1].id);

    const csvResponse = await GET(
      new Request("http://localhost/api/ai/feedback?format=csv")
    );
    const csv = await csvResponse.text();
    const [header, confirmLine, rejectLine] = csv.trimEnd().split("\n");
    assert.equal(
      header,
      "id,mediaId,tagId,tagName,verdict,confidence,model,createdAt"
    );
    assert.equal(
      confirmLine,
      `${payload.feedback[0].id},${mediaId},${confirmId},kept,confirm,,"model, ""v2""",${payload.feedback[0].createdAt}`
    );
    assert.equal(
      rejectLine,
      `${payload.feedback[1].id},${mediaId},${rejectId},"say ""hi"", pal",reject,0.25,"model, ""v2""",${payload.feedback[1].createdAt}`
    );

    const bad = await GET(new Request("http://localhost/api/ai/feedback?format=xml"));
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: "format must be json or csv" });
  });
});

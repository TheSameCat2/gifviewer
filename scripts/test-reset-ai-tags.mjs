/**
 * Unit tests for deleting AI-applied tags.
 *
 * Uses Node's built-in test runner and type stripping so no extra
 * dependencies are required. The database is a temp file; the dev DB is
 * not touched.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gifviewer-ai-reset-"));
process.env.DB_PATH = path.join(dir, "test.db");

const { getDb } = await import("../src/lib/db/index.ts");
const { resetAiAppliedTags, AiTagResetError } = await import(
  "../src/lib/ai/reset-tags.ts"
);
const { resolveScopeMediaIds } = await import("../src/lib/ai/jobs.ts");

function db() {
  return getDb();
}

function insertFolder(parentId, name) {
  const folderPath = parentId == null ? name : `${parentId}/${name}`;
  const result = db()
    .prepare(
      "INSERT INTO folders (path, name, parent_id) VALUES (?, ?, ?)"
    )
    .run(folderPath, name, parentId);
  return Number(result.lastInsertRowid);
}

function insertMedia({ relativePath, folderId = null, tagged = false }) {
  const result = db()
    .prepare(
      `INSERT INTO media (
         relative_path, filename, folder_id, ai_tagged_at, ai_model, ai_notes
       ) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      relativePath,
      path.basename(relativePath),
      folderId,
      tagged ? "2026-01-01 00:00:00" : null,
      tagged ? "test-model" : null,
      tagged ? "already seen" : null
    );
  return Number(result.lastInsertRowid);
}

function insertTag(name) {
  const result = db().prepare("INSERT INTO tags (name) VALUES (?)").run(name);
  return Number(result.lastInsertRowid);
}

function linkTag(mediaId, tagId, source, confidence = null) {
  db()
    .prepare(
      `INSERT INTO media_tags (media_id, tag_id, source, confidence)
       VALUES (?, ?, ?, ?)`
    )
    .run(mediaId, tagId, source, confidence);
}

function insertJob(status, mediaId) {
  const result = db()
    .prepare(
      `INSERT INTO ai_jobs (status, scope_json, total, model, base_url)
       VALUES (?, '{}', 1, 'test-model', 'http://127.0.0.1:9')`
    )
    .run(status);
  const jobId = Number(result.lastInsertRowid);
  if (mediaId != null) {
    db()
      .prepare(
        `INSERT INTO ai_job_items (job_id, media_id, status)
         VALUES (?, ?, 'done')`
      )
      .run(jobId, mediaId);
  }
  return jobId;
}

function tagRows() {
  return db()
    .prepare(
      `SELECT media_id, tag_id, source, confidence
       FROM media_tags
       ORDER BY media_id, tag_id`
    )
    .all();
}

function markers() {
  return db()
    .prepare(
      `SELECT id, ai_tagged_at, ai_model, ai_notes
       FROM media
       ORDER BY id`
    )
    .all();
}

function untaggedIds() {
  return resolveScopeMediaIds({ type: "untagged" });
}

describe("resetAiAppliedTags", { concurrency: 1 }, () => {
  before(() => {
    getDb();
  });

  beforeEach(() => {
    const database = db();
    database.exec(`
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

  test("deletes ai rows, keeps manual rows, and clears the skip marker", () => {
    const aiTag = insertTag("ai-only");
    const aiTagTwo = insertTag("ai-two");
    const handTag = insertTag("hand-on-tagged");
    const manualOnly = insertTag("manual-only");
    const legacy = insertTag("legacy-null-source");

    const tagged = insertMedia({ relativePath: "tagged.gif", tagged: true });
    const manualMedia = insertMedia({
      relativePath: "manual.gif",
      tagged: false,
    });
    const seenWithNoTags = insertMedia({
      relativePath: "seen.gif",
      tagged: true,
    });
    const untouched = insertMedia({
      relativePath: "fresh.gif",
      tagged: false,
    });

    // The same (media, tag) pair cannot be both sources; the primary key is
    // (media_id, tag_id). A manual tag on an AI-tagged item must survive.
    linkTag(tagged, aiTag, "ai", 0.91);
    linkTag(tagged, aiTagTwo, "ai", 0.4);
    linkTag(tagged, handTag, "manual");
    linkTag(manualMedia, manualOnly, "manual");
    linkTag(manualMedia, legacy, null);
    linkTag(seenWithNoTags, manualOnly, "manual");

    const historyJob = insertJob("completed", tagged);
    const historyItemsBefore = db()
      .prepare("SELECT COUNT(*) AS c FROM ai_job_items")
      .get().c;

    assert.deepEqual(untaggedIds(), [manualMedia, untouched].sort((a, b) => a - b));

    const result = resetAiAppliedTags();

    assert.deepEqual(result, {
      deleted: 2,
      mediaReset: 2,
      folderId: null,
    });
    assert.deepEqual(tagRows(), [
      { media_id: tagged, tag_id: handTag, source: "manual", confidence: null },
      {
        media_id: manualMedia,
        tag_id: manualOnly,
        source: "manual",
        confidence: null,
      },
      {
        media_id: manualMedia,
        tag_id: legacy,
        source: null,
        confidence: null,
      },
      {
        media_id: seenWithNoTags,
        tag_id: manualOnly,
        source: "manual",
        confidence: null,
      },
    ]);
    assert.deepEqual(
      markers().map((row) => ({
        id: row.id,
        ai_tagged_at: row.ai_tagged_at,
        ai_model: row.ai_model,
        ai_notes: row.ai_notes,
      })),
      [
        { id: tagged, ai_tagged_at: null, ai_model: null, ai_notes: null },
        { id: manualMedia, ai_tagged_at: null, ai_model: null, ai_notes: null },
        {
          id: seenWithNoTags,
          ai_tagged_at: null,
          ai_model: null,
          ai_notes: null,
        },
        { id: untouched, ai_tagged_at: null, ai_model: null, ai_notes: null },
      ]
    );
    assert.deepEqual(
      untaggedIds(),
      [tagged, manualMedia, seenWithNoTags, untouched].sort((a, b) => a - b)
    );
    assert.equal(
      db().prepare("SELECT COUNT(*) AS c FROM ai_jobs").get().c,
      1
    );
    assert.equal(
      db().prepare("SELECT id, status FROM ai_jobs").get().id,
      historyJob
    );
    assert.equal(
      db().prepare("SELECT COUNT(*) AS c FROM ai_job_items").get().c,
      historyItemsBefore
    );
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM tags").get().c, 5);
  });

  test("refuses while a job is queued or running and leaves rows intact", () => {
    const tagId = insertTag("pose");
    const mediaId = insertMedia({ relativePath: "clip.gif", tagged: true });
    linkTag(mediaId, tagId, "ai", 0.8);
    linkTag(mediaId, insertTag("kept"), "manual");

    for (const status of ["queued", "running", "paused", "stopping"]) {
      db().exec("DELETE FROM ai_job_items; DELETE FROM ai_jobs;");
      const jobId = insertJob(status, mediaId);
      assert.throws(
        () => resetAiAppliedTags(),
        (error) => {
          assert.ok(error instanceof AiTagResetError);
          assert.equal(error.status, 409);
          assert.match(error.message, new RegExp(`job #${jobId} is ${status}`));
          return true;
        }
      );
      assert.equal(
        db()
          .prepare("SELECT COUNT(*) AS c FROM media_tags WHERE source = 'ai'")
          .get().c,
        1
      );
      assert.equal(
        db()
          .prepare(
            "SELECT COUNT(*) AS c FROM media_tags WHERE source = 'manual'"
          )
          .get().c,
        1
      );
      assert.equal(
        db().prepare("SELECT ai_tagged_at FROM media WHERE id = ?").get(mediaId)
          .ai_tagged_at,
        "2026-01-01 00:00:00"
      );
      assert.deepEqual(untaggedIds(), []);
    }
  });

  test("allows a reset after the job has finished", () => {
    const mediaId = insertMedia({ relativePath: "done.gif", tagged: true });
    linkTag(mediaId, insertTag("scene"), "ai", 0.5);
    for (const status of ["completed", "failed", "cancelled"]) {
      db().exec("DELETE FROM ai_job_items; DELETE FROM ai_jobs;");
      insertJob(status, mediaId);
      linkTag(mediaId, insertTag(`again-${status}`), "ai", 0.2);
    }
    const result = resetAiAppliedTags();
    assert.equal(result.deleted, 4);
    assert.equal(
      db()
        .prepare("SELECT COUNT(*) AS c FROM media_tags WHERE source = 'ai'")
        .get().c,
      0
    );
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM ai_jobs").get().c, 1);
    assert.deepEqual(untaggedIds(), [mediaId]);
  });

  test("folder scope includes descendants and leaves the rest of the library", () => {
    const parent = insertFolder(null, "parent");
    const child = insertFolder(parent, "child");
    const other = insertFolder(null, "other");

    const parentMedia = insertMedia({
      relativePath: "parent.gif",
      folderId: parent,
      tagged: true,
    });
    const childMedia = insertMedia({
      relativePath: "child.gif",
      folderId: child,
      tagged: true,
    });
    const otherMedia = insertMedia({
      relativePath: "other.gif",
      folderId: other,
      tagged: true,
    });
    const manualTag = insertTag("hand");
    const aiTag = insertTag("model");
    for (const mediaId of [parentMedia, childMedia, otherMedia]) {
      linkTag(mediaId, aiTag, "ai", 0.7);
      linkTag(mediaId, manualTag, "manual");
    }
    const history = insertJob("completed", otherMedia);

    const result = resetAiAppliedTags(parent);

    assert.equal(result.deleted, 2);
    assert.equal(result.mediaReset, 2);
    assert.equal(result.folderId, parent);
    assert.equal(
      db()
        .prepare(
          "SELECT COUNT(*) AS c FROM media_tags WHERE source = 'ai' AND media_id = ?"
        )
        .get(otherMedia).c,
      1
    );
    assert.equal(
      db()
        .prepare("SELECT COUNT(*) AS c FROM media_tags WHERE source = 'manual'")
        .get().c,
      3
    );
    const marker = (id) =>
      db().prepare("SELECT ai_tagged_at FROM media WHERE id = ?").get(id)
        .ai_tagged_at;
    assert.equal(marker(parentMedia), null);
    assert.equal(marker(childMedia), null);
    assert.equal(marker(otherMedia), "2026-01-01 00:00:00");
    assert.deepEqual(untaggedIds(), [parentMedia, childMedia].sort((a, b) => a - b));
    assert.equal(
      db().prepare("SELECT id FROM ai_jobs").get().id,
      history
    );
  });

  test("missing folder is a 404 and does not delete anything", () => {
    const mediaId = insertMedia({ relativePath: "keep.gif", tagged: true });
    linkTag(mediaId, insertTag("stay"), "ai", 1);
    assert.throws(
      () => resetAiAppliedTags(424242),
      (error) => {
        assert.ok(error instanceof AiTagResetError);
        assert.equal(error.status, 404);
        assert.match(error.message, /not found/);
        return true;
      }
    );
    assert.equal(db().prepare("SELECT COUNT(*) AS c FROM media_tags").get().c, 1);
    assert.notEqual(
      db().prepare("SELECT ai_tagged_at FROM media WHERE id = ?").get(mediaId)
        .ai_tagged_at,
      null
    );
  });
});

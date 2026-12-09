/**
 * The feedback table is added with CREATE TABLE IF NOT EXISTS. An existing
 * library's media, tags, and media_tags rows must survive the first startup
 * and a second one.
 *
 * Run: npm test
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gifviewer-feedback-migration-"));
const dbPath = path.join(dir, "legacy.db");
process.env.DB_PATH = dbPath;

function columnNames(database, table) {
  return database
    .prepare(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name);
}

function snapshot(database) {
  return {
    media: database.prepare("SELECT * FROM media ORDER BY id").all(),
    tags: database.prepare("SELECT * FROM tags ORDER BY id").all(),
    links: database
      .prepare("SELECT * FROM media_tags ORDER BY media_id, tag_id")
      .all(),
    mediaCols: columnNames(database, "media"),
    tagCols: columnNames(database, "tags"),
    linkCols: columnNames(database, "media_tags"),
  };
}

function createLegacy() {
  const database = new Database(dbPath);
  database.exec(`
    CREATE TABLE media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER,
      relative_path TEXT NOT NULL UNIQUE,
      filename TEXT NOT NULL,
      mime_type TEXT,
      media_type TEXT,
      file_size INTEGER,
      width INTEGER,
      height INTEGER,
      duration_secs REAL,
      rating INTEGER DEFAULT 0,
      manual_order INTEGER DEFAULT 0,
      fs_mtime TEXT,
      thumb_blurhash TEXT,
      created_at TEXT,
      updated_at TEXT,
      ai_tagged_at TEXT,
      ai_model TEXT,
      ai_notes TEXT
    );

    CREATE TABLE tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT,
      description TEXT,
      category TEXT,
      aliases TEXT,
      ai_enabled INTEGER DEFAULT 1,
      sort_order INTEGER DEFAULT 0,
      updated_at TEXT
    );

    CREATE TABLE media_tags (
      media_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      source TEXT DEFAULT 'manual',
      confidence REAL,
      updated_at TEXT,
      PRIMARY KEY (media_id, tag_id)
    );
  `);

  const insertMedia = database.prepare(
    `INSERT INTO media (
       relative_path, filename, rating, updated_at, ai_tagged_at, ai_model, ai_notes
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertMedia.run(
    "keep-a.gif",
    "keep-a.gif",
    3,
    "1999-12-31 23:59:59",
    "1999-01-01 00:00:00",
    "original-model",
    "do not touch"
  );
  insertMedia.run(
    "keep-b.gif",
    "keep-b.gif",
    0,
    "1999-12-31 23:59:58",
    null,
    null,
    null
  );
  database.prepare("INSERT INTO tags (name, ai_enabled, updated_at) VALUES (?, ?, ?)").run(
    "kept-ai",
    1,
    "1998-01-01 00:00:00"
  );
  database.prepare("INSERT INTO tags (name, ai_enabled, updated_at) VALUES (?, ?, ?)").run(
    "kept-manual",
    0,
    "1998-01-02 00:00:00"
  );
  const insertLink = database.prepare(
    `INSERT INTO media_tags (media_id, tag_id, source, confidence, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  insertLink.run(1, 1, "ai", 0.42, "1999-06-01 00:00:00");
  insertLink.run(1, 2, "manual", null, "1999-06-02 00:00:00");
  insertLink.run(2, 2, null, null, null);

  const before = snapshot(database);
  database.close();
  return before;
}

const beforeMigration = createLegacy();
const { getDb } = await import("../src/lib/db/index.ts");

after(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

test("startup adds ai_tag_feedback and a second startup keeps the library", () => {
  const database = getDb();
  const afterMigration = snapshot(database);

  assert.deepEqual(afterMigration.media, beforeMigration.media);
  assert.deepEqual(afterMigration.tags, beforeMigration.tags);
  assert.deepEqual(afterMigration.links, beforeMigration.links);
  assert.deepEqual(afterMigration.mediaCols, beforeMigration.mediaCols);
  assert.deepEqual(afterMigration.tagCols, beforeMigration.tagCols);
  assert.deepEqual(afterMigration.linkCols, beforeMigration.linkCols);
  assert.equal(
    database.prepare("SELECT COUNT(*) AS c FROM ai_tag_feedback").get().c,
    0
  );
  assert.deepEqual(columnNames(database, "ai_tag_feedback"), [
    "id",
    "media_id",
    "tag_id",
    "tag_name",
    "verdict",
    "confidence",
    "model",
    "created_at",
  ]);
  assert.deepEqual(
    database.prepare("PRAGMA foreign_key_list(ai_tag_feedback)").all(),
    []
  );
  assert.equal(database.prepare("SELECT COUNT(*) AS c FROM media").get().c, 2);

  database
    .prepare(
      `INSERT INTO ai_tag_feedback (
         media_id, tag_id, tag_name, verdict, confidence, model, created_at
       ) VALUES (1, 1, 'kept-ai', 'reject', 0.42, 'original-model', '2001-01-01 00:00:00')`
    )
    .run();
  const expected = {
    ...snapshot(database),
    feedback: database
      .prepare(
        `SELECT media_id, tag_id, tag_name, verdict, confidence, model, created_at
         FROM ai_tag_feedback ORDER BY id`
      )
      .all(),
  };
  database.close();

  const outPath = path.join(dir, "reopen.json");
  const script = `
    import { writeFileSync } from "node:fs";
    const { getDb } = await import(${JSON.stringify(pathToFileURL(path.join(root, "src/lib/db/index.ts")).href)});
    const db = getDb();
    const names = (table) => db.prepare("PRAGMA table_info(" + table + ")").all().map((column) => column.name);
    const payload = {
      media: db.prepare("SELECT * FROM media ORDER BY id").all(),
      tags: db.prepare("SELECT * FROM tags ORDER BY id").all(),
      links: db.prepare("SELECT * FROM media_tags ORDER BY media_id, tag_id").all(),
      mediaCols: names("media"),
      tagCols: names("tags"),
      linkCols: names("media_tags"),
      feedback: db.prepare(
        "SELECT media_id, tag_id, tag_name, verdict, confidence, model, created_at FROM ai_tag_feedback ORDER BY id"
      ).all(),
    };
    writeFileSync(${JSON.stringify(outPath)}, JSON.stringify(payload));
    db.close();
  `;
  const child = spawnSync(
    process.execPath,
    [
      "--experimental-strip-types",
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      "--import",
      "./scripts/register-ts-hooks.mjs",
      "--input-type=module",
      "--eval",
      script,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, DB_PATH: dbPath },
    }
  );
  assert.equal(child.status, 0, `${child.stderr}\n${child.stdout}`);
  const reopened = JSON.parse(fs.readFileSync(outPath, "utf8"));
  assert.deepEqual(reopened, expected);
});

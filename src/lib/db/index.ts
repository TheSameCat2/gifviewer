import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { getConfig } from "../config";

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const { dbPath } = getConfig();
    // Ensure directory exists
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    initializeSchema(db);
  }
  return db;
}

function initializeSchema(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      path TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      parent_id INTEGER REFERENCES folders(id),
      manual_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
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
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS media_tags (
      media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (media_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS scan_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      started_at TEXT,
      completed_at TEXT,
      error_message TEXT,
      files_found INTEGER DEFAULT 0,
      files_added INTEGER DEFAULT 0,
      files_updated INTEGER DEFAULT 0,
      files_removed INTEGER DEFAULT 0,
      thumbnails_generated INTEGER DEFAULT 0,
      blurhashes_generated INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_media_folder ON media(folder_id);
    CREATE INDEX IF NOT EXISTS idx_media_folder_order ON media(folder_id, manual_order, filename, id);
    CREATE INDEX IF NOT EXISTS idx_media_mime ON media(mime_type);
    CREATE INDEX IF NOT EXISTS idx_media_type ON media(media_type);
    CREATE INDEX IF NOT EXISTS idx_media_rating ON media(rating);
    CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
    CREATE INDEX IF NOT EXISTS idx_folders_path ON folders(path);
    CREATE INDEX IF NOT EXISTS idx_scan_jobs_status ON scan_jobs(status);

    CREATE TABLE IF NOT EXISTS clipboard (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
      operation TEXT NOT NULL CHECK (operation IN ('copy', 'cut')),
      source_folder_id INTEGER,
      source_relative_path TEXT NOT NULL,
      added_at TEXT DEFAULT (datetime('now'))
    );

    -- Key/value store for application settings (AI endpoint, model, etc.)
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    -- Persistent AI auto-tagging jobs. A single worker process runs the
    -- active job; the dashboard polls its progress through the API.
    CREATE TABLE IF NOT EXISTS ai_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'queued',
      scope_json TEXT NOT NULL DEFAULT '{}',
      total INTEGER NOT NULL DEFAULT 0,
      processed INTEGER NOT NULL DEFAULT 0,
      succeeded INTEGER NOT NULL DEFAULT 0,
      failed INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      tags_applied INTEGER NOT NULL DEFAULT 0,
      batch_size INTEGER NOT NULL DEFAULT 1,
      model TEXT NOT NULL DEFAULT '',
      base_url TEXT NOT NULL DEFAULT '',
      current_media_id INTEGER REFERENCES media(id) ON DELETE SET NULL,
      error_message TEXT,
      retry_of INTEGER,
      heartbeat_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      started_at TEXT,
      paused_at TEXT,
      finished_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ai_job_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL REFERENCES ai_jobs(id) ON DELETE CASCADE,
      media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      error TEXT,
      tags_json TEXT,
      raw_response TEXT,
      duration_ms INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (job_id, media_id)
    );

    CREATE INDEX IF NOT EXISTS idx_ai_jobs_status ON ai_jobs(status, id);
    CREATE INDEX IF NOT EXISTS idx_ai_job_items_job_status ON ai_job_items(job_id, status);
  `);

  // Run migrations for existing databases
  runMigrations(database);

  // Indexes that depend on columns added by migrations must run afterwards.
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_media_ai_tagged ON media(ai_tagged_at);
  `);
}

/**
 * Migrates existing databases to the latest schema.
 */
function runMigrations(database: Database.Database): void {
  // Migration 1: Add thumb_blurhash column to media table
  const mediaColumns = database.prepare("PRAGMA table_info(media)").all() as { name: string }[];
  if (!mediaColumns.find(c => c.name === "thumb_blurhash")) {
    database.exec("ALTER TABLE media ADD COLUMN thumb_blurhash TEXT");
  }

  // Migration 2: Add thumbnails_generated and blurhashes_generated to scan_jobs
  const scanJobsColumns = database.prepare("PRAGMA table_info(scan_jobs)").all() as { name: string }[];
  if (!scanJobsColumns.find(c => c.name === "thumbnails_generated")) {
    database.exec("ALTER TABLE scan_jobs ADD COLUMN thumbnails_generated INTEGER DEFAULT 0");
  }
  if (!scanJobsColumns.find(c => c.name === "blurhashes_generated")) {
    database.exec("ALTER TABLE scan_jobs ADD COLUMN blurhashes_generated INTEGER DEFAULT 0");
  }

  // Migration 3: rich tag definitions used by the AI auto-tagger.
  const tagColumns = database.prepare("PRAGMA table_info(tags)").all() as { name: string }[];
  const tagColumnDefs: Array<[string, string]> = [
    ["description", "TEXT"],
    ["category", "TEXT"],
    ["aliases", "TEXT"],
    ["ai_enabled", "INTEGER DEFAULT 1"],
    ["sort_order", "INTEGER DEFAULT 0"],
    ["updated_at", "TEXT"],
  ];
  for (const [name, type] of tagColumnDefs) {
    if (!tagColumns.find((c) => c.name === name)) {
      database.exec(`ALTER TABLE tags ADD COLUMN ${name} ${type}`);
      // Tags that already existed were typed by hand. Leave them out of the
      // AI vocabulary (the column default is 1, which would opt them all in)
      // until the owner enables them. Ratings and tag links are untouched.
      if (name === "ai_enabled") {
        database.exec("UPDATE tags SET ai_enabled = 0");
      }
    }
  }

  // Migration 4: provenance/confidence on media_tags plus AI bookkeeping on media.
  const mediaTagColumns = database
    .prepare("PRAGMA table_info(media_tags)")
    .all() as { name: string }[];
  const mediaTagDefs: Array<[string, string]> = [
    ["source", "TEXT DEFAULT 'manual'"],
    ["confidence", "REAL"],
    ["updated_at", "TEXT"],
  ];
  for (const [name, type] of mediaTagDefs) {
    if (!mediaTagColumns.find((c) => c.name === name)) {
      database.exec(`ALTER TABLE media_tags ADD COLUMN ${name} ${type}`);
    }
  }

  const mediaColumns2 = database.prepare("PRAGMA table_info(media)").all() as {
    name: string;
  }[];
  const mediaDefs: Array<[string, string]> = [
    ["ai_tagged_at", "TEXT"],
    ["ai_model", "TEXT"],
    ["ai_notes", "TEXT"],
  ];
  for (const [name, type] of mediaDefs) {
    if (!mediaColumns2.find((c) => c.name === name)) {
      database.exec(`ALTER TABLE media ADD COLUMN ${name} ${type}`);
    }
  }

  // Migration 5: append-only human judgments on AI-applied tags.
  // CREATE TABLE IF NOT EXISTS is a catalog change. It does not read or
  // rewrite media, tags, or media_tags, so it is safe on an existing library.
  // No foreign keys: a rejection has to outlive the media_tags row it
  // describes, and deleting a file or a tag must not erase training history
  // or fail because feedback still points at it.
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_tag_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      media_id INTEGER NOT NULL,
      tag_id INTEGER NOT NULL,
      tag_name TEXT NOT NULL,
      verdict TEXT NOT NULL CHECK (verdict IN ('reject', 'confirm')),
      confidence REAL,
      model TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_ai_tag_feedback_pair
      ON ai_tag_feedback(media_id, tag_id);
    CREATE INDEX IF NOT EXISTS idx_ai_tag_feedback_created
      ON ai_tag_feedback(created_at, id);
  `);
}

export interface DbStats {
  folderCount: number;
  mediaCount: number;
  tagCount: number;
  scanJobCount: number;
}

export function getDbStats(): DbStats {
  const database = getDb();
  const folderCount = database
    .prepare("SELECT COUNT(*) as count FROM folders")
    .get() as { count: number };
  const mediaCount = database
    .prepare("SELECT COUNT(*) as count FROM media")
    .get() as { count: number };
  const tagCount = database
    .prepare("SELECT COUNT(*) as count FROM tags")
    .get() as { count: number };
  const scanJobCount = database
    .prepare("SELECT COUNT(*) as count FROM scan_jobs")
    .get() as { count: number };

  return {
    folderCount: folderCount.count,
    mediaCount: mediaCount.count,
    tagCount: tagCount.count,
    scanJobCount: scanJobCount.count,
  };
}

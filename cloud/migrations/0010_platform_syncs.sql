-- 研究平台同步 (src/platform.js): one row per sync that changed the site or
-- failed, and every sync started by hand, for the teacher's 同步紀錄.
-- Which site belongs to which platform teacher, and what sync itself put on
-- the site, live in settings (platform:<siteId>, platform-map:<siteId>).
CREATE TABLE platform_syncs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id        TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  source         TEXT NOT NULL,              -- 'manual' (編輯器) | 'hourly' (排程)
  actor          TEXT,
  added          INTEGER NOT NULL DEFAULT 0,
  updated        INTEGER NOT NULL DEFAULT 0,
  removed        INTEGER NOT NULL DEFAULT 0,
  commit_id      TEXT,                       -- the version saved; NULL when nothing changed
  published      INTEGER NOT NULL DEFAULT 0, -- 1 that version went live; 2 only the removals did
  pending        INTEGER NOT NULL DEFAULT 0, -- changes of this run still waiting for 發布
  base_published TEXT,                       -- the published version after this run
  detail         TEXT,                       -- JSON { changes, suggestions }
  error          TEXT
);
CREATE INDEX platform_syncs_site ON platform_syncs(site_id, created_at);

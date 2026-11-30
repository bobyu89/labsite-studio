-- 招生報名表: what a visitor sent through the form on a lab's public site.
-- Personal data: read only by the site's teachers, removed after a year
-- (visitors.js purgeForms) or when a teacher deletes it.
CREATE TABLE form_entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL,
  school     TEXT,
  role       TEXT,
  message    TEXT NOT NULL,
  page       TEXT,
  lang       TEXT,
  read_at    INTEGER
);
CREATE INDEX form_entries_site ON form_entries(site_id, created_at);

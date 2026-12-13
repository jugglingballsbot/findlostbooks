-- The live site's database. The front desk's two tables (gate/schema.sql) are in it as well.
--
--   node tools/live.mjs d1 execute findlostbooks-live --remote --file=schema.sql
--
-- `files` is the record: each row is one file of data/, under the path it has there, with its text.
-- `record` is one row: the version of the record, raised by one at every change, and the time (in ms)
-- at which the next hold on a task runs out. `pages` keeps each page as last made, with the version it
-- was made for; a page made for an older version is made again when someone asks for it.
-- `guard` is always empty. A change begins by trying to put a 0 into it when the record has moved on,
-- which its rule forbids, and so the whole change is dropped.

CREATE TABLE IF NOT EXISTS kept (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL,
  until INTEGER
);

CREATE TABLE IF NOT EXISTS counted (
  k TEXT PRIMARY KEY,
  n INTEGER NOT NULL,
  until INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS files (
  path TEXT PRIMARY KEY,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS record (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  expires INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pages (
  name TEXT PRIMARY KEY,
  version INTEGER NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guard (
  ok INTEGER NOT NULL CHECK (ok = 1)
);

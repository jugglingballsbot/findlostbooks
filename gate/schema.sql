-- The front desk's database: two small tables, read and written only by gate/d1-store.mjs.
--
--   node tools/desk.mjs d1 execute findlostbooks-desk --remote --file=schema.sql
--
-- Nothing in it names a person. `kept` holds, for each key the desk gave out, its number, its kind,
-- the name chosen for it and the day it was made (under a code worked out from the key, never the key),
-- and for a week the number of the issue each record became. `counted` holds the counters behind the
-- limits and behind the daily summary. `until` is a time in seconds after which a row no longer counts.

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

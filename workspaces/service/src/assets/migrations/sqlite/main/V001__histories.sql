-- The history of records, append-only: one row per lifecycle event of a record (design section 4).
-- Times are ISO 8601 texts in UTC, booleans 0 or 1.
CREATE TABLE histories (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  record_id TEXT NOT NULL,
  event TEXT NOT NULL,
  revision INTEGER NOT NULL,
  at TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  by_client TEXT,
  by_user TEXT,
  by_actor TEXT,
  is_system INTEGER NOT NULL,
  isolation TEXT,
  trash_id TEXT,
  fields TEXT,
  "values" TEXT,
  correlation_id TEXT,
  CONSTRAINT uq_histories_event UNIQUE (entity, record_id, revision, event)
);

CREATE INDEX ix_histories_record_at ON histories (entity, record_id, at);

CREATE INDEX ix_histories_at ON histories (at);

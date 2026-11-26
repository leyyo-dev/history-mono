-- One entry per event of a record in its isolation: record ids may repeat across tenants (a counter
-- id), so the key of an event carries the isolation; an entry without one counts as ''.
-- SQLite drops a table constraint only by building the table again.
CREATE TABLE histories_next (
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
  by_kind TEXT,
  by_source TEXT
);

INSERT INTO histories_next (id, entity, record_id, event, revision, at, recorded_at, by_client,
  by_user, by_actor, is_system, isolation, trash_id, fields, "values", correlation_id, by_kind,
  by_source)
SELECT id, entity, record_id, event, revision, at, recorded_at, by_client, by_user, by_actor,
  is_system, isolation, trash_id, fields, "values", correlation_id, by_kind, by_source
FROM histories;

DROP TABLE histories;

ALTER TABLE histories_next RENAME TO histories;

CREATE UNIQUE INDEX uq_histories_event
  ON histories (entity, record_id, revision, event, COALESCE(isolation, ''));

CREATE INDEX ix_histories_record_at ON histories (entity, record_id, at);

CREATE INDEX ix_histories_at ON histories (at);

CREATE INDEX ix_histories_correlation ON histories (correlation_id);

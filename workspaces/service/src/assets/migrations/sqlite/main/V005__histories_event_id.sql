-- One entry per event id: a record removed and created again under the same id starts at revision
-- 1 again, so the key of V004 (entity, record, revision, event, isolation) dropped the events of the
-- new record as copies of the old ones. The outbox relay of @leyyo/entity 2.0.40 and later sends
-- every event with its own id (the header `event-id`); an event without one (an older producer)
-- takes the key of V004 as its id: `key:{entity}|{record_id}|{revision}|{event}|{isolation}`, the
-- same text the store builds, so a copy of it is still dropped. Old rows take that key here.
-- The table is built again, as in V004, so its columns stay in one place.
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
  by_source TEXT,
  event_id TEXT
);

INSERT INTO histories_next (id, entity, record_id, event, revision, at, recorded_at, by_client,
  by_user, by_actor, is_system, isolation, trash_id, fields, "values", correlation_id, by_kind,
  by_source, event_id)
SELECT id, entity, record_id, event, revision, at, recorded_at, by_client, by_user, by_actor,
  is_system, isolation, trash_id, fields, "values", correlation_id, by_kind, by_source,
  'key:' || entity || '|' || record_id || '|' || CAST(revision AS TEXT) || '|' || event || '|'
    || COALESCE(isolation, '')
FROM histories;

DROP TABLE histories;

ALTER TABLE histories_next RENAME TO histories;

CREATE UNIQUE INDEX uq_histories_event_id ON histories (event_id);

CREATE INDEX ix_histories_record_at ON histories (entity, record_id, at);

CREATE INDEX ix_histories_at ON histories (at);

CREATE INDEX ix_histories_correlation ON histories (correlation_id);

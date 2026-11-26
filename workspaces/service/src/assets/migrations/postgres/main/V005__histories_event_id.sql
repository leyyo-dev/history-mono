-- One entry per event id: a record removed and created again under the same id starts at revision
-- 1 again, so the key of V004 (entity, record, revision, event, isolation) dropped the events of the
-- new record as copies of the old ones. The outbox relay of @leyyo/entity 2.0.40 and later sends
-- every event with its own id (the header `event-id`); an event without one (an older producer)
-- takes the key of V004 as its id: `key:{entity}|{record_id}|{revision}|{event}|{isolation}`, the
-- same text the store builds, so a copy of it is still dropped. Old rows take that key here.
ALTER TABLE histories ADD COLUMN event_id TEXT;

UPDATE histories
SET event_id = 'key:' || entity || '|' || record_id || '|' || revision::text || '|' || event
  || '|' || COALESCE(isolation, '');

DROP INDEX uq_histories_event;

CREATE UNIQUE INDEX uq_histories_event_id ON histories (event_id);

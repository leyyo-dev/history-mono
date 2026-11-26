-- One entry per event of a record in its isolation: record ids may repeat across tenants (a counter
-- id), so the key of an event carries the isolation; an entry without one counts as ''.
ALTER TABLE histories DROP CONSTRAINT uq_histories_event;

CREATE UNIQUE INDEX uq_histories_event
  ON histories (entity, record_id, revision, event, (COALESCE(isolation, '')));

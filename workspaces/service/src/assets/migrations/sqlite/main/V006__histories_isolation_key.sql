-- The history of a record is read in its isolation (finding 05c-31 of the review of 2026-11-30):
-- record ids may repeat across tenants, so a read by (entity, record_id) alone answered the entries
-- of every tenant. isolation_key is the canonical text of the isolation values: their JSON object
-- with the names sorted (`{"branch":"kadikoy"}`), '' for a global entity; the store writes it, the
-- reads compare it. The rows kept before take it from their isolation, sorted here.
ALTER TABLE histories ADD COLUMN isolation_key TEXT NOT NULL DEFAULT '';

UPDATE histories
SET isolation_key = (
  SELECT '{' || group_concat(json_quote(e.key) || ':' || json_quote(e.value), ',') || '}'
  FROM (SELECT key, value FROM json_each(histories.isolation) ORDER BY key) AS e
)
WHERE isolation IS NOT NULL AND isolation <> '{}';

DROP INDEX ix_histories_record_at;

CREATE INDEX ix_histories_record_at ON histories (entity, record_id, isolation_key, at);

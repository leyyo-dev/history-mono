# leyyo/history-mono design

Status: decided 2026-11-20 (common-mono todo [126]); the first phase is built from this file.

## 1. Goal

Keep the history of records. leyyo/entity-mono writes a lifecycle event to its outbox for every
write of a record, in the transaction of the write, and its relay publishes them to the broker:
`{entity}.record-created`, `.record-updated`, `.record-trashed`, `.record-recovered`,
`.record-removed` (one topic per entity, `entityNames.eventTopic(fqn, event)`). The service
listens to them and keeps them, append-only, so anyone allowed can ask what happened to a record,
when, by whom, and which `@InHistory` fields changed from what to what. Keeping the history is not
entity-mono's job (the user, 2026-11-18).

## 2. Sub-projects (the leyyo `mon` rules)

| Folder                 | Package                    | Type             | What                                                             |
| ---------------------- | -------------------------- | ---------------- | ---------------------------------------------------------------- |
| `workspaces/types`     | `@leyyo/history-types`     | `x-js-component` | the DTOs and literals of the API, shared with front ends         |
| `workspaces/contracts` | `@leyyo/history-contracts` | `x-be-component` | the contract `HistoryApi` and its remote, for services that read |
| `workspaces/service`   | `@leyyo/history-service`   | `x-bare-app`     | the application: the consumer, the store and the routes          |

## 3. The events

- What an event says is `EntityEventData` of `@leyyo/entity`: `entity` (FQN), `id`, `revision`,
  `isolation`, `trashId`, `fields` (the changed stored fields of an update), `at`, `by`
  (`SysUser`: client, user, actor), `isSystem`, and `values`: the `@InHistory` fields, their
  `before` / `after`, with `isProtected` when they are `@leyyo/protect` payloads (`@Pii`,
  `@Encrypted`).
- Which entities: `HISTORY_ENTITIES` (`HistoryConfig`), their FQNs separated by `;`
  (`velo.orders.Order;velo.catalog.Bike`). At bootstrap the service subscribes to the five record
  topics of each, one consumer of the purpose `history` (`brokers.get().subscribe(...)` of
  `@leyyo/broker`), from the beginning for a new group (`HISTORY_FROM_BEGINNING`, on by default)
  so a new service keeps what was published before it started, as far as the broker keeps it.
  Discovering the entities from the hub is later.
- Delivery is at least once (the outbox relay, the broker's retries): an entry is unique by its
  event id and a second copy is dropped (`ON CONFLICT (event_id) DO NOTHING`). The outbox relay of
  `@leyyo/entity` 2.0.40 and later sends every event with its own id in the header `event-id`
  (`EVENT_ID_HEADER`), so a record removed and created again under the same id, which starts at
  revision 1 again, keeps the events of both (todo common-1369, 2026-11-26; until then the key was
  `(entity, record_id, revision, event, isolation)` and the new record's events were dropped).
  An event without the header (an older producer) takes that old key as its id,
  `key:{entity}|{record_id}|{revision}|{event}|{isolation JSON}`, so its copies are still dropped;
  for such events a record created again under the same id still loses its new events.
  Events of one record keep their order (the key is the record's URN); entries are read by `at`
  and `revision`, so the order of arrival does not matter.

## 4. The store

- SQL through `@leyyo/sql` (the user, 2026-11-20): PostgreSQL in production, SQLite in memory in
  the tests; the table made by migrations of `@leyyo/sql-migrate`
  (`migrations/postgres/main/V001__histories.sql`, `migrations/sqlite/main/...`).
- One table `histories`, append-only: `id` (a UUID, the key), `entity`, `record_id`, `event`,
  `revision`, `at` (when the record was written), `recorded_at` (when the service kept it),
  `by_client`, `by_user`, `by_actor`, `by_kind`, `by_source` (`V003__histories_by_kind.sql`, 2026-11-25:
  the kind of the call and what it was, `http` and `PUT /bikes/:id`), `is_system`, `isolation`, `trash_id`, `fields`, `values`
  (JSON texts), `correlation_id`, `event_id` (`V005__histories_event_id.sql`: the `event-id`
  header or the key above; the rows kept before it took the key) with a unique index,
  `isolation_key` (`V006__histories_isolation_key.sql`, 2026-12-02: the canonical text of the
  isolation values, their JSON object with the names sorted, `''` for a global entity; the rows
  kept before it took it from `isolation`); indexes on `(entity, record_id, isolation_key, at)`, `(at)` and `(correlation_id)` (`V002__histories_correlation.sql`). `by` is sent as the event said it, ids never named
  (the user, 2026-11-25); an event of an older `@leyyo/entity` with the tuple
  `[client, user?, actor?]` is read too.
  Nothing is ever updated by the service; the only delete is the retention purge
  (`HISTORY_RETENTION_DAYS`, `HistoryRetentionScheduler`, daily at 03:00 UTC, by `at` on its
  index; history-3, 2026-12-17). Its runs are kept in memory: the delete is idempotent, so every
  pod may run it and no store of runs (a table) is needed.
- Protected values are kept as they came (`@leyyo/protect` payloads with `isProtected`): the
  service holds no key ring in this phase and never shows a protected value in clear.

## 5. The API (`HistoryApi`, the `pag` rules)

- `GET /histories/{entity}/{recordId}?isolation=&limit=&offset=`: the history of one record in
  its isolation, the newest first. `isolation` is the JSON text of the record's isolation values
  (`{"branch":"kadikoy"}`, `{}` for a global entity), compared as the sorted key. Record ids may
  repeat across tenants (a counter id), so a read by `(entity, record_id)` alone answered the
  entries of every tenant (finding 05c-31 of the review of 2026-11-30). The service does not know
  which entity is isolated (no entity metadata, `history-4`), so `isolation` is optional: left out,
  a record id with entries in more than one isolation is a 400 (`BadRequestError`, `field:
'isolation'`), never the entries of both. A caller of another tenant names its own isolation and
  reads an empty history. Who may read which isolation is the gateway's and the route permissions'
  (`history-2`).
- `POST /histories/filter?limit=&offset=`: a `FilterRequest` (`where` on `entity`, `recordId`,
  `event`, `at`, `isSystem`, `byUser`, `correlationId` (`eq`, `in`), `isolation` (an object of the
  values, `{}` for a global entity; `eq`, `in`, compared as the sorted key); `orderBy` on `at`, `revision`);
  the names and the operators are checked against an allow list by field type, never passed to SQL
  unchecked (`pag.2.8`); a refusal is a `BadRequestError`. Its answer keeps the wire form of the
  class: the message is the class's text (`Bad Request`, localized by `@leyyo/core`), and the params
  say what was refused: `field`, the path (`where.0.op`), with the refused `value` (or the `op`
  whose `values` did not fit). The error's own message, logged at `debug`
  (`handler refused the call`), names the problem and what the field takes.
- The answer is `{ items, pagination: { limit, offset, total } }`; `limit` (20 by default, 1 to 100)
  and `offset` out of range are corrected, never refused (`pag.2.7`).
- An item: `id`, `entity`, `recordId`, `event`, `revision`, `at`, `by`, `isSystem`, `isolation`,
  `trashId`, `fields`, `values` (each `{ before?, after?, isProtected? }`), `correlationId` (the
  correlation id of the request that wrote the record, from the event's `correlation-id` header,
  missing when it had none), so an entry is tied to the logs of that request.

## 6. Later

- Showing protected values to callers with a permission, through a key ring of `@leyyo/protect`.
- The permissions of the routes (`@leyyo/security`), once the service runs behind the gateway.
- The entities from the hub instead of `HISTORY_ENTITIES`.

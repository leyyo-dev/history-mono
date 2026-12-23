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
| `workspaces/store`     | `@leyyo/history-store`     | `x-be-component` | the table, its statements and the recorder, as a library         |
| `workspaces/reader`    | `@leyyo/history-reader`    | `x-be-component` | the reads, the reveal and the routes, as a library               |
| `workspaces/service`   | `@leyyo/history-service`   | `x-bare-app`     | the application over both: the consumer, the purge, the hosts    |

`store` and `reader` are experimental (0.1.x); section 7 says how the code is split.

## 3. The events

- What an event says is `EntityEventData` of `@leyyo/entity`: `entity` (FQN), `id`, `revision`,
  `isolation`, `trashId`, `fields` (the changed stored fields of an update), `at`, `by`
  (`SysUser`: client, user, actor), `isSystem`, and `values`: the `@InHistory` fields, their
  `before` / `after`, with `isProtected` when they are `@leyyo/protect` payloads (`@Pii`,
  `@Encrypted`).
- Which entities: those the hub names and those of `HISTORY_ENTITIES` (`HistoryConfig`, their
  FQNs separated by `;`, `velo.orders.Order;velo.catalog.Bike`; empty by default). At bootstrap the
  service subscribes to the five record topics of each, one consumer of the purpose `history`
  (`brokers.get().subscribe(...)` of `@leyyo/broker`), from the beginning for a new group
  (`HISTORY_FROM_BEGINNING`, on by default) so a new service keeps what was published before it
  started, as far as the broker keeps it. Without any entity it subscribes to nothing and waits.
- The entities from the hub (history-4, 2026-12-18): the service registers the hub area `history`
  (`hub.area` of `@leyyo/core`; the area `entity` is entity-mono's). At start it asks
  `history.entities` (`{ service }`, answered `{ entities: [...] }`, the whole list, which
  replaces the hub's list before it); `history.entity-appeared` (`{ entity }`, `broadcast`: every
  pod) adds one. A change subscribes again with every topic, in the same group, so the offsets of
  the topics followed before stay and a new topic is read from its beginning; the subscriptions
  take turns. An FQN of `HISTORY_ENTITIES` whose topics a broker would refuse fails the start; one
  of the hub is logged and skipped, as is data of another shape. `HISTORY_ENTITIES` stays for the
  entities always followed and for a service without a hub transport (nothing comes then).
  Who publishes the list is the central application's: since entity-962 (2026-12-19) every
  service names its entities in `entity.declared` (`entities`, the FQNs of its repositories,
  sorted), which the central application makes the list of.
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
- Protected values are kept as they came (`@leyyo/protect` payloads with `isProtected`); the store
  never opens them. They are opened only in an answer (section 5).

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
  `trashId`, `fields`, `values` (each `{ before?, after?, isProtected?, isRevealed? }`), `correlationId` (the
  correlation id of the request that wrote the record, from the event's `correlation-id` header,
  missing when it had none), so an entry is tied to the logs of that request.

- Permissions (history-2, 2026-12-18; since history-44 the controller is the one of
  `@leyyo/history-reader`, on the resource `history`, section 7): `HistoryController` is `@Authenticate()`,
  `@LoadPermissions()` and `@HasPermission('this:read')` of `@leyyo/security`, so both routes need
  `history:read` (`this:` is the project group `history`; `glo:read` too, by the default of the
  provider). The application attaches the security provider of its IAM before the start (it
  verifies the gateway's token and answers `loadPermissions`); `HistoryAppSetup` attaches none,
  since the service cannot know the IAM, so without one the start fails
  (`leyyo.security.provider.none`) instead of serving the history open. The tests attach
  `TestSecurityProvider` of `@leyyo/security/testing`.
- Protected values in clear (history-1, 2026-12-18): a caller that also holds
  `history:read-protected` (`permissionCheck.has('this:read-protected', undefined, { fallback:
false })` of `@leyyo/core`, closed without a security provider) gets each protected value opened
  (`HistoryReveal`), marked `isRevealed`. The protector is the one entity-mono protects with: the
  nested purposes `entity`, `history`, the FQN and the field, then one more per isolation value in
  the order of the event (`branch=kadikoy`; a purpose longer than 256 characters as
  `branch#sha256=<hex>`), and the value is the JSON text of the field's value. A payload
  that is not of the chain (`ProtectedPayloadInvalidError`), like any the key ring cannot open (a
  revoked key, an end that passed), stays as it came (history-t49, history-t59). The key ring is
  `dataProtection` of the process, found on `globalThis` (`Symbol.for('@leyyo/protect/protection')`)
  like `@leyyo/entity` finds it: the service never imports `@leyyo/protect`, whose import would make
  its key store a part of every start. The application that wants it imports the package and
  attaches the key store the writers share (`ProtectEntity`, `@leyyo/protect-sql`, with their
  `PROTECT_MASTER_KEYS`). A payload the ring cannot open (another purpose, an expired payload, a
  key it lacks or a revoked one) stays as it came, logged at `debug`; the read goes on.

## 6. Later

- How a deployment and `leyyo start` attach the IAM's security provider and the writers' key
  store to the history service: open, the user's decision. Today only code that runs before
  `lifecycle.start()` can (the tests do, and an application of the developer's own that attaches
  `@leyyo/history-store` and `@leyyo/history-reader`, section 7). Both requirements are explicit
  at the start: without a security provider the routes stop it (`leyyo.security.provider.none`),
  and a reader set to `reveal: 'required'` stops it without a key ring
  (`leyyo.history.reader.no-key-ring`). The service asks for `when-ready`, so it starts without
  a key ring and answers the payloads as they were kept.
- One key ring per process: the services whose histories are kept must share one key store for
  their values to open here.
- **The event id in the process** (entity-1014, 2026-12-23; decided by Claude). The relay of the
  entity outbox handed an in-process handler `handle(topic, data)` only, so the recorder kept the
  event under the key of its fields, as for a producer before `@leyyo/entity` 2.0.40 (section 4),
  and a record removed and created again under the same id, whose revisions repeat, kept only the
  first of two such events. The relay now hands the id of the outbox row over as the third
  argument (`meta.eventId`, `OutboxEventMeta` of `@leyyo/entity`), the same id the broker path
  sends as the `event-id` header, and `HistoryRecorder.handle(topic, data, meta?)` keeps the entry
  under it (history-t89). The parameter is typed by its shape (`{ eventId? }`), not by the type
  of `@leyyo/entity`, so the recorder compiles with an `@leyyo/entity` before and after the
  change; with a relay before it (or a call by hand without `meta`) the key of the fields stands
  in as before, which history-t89 shows too. What is left: the range of `@leyyo/entity`
  (`^2.0.42`) still admits a relay without the id; it is raised to the first published version
  with `OutboxEventMeta`, and the shape is replaced by that type then.

## 7. The store and the reader as packages (history-44; decided by proposal, 2026-12-23)

Before, only the types and the contracts were packages; the table, the statements, the reveal and
the routes lived in the private service, which needs a broker. An application that wanted the
history on PostgreSQL alone wrote all of it by hand. Now the service is a thin application over
two libraries, and an application of the developer's own attaches the same two; there is no
second implementation.

- **`@leyyo/history-store`** (`leyyo.history.store`) owns the table: its statements
  (`HistorySql`, moved as it was), the store (`HistoryStore`: `add`, `purge`, `ofRecord`, `find`),
  the recorder and the schema.
  - Setup in the datasource style: `HistoryStore.create().configure({ sql: 'main' }).attach()`.
    `sql` is the name of a connection of `@leyyo/sql` (looked up at start) or the connection
    itself. Only the application attaches (`attachGuard`); a process keeps one history. Loaded but
    not attached, the start stops with `leyyo.history.store.not-attached`.
  - The table: `table: 'schema-step'` (the default) makes it with the step `history` of
    `leyyo run core.schema`, or at the start where `SCHEMA_ON_START` says so (on in `development`
    and `test`); where the start makes no schema, a missing table stops it
    (`leyyo.history.store.missing-table`), as the outbox table does. `table: 'migrations'` leaves
    it to the versioned migrations of the application; the service uses it.
  - Why two ways (mine): `@leyyo/sql-migrate` reads versioned files only from the application's
    own assets, so a library cannot ship migrations; a library that makes its table with a schema
    step is the org's way (the outbox). The service keeps its migrations V001 to V006, because
    databases in use have their rows in `leyyo_migrations` and V006 fills a column of old rows.
    The step makes the table V006 ends with: the same columns in the same order and the same
    indexes, so the data of one is valid for the other. A test compares the two on SQLite
    (history-t79); on PostgreSQL the step's columns and indexes are checked by name and type
    (history-t82). A change of the table is a new migration of the service **and** a change of
    `HistorySql.create()`; history-t79 fails when one is forgotten. The step only creates
    (`IF NOT EXISTS`); it never alters a table made by an older version of the package, which
    `hasTable` reports as missing by its newest column (`isolation_key`).
  - `HistoryRecorder` is the one path of an event, however it arrives: `take({ topic, data,
headers })` for a message (the service's consumer hands every broker message to it), and
    `handle(topic, data, meta)`, the `OutboxHandler` of `@leyyo/entity`, so an application without a
    broker lists it in `EntityOutbox.create().configure({ handlers: [new HistoryRecorder()] })`
    and the relay calls it in the process. It keeps only the five record topics and skips data of
    another shape; a rejection reaches the relay, which tries again. A plain class made with
    `new`, like the other outbox handlers; it reads the store from the container.
  - Why the reads are in the store package too (mine): the insert and the reads share one
    statement builder, one allow list of filter fields and one isolation key. Splitting them
    would copy that code or export it as a third package.
- **`@leyyo/history-reader`** (`leyyo.history.reader`) is what a caller is answered: `HistoryReader`
  (`record`, `filter`; pages `{ items, pagination }` with `limit` and `offset` corrected into
  range, also for a call in the process), the reveal (`HistoryReveal`, moved as it was) and the
  routes.
  - Setup: `HistoryReader.create().configure({ reveal }).routes().attach()`. `reveal` is required,
    so protected values are treated knowingly: `required` (opened for `history:read-protected`;
    no key ring of `@leyyo/protect` stops the start with `leyyo.history.reader.no-key-ring`, which
    names what to attach), `when-ready` (opened when a key ring is there; the service, as before)
    and `off` (never opened).
  - `.routes()` serves `HistoryApi` on the application's own server, under its context path. The
    controller class is made by that call, so importing the package opens no route
    (history-t86); the precedent is `@leyyo/scheduler-http`.
  - The routes are never open and cannot be opened by an option: `@Authenticate()`,
    `@LoadPermissions()`, `@Resource('history')` and `@HasPermission('read')`. Without a security
    provider `@leyyo/security` stops the start (`leyyo.security.provider.none`, history-t83).
  - The permission names are fixed (mine): `history:read` and `history:read-protected` on the
    resource `history`, in every application. The service asked `this:read` before; `this:` is the
    project group of the application, so in an application of the developer's it would have been
    `shop:read`, a name that says "read the shop". In the service the group is `history`, so its
    names did not change (history-t47, history-t48 pass untouched). `glo:read` still reads, by the
    default of the provider.
  - The reader depends on the store, the contracts and the types (peers).
- **The service** keeps what belongs to a deployment: the config, the consumer on a broker
  (entities from `HISTORY_ENTITIES` and the hub), the retention purge, the migrations and the
  hosts. `HistoryAppSetup` attaches the store (`sql: 'main'`, `table: 'migrations'`) and the
  reader (`reveal: 'when-ready'`, routes), unless attached already. Env keys, routes and
  behaviour are the same.
- What moved with its tests: `test/history-sql.test.ts` went to `workspaces/store/test` with
  `HistorySql`; the code of its developer error is now
  `leyyo.history.store.unsupported-database`. The FQN of the controller is
  `leyyo.history.reader.HistoryController`.
- Dependency directions added to `mon.3` for this repository (mine; the rule lists no `store` or
  `reader` role): `store` → `types`; `reader` → `types`, `contracts`, `store`; `service` → all
  four.

<!-- prettier-ignore-start -->
<!-- banner:start -->
```text
░██       ░██            ░██
░██                      ░██
░████████ ░██ ░███████░████████░███████ ░██░████░██    ░██
░██    ░██░██░██         ░██  ░██    ░██░███    ░██    ░██
░██    ░██░██ ░███████   ░██  ░██    ░██░██     ░██    ░██
░██    ░██░██       ░██  ░██  ░██    ░██░██     ░██   ░███
░██    ░██░██ ░███████    ░████░███████ ░██      ░█████░██
                                                       ░██
                                                 ░███████

                                      ░██

 ░███████  ░███████ ░██░████░██    ░██░██ ░███████  ░███████
░██       ░██    ░██░███    ░██    ░██░██░██    ░██░██    ░██
 ░███████ ░█████████░██      ░██  ░██ ░██░██       ░█████████
       ░██░██       ░██       ░██░██  ░██░██    ░██░██
 ░███████  ░███████ ░██        ░███   ░██ ░███████  ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 history
🟩 service

🟦 typescript

🟥 x-bare-app
🟥 x-mr-child

# @leyyo/history-service

The history service: it listens to the record events of leyyo/entity-mono, keeps them append-only
in SQL and serves them through `HistoryApi` of `@leyyo/history-contracts`. A Leyyo application on
`@leyyo/server` (`x-bare-app`), never published. The table, the recorder, the reads and the routes
are the packages `@leyyo/history-store` and `@leyyo/history-reader`, which an application of your
own can attach instead of running this service; the service adds the broker consumer, the hub,
the retention purge and the migrations.

## What it does

- At bootstrap, once the brokers are open and the migrations ran, `HistoryConsumer` subscribes to
  the five record topics of every entity of `HISTORY_ENTITIES` and of the hub
  (`entityNames.eventTopic(fqn, event)` of `@leyyo/entity`: `velo.catalog.bike.record-created`,
  ...) as one consumer of the purpose `history` (the group `history-service.history`), from the
  oldest message the broker keeps for a new group (`HISTORY_FROM_BEGINNING`).
- The hub area `history` (`hub` of `@leyyo/core`, with the transport the application attaches):
  at start it asks the central application for the entities (`history.entities`: `{ service }`,
  answered `{ entities: [...] }`), and `history.entity-appeared` (`{ entity }`, every pod) adds
  one; the consumer then subscribes again with its topics added, in the same group, reading the new
  topics from their beginning (history-t51, history-t52). Data of another shape and an FQN whose
  topics a broker would refuse are logged and skipped (history-t53). Without a hub transport the
  service follows `HISTORY_ENTITIES` alone.
- Each event is handed to `HistoryRecorder` of `@leyyo/history-store` and becomes a row of
  `histories` (`HistoryStore`), with the correlation id of its
  `correlation-id` header, answered as `correlationId` and filtered with `eq` / `in`. Delivery is at
  least once: a row is unique by its event id, the `event-id` header of the outbox relay
  (`EVENT_ID_HEADER` of `@leyyo/entity` 2.0.40 and later), and a second copy is dropped
  (`INSERT ... ON CONFLICT (event_id) DO NOTHING`; history-t9); a record created again under the
  same id keeps the events of both (history-t36). An event without the header (an older producer) takes the key
  `key:{entity}|{record_id}|{revision}|{event}|{isolation}` as its id, so its copies are still
  dropped, as before migration V005. Data of another shape is logged and skipped. An event
  without a time takes the time it is kept.
- Nothing is ever updated; only the retention purge deletes. Protected values (`@Pii`,
  `@Encrypted`) are kept as the `@leyyo/protect` payloads they came as, and answered so, with
  `isProtected` (history-t18).
- The routes need an authenticated caller with `history:read` (`@Authenticate`,
  `@LoadPermissions`, `read` on the resource `history`, of `@leyyo/security`); without it, a 403
  (history-t47). The service attaches no security provider itself: without one the start stops
  (`leyyo.security.provider.none`). A caller that also holds `history:read-protected` gets the protected values in
  clear, with `isRevealed` (the reader's `reveal: 'when-ready'`, history-t48), when the application set up
  `@leyyo/protect` with the key store of the services that wrote them: the purposes are
  entity-mono's, the chain `entity`, `history`, the FQN and the field, and one per isolation value
  (a long value as its SHA-256, history-t50). A payload the key ring cannot open, or one of other
  purposes than the chain, stays as it came (history-t49, history-t59).
- The controller of `@leyyo/history-reader` serves the history of a record in its isolation (the newest first: `at`,
  then `revision`; `isolation_key`, the sorted JSON of the isolation values, migration V006; a
  record id with entries in several isolations needs `isolation`, else a 400) and the filter, both by the `pag` rules; the filter's names and operators are checked against
  an allow list by field type and every value is a parameter of the statement.

## Drivers

| Part   | Production                                                                                                                                              | Tests                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| SQL    | PostgreSQL, `@leyyo/sql-postgres` (`SQL_POSTGRES_*`), connection `main`                                                                                 | SQLite in memory, `@leyyo/sql-sqlite`        |
| Broker | `HISTORY_BROKER_DRIVER`: `kafka` (default, `@leyyo/broker-kafka`), `nats` or `rabbitmq`, broker `main`; the driver's package is loaded only when chosen | the memory broker of `@leyyo/broker/testing` |
| HTTP   | `@leyyo/server-node` on `PORT`                                                                                                                          | the in-memory server of the test kit         |
| Jobs   | `@leyyo/scheduler-croner`, runs kept in memory (the retention purge is an idempotent delete every pod may run)                                          | the same                                     |

`HistoryAppSetup` attaches them at bootstrap, before `SqlHost` and `BrokerHost` open them, and
keeps what was attached before the start (what the tests attach). Kafka is the default since it
keeps the order of the events of one record (their key is the record's URN) and keeps messages
for a new group to read from the beginning.

The table comes from the migrations of `@leyyo/sql-migrate` in `src/assets/migrations/postgres/main`
and `src/assets/migrations/sqlite/main` (`V001__histories.sql`, `V002__histories_correlation.sql`, `V003__histories_by_kind.sql`),
run at start with `SQL_MIGRATE_ON_START=true` or by `leyyo run sql.migrate`.

## Configuration

Copy `.env.example` to `.env`. Every key of the service:

| Key                      | Default           | What it is                                                                       |
| ------------------------ | ----------------- | -------------------------------------------------------------------------------- |
| `HISTORY_ENTITIES`       | (empty)           | the entity FQNs always followed, separated by `;`, besides those of the hub      |
| `HISTORY_FROM_BEGINNING` | `true`            | a new consumer group starts at the oldest message                                |
| `HISTORY_BROKER_DRIVER`  | `kafka`           | `kafka`, `nats` or `rabbitmq`; the driver reads its own `BROKER_*` keys          |
| `HISTORY_RETENTION_DAYS` | `0`               | days an entry is kept by its `at`; a daily purge deletes older ones; 0 keeps all |
| `PRJ_CONTEXT_PATH`       | `history-service` | the prefix of every route                                                        |
| `PORT`                   | `8040`            | the port (`SERVER_PORT` wins); `.env.example` sets `7252`, free in the catalog   |
| `PRJ_HOST`               | `0.0.0.0`         | the address the server listens on                                                |
| `PRJ_SUB_DOMAIN`         |                   | the subdomain, when it has one                                                   |
| `SQL_POSTGRES_*`         |                   | the database (`SqlPostgresConfig` of `@leyyo/sql-postgres`)                      |
| `SQL_MIGRATE_ON_START`   | `false`           | runs the migrations at start (`@leyyo/sql-migrate`); `true` in `.env.example`    |

## Running

```bash
# the containers of the leyyo catalog (leyyo/docker-compose, test-containers/README.md)
docker compose -f ~/projects/leyyo/docker-compose/test-containers/compose.yaml --profile postgres --profile kafka up -d
leyyo start -w service              # or: npm run dev -w workspaces/service
```

```text
GET  http://localhost:7252/history-service/histories/velo.catalog.Bike/bike-1?limit=20
POST http://localhost:7252/history-service/histories/filter?limit=20   {"where":[{"name":"event","op":"eq","values":["record-updated"]}]}
```

The application attaches the security provider of its IAM before the start (`JwtSecurityProvider`
of `@leyyo/security-jwt` extended with its `loadPermissions`, see `@leyyo/security`);
`HistoryAppSetup` attaches none, so without it the start fails (`leyyo.security.provider.none`)
rather than serving the history open. To show protected values in clear it also imports
`@leyyo/protect` and attaches the key store the writing services share, with their
`PROTECT_MASTER_KEYS`.

## Tests

The tests run on the test kit (`@leyyo/test`) with SQLite in memory and the memory broker, and
draw their bikes, orders and staff from Velo, the made-up bicycle shop of `@leyyo/test-velo`
([Velo is made up](https://github.com/leyyo-dev/test-mono/blob/main/docs/velo.md)): the events of
a bike published on the broker end up as its history, a second copy is kept once (by its event id, or by its key without one), a record created again
under the same id keeps both histories, the paging and
the filter follow `pag`, a protected value comes back as it was stored and in clear only with
`history:read-protected`, the routes refuse a caller without `history:read`
(`TestSecurityProvider` of `@leyyo/security/testing`), the entities of a hub in memory are followed
(`test/hub.test.ts`), and `HistoryRemote` reads
the history through the contract (`remote: true`). `test/schema.test.ts` compares the table of the
migrations with the one the schema step of `@leyyo/history-store` makes (history-t79).
`test/postgres.test.ts` runs the same store on PostgreSQL when `SQL_POSTGRES_*` are set
(CONTRIBUTING).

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
`@leyyo/server` (`x-bare-app`), never published.

## What it does

- At bootstrap, once the brokers are open and the migrations ran, `HistoryConsumer` subscribes to
  the five record topics of every entity of `HISTORY_ENTITIES`
  (`entityNames.eventTopic(fqn, event)` of `@leyyo/entity`: `velo.catalog.bike.record-created`,
  ...) as one consumer of the purpose `history` (the group `history-service.history`), from the
  oldest message the broker keeps for a new group (`HISTORY_FROM_BEGINNING`).
- Each event becomes a row of `histories` (`HistoryStore`), with the correlation id of its
  `correlation-id` header, answered as `correlationId` and filtered with `eq` / `in`. Delivery is at
  least once: a row is unique by its event id, the `event-id` header of the outbox relay
  (`EVENT_ID_HEADER` of `@leyyo/entity` 2.0.40 and later), and a second copy is dropped
  (`INSERT ... ON CONFLICT (event_id) DO NOTHING`; history-t9); a record created again under the
  same id keeps the events of both (history-t36). An event without the header (an older producer) takes the key
  `key:{entity}|{record_id}|{revision}|{event}|{isolation}` as its id, so its copies are still
  dropped, as before migration V005. Data of another shape is logged and skipped. An event
  without a time takes the time it is kept.
- Nothing is ever updated or deleted. Protected values (`@Pii`, `@Encrypted`) are kept and
  answered as the `@leyyo/protect` payloads they came as, with `isProtected`; the service holds
  no key ring.
- `HistoryController` serves the history of a record in its isolation (the newest first: `at`,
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
| `HISTORY_ENTITIES`       | (required)        | the entity FQNs whose history is kept, separated by `;`                          |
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

The routes have no permissions yet (`docs/todo.md` of leyyo/common-mono): run it only behind the gateway or on a
developer machine.

## Tests

The tests run on the test kit (`@leyyo/test`) with SQLite in memory and the memory broker, and
draw their bikes, orders and staff from Velo, the made-up bicycle shop of `@leyyo/test-velo`
([Velo is made up](https://github.com/leyyo-dev/test-mono/blob/main/docs/velo.md)): the events of
a bike published on the broker end up as its history, a second copy is kept once (by its event id, or by its key without one), a record created again
under the same id keeps both histories, the paging and
the filter follow `pag`, a protected value comes back as it was stored, and `HistoryRemote` reads
the history through the contract (`remote: true`). `test/postgres.test.ts` runs the same store on
PostgreSQL when `SQL_POSTGRES_*` are set (CONTRIBUTING).

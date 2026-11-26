# Use cases

The reasons behind features, written down when they were decided, so the examples, the tutorials
and the getting-started guide (Phase 6 of leyyo/common-mono `todo.md`) can tell the story behind
each API. One section per feature: the situation, what NestJS does, what Leyyo offers, what it
brings and why it is shaped this way. The examples come from Velo, a made-up bicycle shop chain
([Velo is made up](https://github.com/leyyo-dev/test-mono/blob/main/docs/velo.md)).

## What happened to a record, when, and by whom (2026-11-20)

**Situation.** A customer of Velo calls: the e-bike she reserved at the København branch shows as sold.
The branch manager wants to know who changed its status, when, from what, and whether a job or a
person did it; a week later the auditors ask the same about every price change of the catalog.
The bike's record holds only its current state.

**In NestJS.** Nothing built in. A team adds an audit table by hand, writes to it from every
service method that changes a record (and forgets some), or installs a TypeORM subscriber that
sees only what goes through TypeORM. The audit lives in each service's own database, in its own
shape, and nothing ties a row to the request that made it.

**What Leyyo offers.** leyyo/entity-mono already writes a lifecycle event for every write of a
record to its outbox, in the transaction of the write, with the time, the caller
(`{ user, client, actor, kind, source }`), whether the system wrote it, and the `@InHistory` fields before and
after. The history service listens to them for the entities it is given and keeps them; any
service reads them through the contract:

```bash
HISTORY_ENTITIES=velo.catalog.Bike;velo.orders.Order
```

```ts
const { items } = await history.record({
  entity: 'velo.catalog.Bike',
  recordId: 'bike-1',
  limit: 20,
  offset: 0,
});
// [{ event: 'record-updated', revision: 2, at: '2026-11-20T09:02:00.000Z',
//    by: ['velo-backoffice', 'defne-yildirim'], isSystem: false,
//    fields: ['status'], values: { status: { before: 'in-stock', after: 'sold' } } }, ...]
```

```text
POST /history-service/histories/filter?limit=20
{ "where": [{ "name": "entity", "op": "eq", "values": ["velo.catalog.Bike"] },
            { "name": "event", "op": "eq", "values": ["record-updated"] },
            { "name": "at", "op": "gte", "values": ["2026-11-01T00:00:00Z"] }] }
```

**What it brings.**

- Every write is in the history, also those of jobs, cascades and the trash purge, because the
  event is written with the record, not by the code around it.
- One place and one shape for the history of every entity of every service, read through one
  contract (`HistoryRemote`) or by a front end with the shapes of `@leyyo/history-types`.
- Every entry carries the correlation id of the request that wrote it (`correlationId`), and the
  filter finds all entries of one request (`correlationId` with `eq` or `in`): an entry leads to
  the logs and traces of that request, a request to every record it changed.
- A personal value (`@Pii`, `@Encrypted`) stays protected in the history too: it is kept as the
  payload entity-mono wrote, never in clear.

**Why it is shaped this way.** Keeping the history is not entity-mono's job (the user,
2026-11-18): a service of its own keeps the writes fast and lets the history grow apart from the
records. The broker delivers at least once, so an entry is unique by the id of its event and a
second copy is dropped; the id, not the record and its revision, because a record removed and
created again under the same id starts at revision 1 again and must keep the history of both; entries are read by their time and revision, so the order of
arrival does not matter. The store is plain SQL with migrations, so the table is the same on
PostgreSQL in production and SQLite in the tests, and the filter checks every name and operator
against an allow list before anything reaches a statement.

**history-u5**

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
  payload entity-mono wrote, never in clear; only a caller with `history:read-protected` reads it
  in clear (below).

**Why it is shaped this way.** Keeping the history is not entity-mono's job (the user,
2026-11-18): a service of its own keeps the writes fast and lets the history grow apart from the
records. The broker delivers at least once, so an entry is unique by the id of its event and a
second copy is dropped; the id, not the record and its revision, because a record removed and
created again under the same id starts at revision 1 again and must keep the history of both; entries are read by their time and revision, so the order of
arrival does not matter. The store is plain SQL with migrations, so the table is the same on
PostgreSQL in production and SQLite in the tests, and the filter checks every name and operator
against an allow list before anything reaches a statement.

**history-u5**

## Who may read the history, and its personal values (2026-12-18)

**Situation.** The history of Velo's orders holds the customer's email and phone (`@Pii`). The
branch staff must see who changed an order and when; only the data protection officer, answering
a customer's request for their data, must see the email as it was before a change. Until now the
history service answered anyone who reached it, and nobody could read a personal value in clear.

**In NestJS.** A guard with a permission decorator on the controller (`@UseGuards(...)`,
`@Permissions('history:read')`) written by the team, and for the personal values code that
decrypts them with a key the audit service must somehow share with every writer.

**What Leyyo offers.** The routes of `HistoryApi` need an authenticated caller with
`history:read` (`@Authenticate`, `@LoadPermissions`, `@HasPermission('this:read')` of
`@leyyo/security`; the application's security provider loads the grants from IAM). A caller that
also holds `history:read-protected` gets the protected values in clear, opened with the key ring
of `@leyyo/protect` under the purposes entity-mono protected them with:

```json
{
  "email": {
    "before": "defne@velo.example",
    "after": "defne.y@velo.example",
    "isProtected": true,
    "isRevealed": true
  }
}
```

**What it brings.**

- The history is closed by default: a caller without `history:read` gets a 403 on both routes
  (history-t47).
- Reading a personal value in clear is its own permission, given to few; everyone else gets the
  payload with `isProtected` (history-t18, history-t48).
- A payload the ring cannot open (another ring, a revoked key, another tenant's purposes) stays as
  it came, and the read goes on (history-t49).

**Why it is shaped this way.** The purposes carry the entity, the field and every isolation value,
so a payload copied into another tenant's record never opens there. The service never imports
`@leyyo/protect` itself: it finds `dataProtection` of the process, so a deployment without the key
store of the writers starts as before and answers the payloads.

**history-u56**

## Following the entities the hub names (2026-12-18)

**Situation.** Velo adds a rental service with its `velo.rental.Contract` entity. Its history must
be kept from its first record, without editing `HISTORY_ENTITIES` and redeploying the history
service each time a service adds an entity.

**In NestJS.** The audit consumer's topic list is code or configuration; a new entity is a change
and a deploy of the audit service.

**What Leyyo offers.** The history service has an area `history` on the hub of `@leyyo/core`: at
start it asks the central application for the entities (`history.entities`), and when one appears
(`history.entity-appeared`, `{ "entity": "velo.rental.Contract" }`) every pod subscribes to its
five record topics at once, in the same consumer group, from the oldest message the broker keeps.
`HISTORY_ENTITIES` stays for the entities that are always followed, or a service without a hub.

**What it brings.**

- A new entity is followed without a deploy, with the events written before it appeared, as far as
  the broker keeps them (history-t51, history-t52).
- Data of another shape, or an FQN whose topics a broker would refuse, is logged and skipped; the
  entities followed before stay (history-t53).

**Why it is shaped this way.** The answer at start is the whole list, so a pod that starts late
misses nothing; the change is one entity, so a broadcast never carries the whole list again.
Subscribing again in the same group keeps the offsets of the topics already followed, so nothing
is read twice and nothing is lost between the two subscriptions.

**history-u57**

## One way to open a history value (2026-12-23)

**Situation.** A history value is protected with a chain of purposes (`entity`, `history`, the
FQN, the field, the isolation values). A second, older way to open a value would keep a purpose
alive that a record payload of an entity named `history.<FQN>` once shared.

**What Leyyo offers.** The reveal of `@leyyo/history-reader` opens a protected value with the chain only. Every other
payload stays as it came, marked `isProtected`, and the read goes on.

**What it brings.**

- A payload moved in from a record, or made with one dotted purpose, is never shown in clear
  (history-t59).
- One rule for the writer (leyyo/entity-mono) and the reader.

**history-u62** history-t59

## The history in an application of your own, without the service and without a broker (2026-12-23)

**Situation.** A small product is one application on one PostgreSQL database. It wants to answer
"what happened to this order" but has no broker, and running a second service with a consumer
only for that is more than it needs. Before, it wrote the handler, the table and the route by
hand, and got the permissions and the protected values wrong in its own way.

**In NestJS.** Nothing built in, with or without a broker: the audit table, the subscriber that
fills it and the controller that reads it are the team's own code in every application.

**What Leyyo offers.** The store and the reader of the history service as packages. The
application attaches them at startup, next to its SQL connection:

```ts
HistoryStore.create().configure({ sql: 'main' }).attach();
EntityOutbox.create()
  .configure({ handlers: [new HistoryRecorder()] })
  .attach();
HistoryReader.create().configure({ reveal: 'required' }).routes().attach();
```

The relay of the entity outbox hands every record event to the recorder in the process; the store
makes its table with the schema step `history` (`leyyo run core.schema`); the reader answers
`HistoryApi` on the application's own server, or code in the process through
`@Inject(HistoryReader)`.

**What it brings.**

- No service and no broker: the events are kept in the database the records are in (history-t77,
  history-t78); on PostgreSQL as in the tests (history-t82).
- Each event is kept under the id of its outbox row, as with a broker (2026-12-23, entity-1014):
  a bike removed and bought back under its old id keeps the history of both lives, not only the
  first `record-created` (history-t89).
- The same table as the service's, so a product that grows into the service keeps its data
  (history-t79).
- The routes are never open: an authenticated caller with `history:read`, and
  `history:read-protected` for protected values in clear; without a security provider the
  application does not start (history-t83, history-t84).
- Pages by the `pag` rule on the routes and in the process: `{ items, pagination }`, `limit` and
  `offset` corrected into range (history-t84, history-t86).
- A setup that misses something says so at the start, with what to attach: the store
  (history-t76), its table (history-t80), the reader and the key ring of protected values
  (history-t85).

**Why it is shaped this way.** One implementation: the service is an application over the same
two packages, so a fix reaches both ways of keeping the history. Importing the reader opens no
route; the application asks for them (history-t86). How protected values are treated is a
required choice (`required`, `when-ready`, `off`), because a default would either stop a start
nobody expected or answer payloads nobody noticed.

**history-u88** history-t76 history-t77 history-t78 history-t79 history-t80 history-t81
history-t82 history-t83 history-t84 history-t85 history-t86 history-t87 history-t89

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
                                ░██
░██░████░███████ ░██████  ░████████ ░███████ ░██░████
░███   ░██    ░██     ░██░██    ░██░██    ░██░███
░██    ░█████████░███████░██    ░██░█████████░██
░██    ░██      ░██   ░██░██   ░███░██       ░██
░██     ░███████ ░█████░██░█████░██ ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 history
🟩 reader
🟩 audit
🟩 experimental

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: experimental — 0.x, no stability promise yet.

# @leyyo/history-reader

The read side of the history of records as a library: the history of a record and the filtered
list from the table of `@leyyo/history-store`, protected values in clear for the callers allowed
to see them, and the routes of `HistoryApi` (`@leyyo/history-contracts`) on the application's own
server. With `@leyyo/history-store` an application reads its history without the history service;
the service of leyyo/history-mono is an application over the same packages.

```bash
npm install @leyyo/history-reader @leyyo/history-store @leyyo/history-contracts @leyyo/history-types \
  @leyyo/security @leyyo/server
```

## Setup

At startup, before `lifecycle.start()`, after the store; only the application attaches:

```ts
import { HistoryReader } from '@leyyo/history-reader';
import { HistoryStore } from '@leyyo/history-store';

HistoryStore.create().configure({ sql: 'main' }).attach();

// Reads in the process only:
HistoryReader.create().configure({ reveal: 'off' }).attach();
// Or with the routes of HistoryApi on the application's server:
HistoryReader.create().configure({ reveal: 'required' }).routes().attach();
```

`reveal` is required: it says what happens to protected values (`@Pii`, `@Encrypted` fields of
`@InHistory`, kept as payloads of `@leyyo/protect`).

| `reveal`     | Protected values                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| `required`   | in clear for a caller with `history:read-protected`; the start stops without a key ring of `@leyyo/protect` |
| `when-ready` | in clear for that caller when a key ring is there; the payloads as they were kept when it is not            |
| `off`        | never opened; the payloads as they were kept, marked `isProtected`                                          |

An application that loads the package without attaching the reader does not start
(`leyyo.history.reader.not-attached`, history-t85).

## The routes are never open

`.routes()` serves, under the context path of the application:

```text
GET  /histories/{entity}/{recordId}?isolation=&limit=&offset=   the history of a record, newest first
POST /histories/filter?limit=&offset=                            entries that match a filter request
```

- The caller must be authenticated and hold `history:read` (`@Authenticate`, `@LoadPermissions`,
  `read` on the resource `history`, of `@leyyo/security`); a caller without it is refused with
  a 403 (history-t84). `glo:read` reads too, by the default of the provider. The names are the same in
  every application and cannot be changed or switched off.
- **The application attaches the security provider of its IAM** (`JwtSecurityProvider` of
  `@leyyo/security-jwt`, `PlainSecurityProvider`, or its own). Without one the application does
  not start: `leyyo.security.provider.none`, whose message says what to attach (history-t83).
- Without `.routes()` no route exists: importing the package opens nothing (history-t86).
  `historyRoutes.controller` is the controller class once the routes were asked for.
- Services that read the history of another application use `HistoryRemote` of
  `@leyyo/history-contracts`, as they do with the history service.

## Protected values

A caller that also holds `history:read-protected` gets each protected value in clear, marked
`isRevealed`; every other caller, and code outside a call, gets the payload, marked `isProtected`.

- **The application attaches the key ring**: it imports `@leyyo/protect` and attaches the key
  store the services that wrote the values protect with (`ProtectEntity` of
  `@leyyo/protect-entity`, or `@leyyo/protect-sql`, with their `PROTECT_MASTER_KEYS`). The reader
  finds the ring of the process and does not import `@leyyo/protect` itself (history-t86 runs
  without the package).
- With `reveal: 'required'` a process without a key ring does not start:
  `leyyo.history.reader.no-key-ring`, whose message says what to attach (history-t85).
- The purposes are the ones `@leyyo/entity` protects with: `entity`, `history`, the FQN, the
  field, then one per isolation value. A payload the ring cannot open, or one of other purposes,
  stays as it came and the read goes on.

## Reading in the process

```ts
@Injectable()
class OrderTimeline {
  @Inject(HistoryReader)
  private accessor _history!: HistoryReader;

  of(orderId: string): Promise<HttpList<HistoryEntry>> {
    return this._history.record({ entity: 'velo.orders.Order', recordId: orderId, limit: 50 });
  }
}
```

| Method          | What it answers                                                                                  |
| --------------- | ------------------------------------------------------------------------------------------------ |
| `record(query)` | the history of one record in its isolation, the newest first: `entity`, `recordId`, `isolation?` |
| `filter(input)` | the entries that match `query`, `where` and `orderBy` of a filter request                        |

Both answer `{ items, pagination }` with `limit`, `offset` and `total`. `limit` (1 to 100, 20
without one) and `offset` are corrected into range, never refused, in the process as on the
routes (history-t86). The filter takes the fields `entity`, `recordId`, `event`, `byUser`, `at`,
`isSystem`, `correlationId` and `isolation`; another field or an operator a field does not take
is a `BadRequestError`. A record id with entries in several isolations needs `isolation`.

The permission `history:read` guards the routes, not these methods: code that calls the reader
in the process decides itself who may ask. Protected values follow the caller of the running
call either way.

## Tests

SQLite in memory with the test kit (`@leyyo/test`) and `TestSecurityProvider` of
`@leyyo/security/testing`, as an application without the history service and without a broker.

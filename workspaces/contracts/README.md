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

                                ░██                               ░██
                                ░██                               ░██
 ░███████  ░███████ ░████████░████████░██░████░██████  ░███████░████████░███████
░██    ░██░██    ░██░██    ░██  ░██   ░███         ░██░██    ░██  ░██  ░██
░██       ░██    ░██░██    ░██  ░██   ░██     ░███████░██         ░██   ░███████
░██    ░██░██    ░██░██    ░██  ░██   ░██    ░██   ░██░██    ░██  ░██         ░██
 ░███████  ░███████ ░██    ░██   ░████░██     ░█████░██░███████    ░████░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 history
🟩 contracts
🟩 stable

🟦 typescript

🟥 x-be-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/history-contracts

The contract of the history service, `HistoryApi` of `@leyyo/common-http`, and its remote
`HistoryRemote` of `@leyyo/http`, for the services that read the history of records. The
service serves the same class, so the remote and the server cannot drift apart.

| Route                                                          | What it answers                                            |
| -------------------------------------------------------------- | ---------------------------------------------------------- |
| `GET /histories/{entity}/{recordId}?isolation=&limit=&offset=` | the history of one record in its isolation, newest first   |
| `POST /histories/filter?limit=&offset=`                        | the entries that match a `FilterRequest` (`HistoryFilter`) |

Both answer `{ items, pagination: { limit, offset, total } }` (`HttpList` of `HistoryEntryDto`).
`limit` is 20 by default, 1 to 100, and `offset` 0 or more; a value out of range is corrected,
never refused (`pag`; history-t12).

Record ids may repeat across tenants, so the history of a record is read in its isolation:
`isolation` is the JSON text of the record's isolation values (`{"branch":"kadikoy"}`, `{}` for a
global entity), compared with the names sorted. Left out, a record id with entries in more than one
isolation is a 400 `BadRequestError` (`field: 'isolation'`), never the entries of several tenants;
a caller that names another isolation reads an empty history (history-t41).

The filter takes conditions on `entity`, `recordId`, `byUser` (texts: `eq`, `in`, `starts`,
`ends`, `contains`, the ranges, each with its `not-`; `null` and `not-null` on `byUser`), `event`
(`eq`, `not-eq`, `in`, `not-in` with values of `HistoryEvent`), `at` (ISO 8601 times: `eq`,
`not-eq`, `gt`, `gte`, `lt`, `lte`, `between`, `not-between`), `isSystem` (`true`, `false`,
`eq`, `not-eq`), `correlationId` (`eq`, `in`: the entries written by one request) and
`isolation` (`eq`, `in` with objects of the isolation values, `{}` for a global entity), joined
with AND; `query` looks in the entity, the record id, the event and the
user, case-insensitive; `orderBy` takes `at` and `revision`. Any other name, operator or value is
a 400 `BadRequestError`. Its message is the text of the class (`Bad Request`); its params say
what was refused: `field`, the path (`where.0.name`, `where.0.op`, `where.0.values`,
`orderBy.0.name`, `orderBy.0.direction`), and the refused `value` (or the `op` whose `values` did
not fit). The error's own message, in the service's `debug` log, names the problem and what
the field takes.

An entry (`HistoryEntryDto`) carries `correlationId`, the correlation id of the request that
wrote the record, when the event had one.

The service answers only an authenticated caller with `history:read` (else 401 or 403). A value of
a protected field (`HistoryValueDto`) is the `@leyyo/protect` payload with `isProtected`; a caller
that also holds `history:read-protected` gets it in clear, with `isRevealed`, when the service's
key ring opens it.

## Calling the service

```ts
import { Inject, Injectable } from '@leyyo/core';
import { HistoryRemote } from '@leyyo/history-contracts';

@Injectable()
export class BikeAudit {
  @Inject(HistoryRemote)
  private accessor _history!: HistoryRemote;

  async lastChanges(bikeId: string) {
    return this._history.record({
      entity: 'velo.catalog.Bike',
      recordId: bikeId,
      isolation: JSON.stringify({ branch: 'kadikoy' }), // the record's isolation values
      limit: 5,
      offset: 0,
    });
  }
}
```

The application attaches a provider of the `http-client` area (`@leyyo/http-axios`, ...), and the
remote reads its address from `HistoryRemoteConfig`, an on-demand section: only a service that
uses the remote sets it.

| Key                       | Default    | What it is                                                                                |
| ------------------------- | ---------- | ----------------------------------------------------------------------------------------- |
| `HISTORY_REMOTE_BASE_URL` | (required) | the history service with its context path (`http://history-service:7252/history-service`) |

Each call waits at most 5 seconds.

The package registers the literals of `@leyyo/history-types` (`leyyo.history.HistoryEvent`),
which has no `@leyyo/core` of its own.

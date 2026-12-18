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
░████████░██    ░██░████████  ░███████  ░███████
   ░██   ░██    ░██░██    ░██░██    ░██░██
   ░██   ░██    ░██░██    ░██░█████████ ░███████
   ░██   ░██   ░███░███   ░██░██              ░██
    ░████ ░█████░██░██░█████  ░███████  ░███████
                ░██░██
          ░███████ ░██
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 history
🟩 types
🟩 stable

🟦 typescript

🟥 x-js-component
🟥 x-mr-child

Stability: stable — follows semantic versioning from 1.0.

# @leyyo/history-types

The types of the history API of leyyo/history-mono, for Node.js and front ends alike: the entries
the history service answers and the record events they are made of. Types and literal lists only,
with no runtime dependency, so an Angular application takes the shapes of the API from here
instead of writing them again (`web.1.2`).

```ts
import { HistoryEventItems, type HistoryEntry, type HistoryList } from '@leyyo/history-types';
```

| Name                                | What it is                                                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `HistoryEvent`, `HistoryEventItems` | `record-created`, `record-updated`, `record-trashed`, `record-recovered`, `record-removed`                                                      |
| `HistoryEntry`                      | one entry: `id`, `entity`, `recordId`, `event`, `revision`, `at`, `by`, `isSystem`, `isolation`, `trashId`, `fields`, `values`, `correlationId` |
| `HistoryValue`                      | an `@InHistory` field: `before`, `after`, `isProtected`, `isRevealed`                                                                           |
| `HistoryList`                       | the answer of the routes, `{ items, pagination }` (`ListResponse` of `@leyyo/entity-types`)                                                     |

- `by` is the `SysUser` of `@leyyo/entity-types`, ids: `{ user, client, actor, kind, source }`,
  each part left out when empty; `{}` when nothing was known (a job without a caller).
- `at` is ISO 8601 in UTC.
- A value with `isProtected` is a payload of `@leyyo/protect` as entity-mono wrote it (history-t18),
  unless `isRevealed`: then `before` and `after` are in clear, for a caller with
  `history:read-protected` whose service's key ring opened them (history-t48).
- The en texts of `HistoryEvent` are in `src/assets/i18n/en.json` (`leyyo.history.HistoryEvent`).

It is environment-agnostic (`x-js-component`) because front ends show the history of a record and
need these shapes; it has no code that runs (`mon.2.1`).

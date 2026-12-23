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

░█████████████  ░███████ ░████████  ░███████
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██░██    ░██░██    ░██░██    ░██
░██   ░██   ░██ ░███████ ░██    ░██ ░███████
```
<!-- banner:end -->
<!-- prettier-ignore-end -->

🟩 leyyo
🟩 monorepo

🟦 typescript

🟥 x-monorepo

# @leyyo/history-mono

The history of records. leyyo/entity-mono writes a lifecycle event to its outbox for every write
of a record (created, updated, trashed, recovered, removed) and its relay publishes them; the
history is kept append-only, so anyone allowed can ask what happened to a record, when, by whom,
and which `@InHistory` fields changed from what to what. There are two ways to keep it: the
history service, which listens to the events on a broker, or the same store and reader attached
to an application of your own, with no service and no broker
([`@leyyo/history-store`](workspaces/store/README.md),
[`@leyyo/history-reader`](workspaces/reader/README.md)). The decisions are in `docs/design.md`.

Workspaces (each versions on its own):

| Workspace | Folder                 | Package                    | Type             | What it is                                                                            |
| --------- | ---------------------- | -------------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| types     | `workspaces/types`     | `@leyyo/history-types`     | `x-js-component` | the DTOs and literals of the API (`HistoryEntry`, `HistoryEvent`), for front ends too |
| contracts | `workspaces/contracts` | `@leyyo/history-contracts` | `x-be-component` | the contract `HistoryApi` and its remote `HistoryRemote`, for services that read      |
| store     | `workspaces/store`     | `@leyyo/history-store`     | `x-be-component` | the table `histories`, its schema step and the recorder of record events              |
| reader    | `workspaces/reader`    | `@leyyo/history-reader`    | `x-be-component` | the reads, protected values in clear, and the routes of `HistoryApi`, never open      |
| service   | `workspaces/service`   | `@leyyo/history-service`   | `x-bare-app`     | the application over both: the broker consumer, the retention purge (7252)            |

```text
GET  /history-service/histories/{entity}/{recordId}?limit=&offset=   the history of a record, newest first
POST /history-service/histories/filter?limit=&offset=                 entries that match a FilterRequest
```

## Commands

- `npm run check`: types, lint, format, unused code (knip) and tests; it must pass before a commit.
- `npm run fix`: formats and fixes what lint can.
- `leyyo start -w service`: the service with its `.env` (`workspaces/service/.env.example`).
- `leyyo commit "<message>"`, `leyyo publish`: the global leyyo CLI (`npm i -g @leyyo/cli-runner`).
- `leyyo generate <kind> <Name>` (`leyyo g`): new files of the leyyo kinds; `leyyo generate help`.

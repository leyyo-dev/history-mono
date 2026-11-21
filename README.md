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
history service listens to them and keeps them append-only, so anyone allowed can ask what
happened to a record, when, by whom, and which `@InHistory` fields changed from what to what.
The decisions are in `docs/design.md`.

Workspaces (each versions on its own):

| Workspace | Folder                 | Package                    | Type             | What it is                                                                            |
| --------- | ---------------------- | -------------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| types     | `workspaces/types`     | `@leyyo/history-types`     | `x-js-component` | the DTOs and literals of the API (`HistoryEntry`, `HistoryEvent`), for front ends too |
| contracts | `workspaces/contracts` | `@leyyo/history-contracts` | `x-be-component` | the contract `HistoryApi` and its remote `HistoryRemote`, for services that read      |
| service   | `workspaces/service`   | `@leyyo/history-service`   | `x-bare-app`     | the application: the consumer, the SQL store and the routes (7252)                    |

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

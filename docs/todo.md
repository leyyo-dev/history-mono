# To do

The open work of leyyo/history-mono; the decisions are in `design.md`.

## Later (design section 6)

- [1][low] Show **protected values** in clear to callers with a permission, through a key ring of
  `@leyyo/protect` (the purpose `entity.history.<FQN>.<field>` and one nested purpose per
  isolation value); until then they are answered as the payloads they came as.
- [2][low] Put **permissions on the routes** with `@leyyo/security`, once the service runs behind
  the gateway; today `HistoryApi` is open.
- [3][low] Add a **retention purge** (`HISTORY_RETENTION_DAYS`) as a scheduled job of
  `@leyyo/scheduler`: the only delete of the table, by `at`.
- [4][low] Take **the entities from the hub** instead of `HISTORY_ENTITIES`, subscribing to the
  topics of an entity when it appears.

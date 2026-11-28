# Contributing

A Leyyo monorepo (the leyyo `mon` rules). Its packages live in `workspaces/<folder>`; the root
`workspaces` field lists them in build order: `types`, `contracts`, `service`. The developer tools
(bump, commit, publish, banner, generate) come from the global leyyo CLI
(`npm i -g @leyyo/cli-runner`); nothing a CI runs needs it.

## Workspaces

- `workspaces/types` (`@leyyo/history-types`, `x-js-component`): types and literal lists only,
  environment-agnostic (`"types": []` in its tsconfig), without `@leyyo/core` and without a guard;
  front ends install it. Its literals are registered by `@leyyo/history-contracts`
  (`src/literals.ts`, the leyyo rule `lit.1.4`); their texts ship in its own `src/assets/i18n`.
- `workspaces/contracts` (`@leyyo/history-contracts`, `x-be-component`): the HTTP contract
  `HistoryApi` with its DTOs and its remote `HistoryRemote`; it depends only on `types` (`mon.3.2`).
- `workspaces/service` (`@leyyo/history-service`, `x-bare-app`, private): the application on
  `@leyyo/server`; it depends on `types` and `contracts` (`mon.3.5`).

There is no base package: the workspaces share no runtime code yet. Code two of them need goes
into a `workspaces/base` made then (`mon.3.11`), never copied.

## Dependencies

- `@leyyo/core` and the other `@leyyo` packages come from the registry; they are peer dependencies
  of the published packages, and dev dependencies for their own tests. The service has them in
  `dependencies`.
- Inside this repository packages resolve to their source through the `@leyyo/history-mono`
  condition (tsconfig `customConditions`, Vitest `resolve.conditions`), in builds to `dist/`.
  Every Leyyo monorepo has its own condition, so packages of another one resolve to their `dist/`.
- `@confluentinc/kafka-javascript` (under `@leyyo/broker-kafka`) builds a native module when it is
  installed; the root `allowScripts` lets it.

## Code

English, JSDoc on every export, `.ts` extensions in relative imports, `import type`, full
strictness, no `any`, standard TC39 decorators, `@leyyo/core` imported first. FQNs come from each
package's `src/namespace.ts` (`FQN.of('X')`): `leyyo.history` in `contracts`,
`leyyo.history.service` in `service`.

## Tests

- Vitest; tests live in each package's `test/` folder as `*.test.ts`, named by their id
  (`[history-t12] ...`, numbers from `commands/next-id.cjs` of leyyo/common-mono); the data comes from Velo, the made-up bicycle shop of `@leyyo/test-velo`
  ([Velo is made up](https://github.com/leyyo-dev/test-mono/blob/main/docs/velo.md)).
- The service is tested with the test kit (`@leyyo/test`): SQLite in memory and the memory
  broker, no port and no network.
- `workspaces/service/test/postgres.test.ts` runs the migrations and every statement of the store
  on PostgreSQL when its keys are set (`ly-postgres` of the leyyo catalog), in a schema of its own
  that it drops at the end; without them it is skipped:
  ```bash
  SQL_POSTGRES_HOST=127.0.0.1 SQL_POSTGRES_PORT=35432 SQL_POSTGRES_DATABASE=leyyo_test \
    SQL_POSTGRES_USER=leyyo SQL_POSTGRES_PASSWORD='Foobar123!!' npm test
  ```
- Test runs are quiet: test workers write nothing to stdout (`vitest.setup.ts`).

## Before committing

`npm run check` must pass. Packages version on their own: every commit raises the version of
each package it changes and leaves the others as they are. Stage the files (`git add`), then
`leyyo commit "<message>"` raises the build number of the changed packages when needed
(`leyyo bump minor -w <workspace>` and the like for a bigger step). The pre-commit hook
(`leyyo guard`) refuses a commit that leaves a changed package at its version in `HEAD` or moves
the version of a package that did not change.

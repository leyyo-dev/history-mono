import { attachGuard, DeveloperError, testResets } from '@leyyo/core';
import type { SqlBase } from '@leyyo/sql';
import type { HistoryTableSource } from './history-table-source.ts';

/** Where the history is kept and who makes its table. */
export interface HistoryStoreOptions {
  /**
   * The SQL connection of `@leyyo/sql` that holds the table `histories` (PostgreSQL, or SQLite in
   * tests): its name in `sqls` (`main`), or the connection itself (what its `.attach()` returned).
   * The name is looked up when the application starts, so the order of the setups does not matter.
   */
  readonly sql: string | SqlBase;
  /**
   * Who makes the table; `schema-step` when left out: the store makes it (the step `history` of
   * `leyyo run core.schema`, or the start where `SCHEMA_ON_START` says so). `migrations` for an
   * application whose own versioned migrations make it, as the history service does.
   */
  readonly table?: HistoryTableSource;
}

/** The store the application attached; a process keeps one history. */
class HistoryStoreAttachment {
  private _options: HistoryStoreOptions | undefined;

  /** What the application attached, or `undefined` before it did. */
  get options(): HistoryStoreOptions | undefined {
    return this._options;
  }

  /**
   * Takes the options of the one store of the process.
   * @throws {DeveloperError} `leyyo.history.store.attached` for a second store.
   */
  set(options: HistoryStoreOptions): void {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.history.store.attached',
        'A history store is attached already',
        {
          hint: 'A process keeps one history: the table histories of one SQL connection.',
          fix: 'Attach the history store once, at startup.',
        },
      );
    }
    this._options = options;
  }

  /** Forgets the attached store. Only for tests. */
  $testReset(): void {
    this._options = undefined;
  }
}

/**
 * The history store the application attached.
 * @internal
 */
export const historyStoreAttachment = new HistoryStoreAttachment();

/**
 * The setup of the history store: `HistoryStore.create().configure({ sql: 'main' }).attach()`,
 * called by the application at startup, before `lifecycle.start()`.
 */
export class HistoryStoreSetup {
  private _options: HistoryStoreOptions | undefined;

  private constructor() {
    // Created only through `HistoryStore.create()`.
  }

  /**
   * Starts a setup; `HistoryStore.create()` calls it.
   * @internal
   */
  static create(): HistoryStoreSetup {
    return new HistoryStoreSetup();
  }

  /**
   * Names the SQL connection and who makes the table.
   * @throws {DeveloperError} `leyyo.history.store.configured` when called twice.
   */
  configure(options: HistoryStoreOptions): this {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.history.store.configured',
        'The history store is configured already',
        { fix: 'Call configure once per setup.' },
      );
    }
    this._options = options;
    return this;
  }

  /**
   * Makes it the history store of the process; the connection is resolved and the table made or
   * checked when the application starts.
   * @throws {DeveloperError} `leyyo.history.store.not-configured` without `configure`;
   * `leyyo.history.store.attached` for a second store; `leyyo.core.pool.attach-from-package` when
   * another package attaches it (only the application does).
   */
  attach(): void {
    const options = this._options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.history.store.not-configured',
        'The history store names no SQL connection',
        { fix: "HistoryStore.create().configure({ sql: 'main' }).attach()" },
      );
    }
    attachGuard.check({ kind: 'history store', name: 'main', owner: '@leyyo/history-store' });
    historyStoreAttachment.set(options);
  }
}

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.history.store.attachment', () => {
  historyStoreAttachment.$testReset();
});

import { DeveloperError, testResets } from '@leyyo/core';
import type { HistoryRevealMode } from './history-reveal-mode.ts';

/** How the history is read. */
export interface HistoryReaderOptions {
  /**
   * What happens to protected values (`@Pii`, `@Encrypted` fields of `@InHistory`); required, so
   * an application says it knowingly:
   *
   * - `required`: opened for a caller with `history:read-protected`; the start stops when the
   *   process has no key ring of `@leyyo/protect` (`leyyo.history.reader.no-key-ring`);
   * - `when-ready`: opened when a key ring is there, kept as payloads when it is not;
   * - `off`: never opened; the payloads are answered as they were kept.
   */
  readonly reveal: HistoryRevealMode;
}

/** The reader the application attached; a process reads one history. */
class HistoryReaderAttachment {
  private _options: HistoryReaderOptions | undefined;
  private _hasRoutes = false;

  /** What the application attached, or `undefined` before it did. */
  get options(): HistoryReaderOptions | undefined {
    return this._options;
  }

  /** Whether the application asked for the routes of `HistoryApi`. */
  get hasRoutes(): boolean {
    return this._hasRoutes;
  }

  /**
   * Takes the options of the one reader of the process.
   * @throws {DeveloperError} `leyyo.history.reader.attached` for a second reader.
   */
  set(options: HistoryReaderOptions, hasRoutes: boolean): void {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.history.reader.attached',
        'A history reader is attached already',
        {
          hint: 'A process reads one history, the one of its history store.',
          fix: 'Attach the history reader once, at startup.',
        },
      );
    }
    this._options = options;
    this._hasRoutes = hasRoutes;
  }

  /** Forgets the attached reader. Only for tests. */
  $testReset(): void {
    this._options = undefined;
    this._hasRoutes = false;
  }
}

/**
 * The history reader the application attached.
 * @internal
 */
export const historyReaderAttachment = new HistoryReaderAttachment();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.history.reader.attachment', () => {
  historyReaderAttachment.$testReset();
});

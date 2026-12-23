import { attachGuard, DeveloperError } from '@leyyo/core';
import type { HistoryReader } from './history-reader.ts';
import { historyReaderAttachment, type HistoryReaderOptions } from './history-reader-attachment.ts';
import { historyRoutes } from './history-routes.ts';

/**
 * The setup of the history reader, called by the application at startup, before
 * `lifecycle.start()`:
 *
 * ```ts
 * HistoryReader.create().configure({ reveal: 'required' }).attach(); // read in the process
 * HistoryReader.create().configure({ reveal: 'off' }).routes().attach(); // and serve HistoryApi
 * ```
 */
export class HistoryReaderSetup {
  private _options: HistoryReaderOptions | undefined;
  private _hasRoutes = false;

  private constructor(private readonly _reader: abstract new () => HistoryReader) {}

  /**
   * Starts a setup; `HistoryReader.create()` calls it with its own class.
   * @internal
   */
  static create(reader: abstract new () => HistoryReader): HistoryReaderSetup {
    return new HistoryReaderSetup(reader);
  }

  /**
   * Says how protected values are treated.
   * @throws {DeveloperError} `leyyo.history.reader.configured` when called twice.
   */
  configure(options: HistoryReaderOptions): this {
    if (this._options !== undefined) {
      throw new DeveloperError(
        'leyyo.history.reader.configured',
        'The history reader is configured already',
        { fix: 'Call configure once per setup.' },
      );
    }
    this._options = options;
    return this;
  }

  /**
   * Serves `HistoryApi` on the application's own HTTP server, under its context path:
   * `GET /histories/:entity/:recordId` and `POST /histories/filter`, to an authenticated caller
   * with the permission `history:read` (`history:read-protected` too, to see protected values in
   * clear). They are never open: the application attaches the security provider of its IAM
   * (`@leyyo/security`), and without one the start stops (`leyyo.security.provider.none`).
   */
  routes(): this {
    this._hasRoutes = true;
    return this;
  }

  /**
   * Makes it the history reader of the process, and its routes when they were asked for.
   * @throws {DeveloperError} `leyyo.history.reader.not-configured` without `configure`;
   * `leyyo.history.reader.attached` for a second reader; `leyyo.core.pool.attach-from-package`
   * when another package attaches it (only the application does).
   */
  attach(): void {
    const options = this._options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.history.reader.not-configured',
        'The history reader does not say how protected values are treated',
        { fix: "HistoryReader.create().configure({ reveal: 'required' }).attach()" },
      );
    }
    attachGuard.check({ kind: 'history reader', name: 'main', owner: '@leyyo/history-reader' });
    historyReaderAttachment.set(options, this._hasRoutes);
    if (this._hasRoutes) {
      historyRoutes.mount(this._reader);
    }
  }
}

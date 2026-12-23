import { Fqn, Inject, type AnyClass } from '@leyyo/core';
import type { HttpList } from '@leyyo/common-http';
import { HistoryApi, type HistoryFilter, type HistoryRecordQuery } from '@leyyo/history-contracts';
import type { HistoryEntry } from '@leyyo/history-types';
import { Authenticate, HasPermission, LoadPermissions, Resource } from '@leyyo/security';
import { HISTORY_RESOURCE } from './history-reveal.ts';
import { Controller } from '@leyyo/server';
import type { HistoryReader } from './history-reader.ts';

/** The action that reads the history: on the resource `history`, the permission `history:read`. */
export const HISTORY_READ_ACTION = 'read';

/**
 * The routes of `HistoryApi` (`GET /histories/:entity/:recordId`, `POST /histories/filter`) on the
 * application's own HTTP server. The controller class is made when the setup asks for it
 * (`HistoryReader.create().configure(...).routes().attach()`), so importing the package opens no
 * route; once made it stays for the process.
 */
class HistoryRoutes {
  private _controller: AnyClass | undefined;

  /** The controller class, once the routes were asked for; for `httpServer.mount({ controllers })`. */
  get controller(): AnyClass | undefined {
    return this._controller;
  }

  /**
   * Makes the controller, once; `HttpServerHost` of `@leyyo/server` mounts it with the
   * application's other controllers, under its context path.
   * @param reader The reader class the controller reads through, its key in the container.
   */
  mount(reader: abstract new () => HistoryReader): AnyClass {
    this._controller ??= this._make(reader);
    return this._controller;
  }

  /**
   * Serves `HistoryApi` from the reader, to an authenticated caller with `read` on the resource
   * `history` (`history:read`, or `glo:read` by the default of the provider): the same name in
   * every application, and in the history service, whose project group is `history`, what its
   * `this:read` was. The security provider the application attaches verifies the caller (`@Authenticate`, its default
   * schemes) and loads its grants (`@LoadPermissions`). The routes are never open: without a
   * security provider `@leyyo/security` stops the start (`leyyo.security.provider.none`).
   */
  private _make(reader: abstract new () => HistoryReader): AnyClass {
    @Fqn('leyyo.history.reader.HistoryController')
    @Controller()
    @Authenticate()
    @LoadPermissions()
    @Resource(HISTORY_RESOURCE)
    @HasPermission(HISTORY_READ_ACTION)
    class HistoryController extends HistoryApi {
      /** The reader, from the container: resolved at its first read, replaced by a test's override. */
      @Inject(reader)
      private accessor _reader!: HistoryReader;

      /** The history of one record, the newest first, cut to the page. */
      override record(input: HistoryRecordQuery): Promise<HttpList<HistoryEntry>> {
        return this._reader.record(input);
      }

      /**
       * The entries that match the filter, cut to the page; `BadRequestError` for a field, an
       * operator or values the list does not take.
       */
      override filter(input: HistoryFilter): Promise<HttpList<HistoryEntry>> {
        return this._reader.filter(input);
      }
    }
    return HistoryController;
  }
}

/** The routes of the history on the application's server. */
export const historyRoutes = new HistoryRoutes();

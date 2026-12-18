import { Fqn, Inject } from '@leyyo/core';
import { HttpList } from '@leyyo/common-http';
import { HistoryApi, type HistoryFilter, type HistoryRecordQuery } from '@leyyo/history-contracts';
import type { HistoryEntry } from '@leyyo/history-types';
import { Authenticate, HasPermission, LoadPermissions } from '@leyyo/security';
import { Controller } from '@leyyo/server';
import { HistoryReveal } from './history-reveal.service.ts';
import { HistoryStore } from './history-store.service.ts';

/** The permission that reads the history: `history:read` (`this:` is the project group). */
const READ_PERMISSION = 'this:read';

/**
 * Serves `HistoryApi` from the store, to an authenticated caller with `history:read` (history-2):
 * the security provider the application attaches verifies the caller (`@Authenticate`, its default
 * schemes) and loads its grants from IAM (`@LoadPermissions`). Protected values are shown in clear
 * only to a caller with `history:read-protected` too (`HistoryReveal`, history-1).
 */
@Fqn('leyyo.history.service.HistoryController')
@Controller()
@Authenticate()
@LoadPermissions()
@HasPermission(READ_PERMISSION)
export class HistoryController extends HistoryApi {
  /** The history, from the container: resolved at its first read, replaced by a test's override. */
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;
  @Inject(HistoryReveal)
  private accessor _reveal!: HistoryReveal;

  /** The history of one record, the newest first, cut to the page. */
  override async record(input: HistoryRecordQuery): Promise<HttpList<HistoryEntry>> {
    return this._revealed(
      await this._store.ofRecord(input.entity, input.recordId, input, input.isolation),
    );
  }

  /**
   * The entries that match the filter, cut to the page; `BadRequestError` for a field, an operator
   * or values the list does not take.
   */
  override async filter(input: HistoryFilter): Promise<HttpList<HistoryEntry>> {
    return this._revealed(await Promise.try(() => this._store.find(input)));
  }

  /** The list with the protected values the caller may see in clear. */
  private _revealed(list: HttpList<HistoryEntry>): HttpList<HistoryEntry> {
    return HttpList.of(this._reveal.reveal(list.items), list.pagination);
  }
}

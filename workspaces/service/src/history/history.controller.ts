import { Fqn, Inject } from '@leyyo/core';
import type { HttpList } from '@leyyo/common-http';
import { HistoryApi, type HistoryFilter, type HistoryRecordQuery } from '@leyyo/history-contracts';
import type { HistoryEntry } from '@leyyo/history-types';
import { Controller } from '@leyyo/server';
import { HistoryStore } from './history-store.service.ts';

/** Serves `HistoryApi` from the store. */
@Fqn('leyyo.history.service.HistoryController')
@Controller()
export class HistoryController extends HistoryApi {
  /** The history, from the container: resolved at its first read, replaced by a test's override. */
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;

  /** The history of one record, the newest first, cut to the page. */
  override record(input: HistoryRecordQuery): Promise<HttpList<HistoryEntry>> {
    return this._store.ofRecord(input.entity, input.recordId, input, input.isolation);
  }

  /**
   * The entries that match the filter, cut to the page; `BadRequestError` for a field, an operator
   * or values the list does not take.
   */
  override filter(input: HistoryFilter): Promise<HttpList<HistoryEntry>> {
    return Promise.try(() => this._store.find(input));
  }
}

import { DeveloperError, Inject, Injectable, OnVerify } from '@leyyo/core';
import { HttpList, PAGE_LIMITS } from '@leyyo/common-http';
import { HistoryStore, type HistoryFilterInput, type HistoryPage } from '@leyyo/history-store';
import type { HistoryEntry } from '@leyyo/history-types';
import { historyReaderAttachment } from './history-reader-attachment.ts';
import { HistoryReaderSetup } from './history-reader-setup.ts';
import { HistoryReveal } from './history-reveal.ts';

/** The page of a read; what is left out or out of range is corrected (`pag.2.7`). */
export interface HistoryPageRead {
  /** The number of entries, 1 to 100; 20 when left out. */
  readonly limit?: number | undefined;
  /** The number of entries to skip; 0 when left out. */
  readonly offset?: number | undefined;
}

/** The record whose history is read, and the page of it. */
export interface HistoryRecordRead extends HistoryPageRead {
  /** The FQN of the record's entity (`velo.catalog.Bike`). */
  readonly entity: string;
  /** The id of the record. */
  readonly recordId: string;
  /**
   * The isolation of the record: the JSON text of its isolation values (`{"branch":"kadikoy"}`),
   * `{}` for a global entity. Left out, the record id must have entries in one isolation only.
   */
  readonly isolation?: string | undefined;
}

/** The entries to find: the search, the conditions and the sort of `pag`, and the page. */
export interface HistoryFilterRead extends HistoryFilterInput, HistoryPageRead {}

/**
 * Reads the history the store keeps, for code in the process and for the routes alike: the
 * history of a record and the filtered list, each a page `{ items, pagination }` (`limit` and
 * `offset` corrected into range, never refused), with the protected values opened for the caller
 * of the running call when the setup says so and the caller holds `history:read-protected`. An
 * application reads it from the container (`@Inject(HistoryReader)`).
 */
@Injectable()
export class HistoryReader {
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;
  @Inject(HistoryReveal)
  private accessor _reveal!: HistoryReveal;

  /** Starts the setup of the history reader of the process. */
  static create(): HistoryReaderSetup {
    return HistoryReaderSetup.create(HistoryReader);
  }

  /** Whether the application attached the history reader. */
  static get isAttached(): boolean {
    return historyReaderAttachment.options !== undefined;
  }

  /**
   * Checks at the start what the reader needs, once everything is attached.
   * @throws {DeveloperError} `leyyo.history.reader.not-attached` when the application attached no
   * reader; `leyyo.history.reader.no-key-ring` for `reveal: 'required'` without a key ring.
   */
  @OnVerify()
  verify(): void {
    const options = historyReaderAttachment.options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.history.reader.not-attached',
        'The history reader is loaded, but the application attached none',
        {
          hint: 'The reader must be told how protected values are treated, and whether it serves the routes of HistoryApi; only the application attaches (a package never does).',
          fix: "Attach it at startup, before lifecycle.start(): HistoryReader.create().configure({ reveal: 'required' }).attach() of @leyyo/history-reader, with .routes() before attach() to serve GET /histories/:entity/:recordId and POST /histories/filter.",
        },
      );
    }
    if (options.reveal === 'required' && !this._reveal.hasKeyRing) {
      throw new DeveloperError(
        'leyyo.history.reader.no-key-ring',
        'The history reader opens protected values (reveal: required), but the process has no key ring of @leyyo/protect',
        {
          reveal: options.reveal,
          hint: 'Protected values of the history (@Pii, @Encrypted fields of @InHistory) are payloads of @leyyo/protect; they open only with the key store the services that wrote them protect with.',
          fix: "Import @leyyo/protect and attach the writers' key store at startup: ProtectEntity.create().configure({ store: 'main' }).attach() of @leyyo/protect-entity (or @leyyo/protect-sql), with their PROTECT_MASTER_KEYS; or set reveal: 'off' to answer the payloads as they were kept.",
        },
      );
    }
  }

  /**
   * The history of one record in its isolation, the newest first, cut to the page.
   * @throws {BadRequestError} `field: 'isolation'` for an isolation that is not a JSON object of
   * texts, or for none when the record id has entries in more than one isolation.
   */
  async record(query: HistoryRecordRead): Promise<HttpList<HistoryEntry>> {
    return this._revealed(
      await this._store.ofRecord(query.entity, query.recordId, this._page(query), query.isolation),
    );
  }

  /**
   * The entries that match a filter, the newest first unless sorted, cut to the page.
   * @throws {BadRequestError} for a field, an operator, values or a direction the list does not take.
   */
  async filter(input: HistoryFilterRead = {}): Promise<HttpList<HistoryEntry>> {
    return this._revealed(
      await this._store.find({
        query: input.query,
        where: input.where,
        orderBy: input.orderBy,
        ...this._page(input),
      }),
    );
  }

  /** The list with the protected values the caller may see in clear. */
  private _revealed(list: HttpList<HistoryEntry>): HttpList<HistoryEntry> {
    return HttpList.of(this._reveal.reveal(list.items), list.pagination);
  }

  /**
   * The page of a read, corrected into range as the routes do (`pag.2.7`): `limit` 1 to 100, 20
   * without one; `offset` from 0.
   */
  private _page(paging: HistoryPageRead): HistoryPage {
    const whole = (value: number | undefined, fallback: number): number =>
      value === undefined || !Number.isFinite(value) ? fallback : Math.trunc(value);
    return {
      limit: Math.min(Math.max(whole(paging.limit, PAGE_LIMITS.default), 1), PAGE_LIMITS.max),
      offset: Math.min(Math.max(whole(paging.offset, 0), 0), PAGE_LIMITS.maxOffset),
    };
  }
}

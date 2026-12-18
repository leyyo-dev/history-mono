import type { ListResponse, SysUser } from '@leyyo/entity-types';
import type { HistoryEvent } from './history-event.ts';

/**
 * The value of an `@InHistory` field in an entry: what was written (`after`) and, in
 * `record-updated`, what it replaced (`before`); a missing side had no value. A protected value
 * (`@Pii`, `@Encrypted`) is a payload of `@leyyo/protect` (`isProtected`), kept and answered as it
 * came: the service never shows it in clear.
 */
export interface HistoryValue {
  before?: unknown;
  after?: unknown;
  /**
   * Whether the field is protected (`@Pii`, `@Encrypted`): `before` and `after` are payloads of
   * `@leyyo/protect`, unless `isRevealed`.
   */
  isProtected?: boolean;
  /**
   * Whether `before` and `after` of a protected field are shown in clear: the caller holds
   * `history:read-protected` and the key ring of the service opened them.
   */
  isRevealed?: boolean;
}

/** One thing that happened to a record, as the history service keeps it. */
export interface HistoryEntry {
  /** The id of the entry (a UUID), given by the service. */
  id: string;
  /** The FQN of the record's entity (`velo.catalog.Bike`). */
  entity: string;
  /** The id of the record. */
  recordId: string;
  event: HistoryEvent;
  /** The record's revision after the write. */
  revision: number;
  /**
   * When the record was written (ISO 8601, UTC).
   * @see ISO 8601
   */
  at: string;
  /**
   * Who wrote it, as ids (`{ user, client, actor, kind, source }`, each left out when empty); `{}`
   * when nothing was known. Never named: the history keeps what the event said.
   */
  by: SysUser;
  /** Whether the repository wrote it on its own (a job, a cascade, the trash purge). */
  isSystem: boolean;
  /** The isolation values of the record, by name; missing for a global entity. */
  isolation?: Record<string, string>;
  /** The trash id, in `record-trashed` and `record-recovered`. */
  trashId?: string;
  /** The stored fields that changed, in `record-updated`. */
  fields?: string[];
  /** The `@InHistory` fields by name: their values, before and after. */
  values?: Record<string, HistoryValue>;
  /**
   * The correlation id of the request that wrote the record, as the event carried it (the
   * `correlation-id` header of the broker); missing when the event had none. It ties the entry to
   * the logs and traces of that request.
   */
  correlationId?: string;
}

/** The answer of the history routes: the entries and how the list was cut (`pag`). */
export type HistoryList = ListResponse<HistoryEntry>;

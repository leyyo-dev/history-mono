import { BadRequestError, Field, Fqn, Input, Output } from '@leyyo/core';
import {
  contract,
  Get,
  HttpApi,
  HttpFilterRequest,
  HttpList,
  PageQuery,
  Path,
  Post,
  Query,
  Status,
  Throws,
} from '@leyyo/common-http';
import type { SysUser } from '@leyyo/entity-types';
import type { HistoryEntry, HistoryEvent, HistoryValue } from '@leyyo/history-types';

/**
 * The value of an `@InHistory` field in an entry, before and after the write. A protected value is
 * the `@leyyo/protect` payload as it came (`isProtected`); a caller with `history:read-protected`
 * gets it in clear (`isRevealed`) when the key ring of the service opens it.
 */
@Fqn('leyyo.history.HistoryValue')
export class HistoryValueDto implements HistoryValue {
  @Field('unknown')
  before?: unknown;
  @Field('unknown')
  after?: unknown;
  @Field('boolean | undefined')
  isProtected?: boolean;
  @Field('boolean | undefined')
  isRevealed?: boolean;
}

/** Who wrote an entry, as ids (`SysUser` of `@leyyo/entity-types`). */
@Fqn('leyyo.history.HistoryWriter')
export class HistoryWriterDto implements SysUser {
  @Field('string | undefined')
  user?: string;
  @Field('string | undefined')
  client?: string;
  @Field('string | undefined')
  actor?: string;
  @Field('string | undefined')
  kind?: string;
  @Field('string | undefined')
  source?: string;
}

/** One thing that happened to a record. */
@Fqn('leyyo.history.HistoryEntry')
export class HistoryEntryDto implements HistoryEntry {
  @Field('string')
  id!: string;
  @Field('string')
  entity!: string;
  @Field('string')
  recordId!: string;
  @Field('leyyo.history.HistoryEvent')
  event!: HistoryEvent;
  @Field('leyyo.core.Integer')
  revision!: number;
  /**
   * When the record was written (ISO 8601, UTC).
   * @see ISO 8601
   */
  @Field('string')
  at!: string;
  /** Who wrote it, as ids; `{}` when nothing was known. */
  @Field('leyyo.history.HistoryWriter')
  by!: SysUser;
  @Field('boolean')
  isSystem!: boolean;
  @Field('Record<string, string> | undefined')
  isolation?: Record<string, string>;
  @Field('string | undefined')
  trashId?: string;
  @Field('string[] | undefined')
  fields?: string[];
  @Field('Record<string, leyyo.history.HistoryValue> | undefined')
  values?: Record<string, HistoryValueDto>;
  /** The correlation id of the request that wrote the record; missing when the event had none. */
  @Field('string | undefined')
  correlationId?: string;
}

/** The record whose history is read, and the page of it. */
@Fqn('leyyo.history.HistoryRecordQuery')
export class HistoryRecordQuery extends PageQuery {
  /** The FQN of the record's entity (`velo.catalog.Bike`). */
  @Path()
  @Field('leyyo.core.PlainText')
  entity!: string;
  /** The id of the record. */
  @Path()
  @Field('leyyo.core.PlainText')
  recordId!: string;
  /**
   * The isolation of the record: the JSON text of its isolation values (`{"branch":"kadikoy"}`),
   * `{}` for a global entity. Record ids may repeat across tenants; left out, the record id must
   * have entries in one isolation only (else a 400 whose params name `isolation`).
   */
  @Query()
  @Field('string | undefined')
  isolation?: string;
}

/**
 * The entries to find: `limit` and `offset` in the query; the search, the conditions and the sort
 * in the body (`pag`). Conditions on `entity`, `recordId`, `event`, `byUser` (texts), `at` (ISO
 * 8601 times), `isSystem` (a boolean) and `correlationId` (`eq`, `in`); sorts on `at` and
 * `revision`; `isolation` (an object of the isolation values, `{}` for a global entity; `eq`,
 * `in`). Any other name, or an operator the field's type does not take, is a 400
 * `BadRequestError` whose params name the refused path (`field`: `where.0.op`) and `value`.
 * @see ISO 8601
 */
@Fqn('leyyo.history.HistoryFilter')
export class HistoryFilter extends HttpFilterRequest {}

/** The history of records, kept from the lifecycle events of leyyo/entity-mono. */
@HttpApi('/histories')
export class HistoryApi {
  /**
   * The history of one record in its isolation, the newest first (`limit` 20 by default, 1 to
   * 100; out of range is corrected).
   */
  @Get('/:entity/:recordId')
  @Input(HistoryRecordQuery)
  @Output(HttpList.type(HistoryEntryDto))
  @Throws(BadRequestError)
  record(input: HistoryRecordQuery): Promise<HttpList<HistoryEntry>> {
    return contract(input);
  }

  /** The entries that match a filter, the newest first unless sorted. */
  @Post('/filter')
  @Input(HistoryFilter)
  @Output(HttpList.type(HistoryEntryDto))
  @Status(200)
  @Throws(BadRequestError)
  filter(input: HistoryFilter): Promise<HttpList<HistoryEntry>> {
    return contract(input);
  }
}

import { randomUUID } from 'node:crypto';
import { Injectable } from '@leyyo/core';
import { HttpList, type HttpFilterRequest, type PageQuery } from '@leyyo/common-http';
import type { EntityEventData } from '@leyyo/entity';
import type { SysUser } from '@leyyo/entity-types';
import type { HistoryEntry, HistoryEvent, HistoryValue } from '@leyyo/history-types';
import { InjectSql, type SqlBase } from '@leyyo/sql';
import { HistorySql, type HistoryQueryParts } from './history-sql.ts';

/** A row of `histories` as the drivers give it: times are dates on PostgreSQL, texts on SQLite. */
interface HistoryRow {
  readonly id: string;
  readonly entity: string;
  readonly record_id: string;
  readonly event: HistoryEvent;
  readonly revision: number | string;
  readonly at: Date | string;
  readonly by_client: string | null;
  readonly by_user: string | null;
  readonly by_actor: string | null;
  readonly is_system: boolean | number;
  readonly isolation: string | null;
  readonly trash_id: string | null;
  readonly fields: string | null;
  readonly values: string | null;
  readonly correlation_id: string | null;
}

/**
 * The history of records in the table `histories` of the SQL connection `main`, append-only:
 * entries are added once per event and never updated or deleted. Values are kept as they came, a
 * protected one (`isProtected`) as its `@leyyo/protect` payload; the store never reads it.
 */
@Injectable()
export class HistoryStore {
  @InjectSql() private accessor _db!: SqlBase;
  private _sql: HistorySql | undefined;

  /**
   * Keeps an event of a record. A second copy of the same event (the same entity, record, revision
   * and event, delivered again) is dropped. An event without a time takes the time it is kept.
   * @returns whether the event was new.
   */
  async add(event: HistoryEvent, data: EntityEventData, correlationId?: string): Promise<boolean> {
    const sql = this._sqlOf();
    const recordedAt = new Date().toISOString();
    const [client, user, actor] = data.by ?? [];
    const { sql: text, params } = sql.insert([
      randomUUID(),
      data.entity,
      data.id,
      event,
      data.revision,
      this._timeOf(data.at) ?? recordedAt,
      recordedAt,
      client ?? null,
      user ?? null,
      actor ?? null,
      sql.bool(data.isSystem === true),
      this._jsonOf(data.isolation),
      data.trashId ?? null,
      this._jsonOf(data.fields),
      this._jsonOf(data.values),
      correlationId ?? null,
    ]);
    const { affected } = await this._db.execute(text, params);
    return affected > 0;
  }

  /** The history of one record, the newest first, cut to the page. */
  ofRecord(entity: string, recordId: string, paging: PageQuery): Promise<HttpList<HistoryEntry>> {
    return this._list(this._sqlOf().ofRecord(entity, recordId), paging);
  }

  /**
   * The entries that match a filter, cut to the page.
   * @throws {BadRequestError} for a field, an operator, values or a direction the list does not take.
   */
  find(input: HttpFilterRequest): Promise<HttpList<HistoryEntry>> {
    return this._list(this._sqlOf().ofFilter(input), input);
  }

  /** A page of the entries of `parts`, with the number of all of them. */
  private async _list(
    parts: HistoryQueryParts,
    paging: PageQuery,
  ): Promise<HttpList<HistoryEntry>> {
    const sql = this._sqlOf();
    const page = sql.page(parts, paging.limit, paging.offset);
    const count = sql.count(parts);
    const [rows, counted] = await Promise.all([
      this._db.execute<HistoryRow>(page.sql, page.params),
      this._db.execute<{ total: number | string }>(count.sql, count.params),
    ]);
    return HttpList.of(
      rows.rows.map((r) => this._entryOf(r)),
      { limit: paging.limit, offset: paging.offset, total: Number(counted.rows[0]?.total ?? 0) },
    );
  }

  /** The statements of the connection's database, made at the first use. */
  private _sqlOf(): HistorySql {
    this._sql ??= new HistorySql(this._db.tech);
    return this._sql;
  }

  /** An entry from its row; the empty parts left out. */
  private _entryOf(row: HistoryRow): HistoryEntry {
    const isolation = this._parse(row.isolation) as Record<string, string> | undefined;
    const fields = this._parse(row.fields) as string[] | undefined;
    const values = this._parse(row.values) as Record<string, HistoryValue> | undefined;
    return {
      id: row.id,
      entity: row.entity,
      recordId: row.record_id,
      event: row.event,
      revision: Number(row.revision),
      at: row.at instanceof Date ? row.at.toISOString() : row.at,
      by: this._byOf(row),
      isSystem: row.is_system === true || row.is_system === 1,
      ...(isolation === undefined ? {} : { isolation }),
      ...(row.trash_id === null ? {} : { trashId: row.trash_id }),
      ...(fields === undefined ? {} : { fields }),
      ...(values === undefined ? {} : { values }),
      ...(row.correlation_id === null ? {} : { correlationId: row.correlation_id }),
    };
  }

  /**
   * `[client, user, actor]` as the event said it, the trailing empty slots removed (`SysUser`);
   * `[null]` when nothing was known.
   */
  private _byOf(row: HistoryRow): SysUser {
    if (row.by_actor !== null) {
      return [row.by_client, row.by_user, row.by_actor];
    }
    return row.by_user === null ? [row.by_client] : [row.by_client, row.by_user];
  }

  /**
   * An ISO 8601 time in UTC, the form every entry is kept and compared in; `undefined` for a
   * missing or unreadable one.
   * @see ISO 8601
   */
  private _timeOf(value: string | undefined): string | undefined {
    const time = value === undefined ? undefined : new Date(value);
    return time === undefined || Number.isNaN(time.getTime()) ? undefined : time.toISOString();
  }

  /** A JSON text of a value, `null` for a missing one. */
  private _jsonOf(value: unknown): string | null {
    return value === undefined ? null : JSON.stringify(value);
  }

  /** A value of a JSON text, `undefined` for an empty column. */
  private _parse(text: string | null): unknown {
    return text === null ? undefined : JSON.parse(text);
  }
}

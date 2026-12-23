import { randomUUID } from 'node:crypto';
import {
  BadRequestError,
  container,
  DeveloperError,
  Injectable,
  logger,
  OnBootstrap,
  schemaSteps,
  tasks,
} from '@leyyo/core';
import { HttpList } from '@leyyo/common-http';
import type { EntityEventData } from '@leyyo/entity';
import type { SysUser } from '@leyyo/entity-types';
import type { HistoryEntry, HistoryEvent, HistoryValue } from '@leyyo/history-types';
import { SqlHost, sqls, type SqlBase } from '@leyyo/sql';
import type { HistoryFilterInput, HistoryPage } from './history-query.ts';
import { HISTORY_TABLE, HistorySql, type HistoryQueryParts } from './history-sql.ts';
import {
  historyStoreAttachment,
  HistoryStoreSetup,
  type HistoryStoreOptions,
} from './history-store-setup.ts';
import { FQN } from './namespace.ts';

const log = logger.named(FQN.of('HistoryStore'));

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
  readonly by_kind: string | null;
  readonly by_source: string | null;
  readonly is_system: boolean | number;
  readonly isolation: string | null;
  readonly trash_id: string | null;
  readonly fields: string | null;
  readonly values: string | null;
  readonly correlation_id: string | null;
}

/** What a message says about an event besides its data: its headers. */
export interface HistoryEventMeta {
  /** The correlation id of the request that wrote the record. */
  readonly correlationId?: string | undefined;
  /**
   * The id of the event (the header `event-id` of `@leyyo/entity` 2.0.40 and later); without one,
   * the key of the event's fields stands in for it.
   */
  readonly eventId?: string | undefined;
}

/**
 * The history of records in the table `histories` of the SQL connection the application names
 * (`HistoryStore.create().configure({ sql: 'main' }).attach()`), append-only: entries are added
 * once per event and never updated; the only delete is `purge`. Values are kept as they came, a
 * protected one (`isProtected`) as its `@leyyo/protect` payload; the store never reads it. An
 * application reads it from the container (`@Inject(HistoryStore)`).
 */
@Injectable()
export class HistoryStore {
  private _sql: HistorySql | undefined;

  /** Starts the setup of the history store of the process. */
  static create(): HistoryStoreSetup {
    return HistoryStoreSetup.create();
  }

  /** Whether the application attached the history store. */
  static get isAttached(): boolean {
    return historyStoreAttachment.options !== undefined;
  }

  /**
   * Resolves the connection once the SQL connections are attached, and makes the table when the
   * store owns it and the schema is made at start (`schemaSteps.isOnStart`: `SCHEMA_ON_START`, on
   * by default in `development` and `test`); where the start does not make it, a missing table
   * stops the start instead of failing every write. A task (`leyyo run`) is not checked: the task
   * `core.schema` is what makes the table.
   * @throws {DeveloperError} `leyyo.history.store.not-attached` when the application attached no
   * store; `leyyo.history.store.unsupported-database` for a connection that is neither PostgreSQL
   * nor SQLite; `leyyo.history.store.missing-table`.
   */
  @OnBootstrap({ after: [SqlHost] })
  async open(): Promise<void> {
    const { table = 'schema-step' } = this._options();
    this._sqlOf();
    if (table !== 'schema-step') {
      return;
    }
    if (schemaSteps.isOnStart()) {
      await this.applySchema();
      return;
    }
    if (!tasks.isTask && !(await this.hasTable())) {
      throw new DeveloperError(
        'leyyo.history.store.missing-table',
        `The table ${HISTORY_TABLE} of the history store is missing or outdated`,
        {
          table: HISTORY_TABLE,
          hint: 'The table is made by the schema command, never on connect; without it every event and every read of the history fails.',
          fix: 'Run leyyo run core.schema (its step history) against this database before starting the application, or set SCHEMA_ON_START=true (development and tests make it by default).',
        },
      );
    }
  }

  /**
   * What the schema step `history` would run: the statements of the table and its indexes when the
   * table is missing, none when it is there, when the application's migrations make it
   * (`table: 'migrations'`) or when no store is attached.
   */
  async planSchema(): Promise<readonly string[]> {
    const options = historyStoreAttachment.options;
    if (options === undefined || (options.table ?? 'schema-step') !== 'schema-step') {
      return [];
    }
    return (await this.hasTable()) ? [] : this._sqlOf().create();
  }

  /**
   * Makes the table and its indexes where they are missing and leaves what exists; nothing when
   * the application's migrations make it or when no store is attached.
   */
  async applySchema(): Promise<void> {
    const options = historyStoreAttachment.options;
    if (options === undefined || (options.table ?? 'schema-step') !== 'schema-step') {
      return;
    }
    const db = this._db();
    for (const statement of this._sqlOf().create()) {
      await db.execute(statement, []);
    }
    log.debug('history table ensured', { table: HISTORY_TABLE });
  }

  /** Whether the table exists with its newest column, asked on the database's catalog. */
  async hasTable(): Promise<boolean> {
    const { sql, params } = this._sqlOf().exists();
    const found = await this._db().execute(sql, params);
    return found.rows.length > 0;
  }

  /**
   * Keeps an event of a record. A second copy of the same event (the same event id, delivered
   * again) is dropped. An event without an id (an older producer) takes the key of its entity,
   * record, revision, event and isolation as its id, so its copies are still dropped; a record
   * created again under the same id is then kept only for events that carry an id. An event
   * without a time takes the time it is kept.
   * @returns whether the event was new.
   */
  async add(
    event: HistoryEvent,
    data: EntityEventData,
    meta: HistoryEventMeta = {},
  ): Promise<boolean> {
    const sql = this._sqlOf();
    const recordedAt = new Date().toISOString();
    const { user, client, actor, kind, source } = this._byFrom(data.by);
    const isolation = this._jsonOf(data.isolation);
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
      kind ?? null,
      source ?? null,
      sql.bool(data.isSystem === true),
      isolation,
      data.trashId ?? null,
      this._jsonOf(data.fields),
      this._jsonOf(data.values),
      meta.correlationId ?? null,
      this._eventIdOf(meta.eventId, event, data, isolation),
      sql.isolationKey(data.isolation) ?? '',
    ]);
    const { affected } = await this._db().execute(text, params);
    return affected > 0;
  }

  /**
   * Deletes every entry whose event is older than `before`, the only delete of the table; run
   * again it deletes nothing more, so every pod may run it.
   * @returns how many entries were deleted.
   */
  async purge(before: Date): Promise<number> {
    const { sql, params } = this._sqlOf().purge(before.toISOString());
    const { affected } = await this._db().execute(sql, params);
    return affected;
  }

  /**
   * The history of one record in one isolation, the newest first, cut to the page. `isolation` is
   * the JSON text of the record's isolation values (`{"branch":"kadikoy"}`; `{}` for a global
   * entity). Left out, the record id must have entries in one isolation only: record ids may repeat
   * across tenants, and a read never answers the entries of another tenant's record.
   * @throws {BadRequestError} `field: 'isolation'` for an isolation that is not a JSON object of
   * texts, or for none when the record id has entries in more than one isolation.
   */
  async ofRecord(
    entity: string,
    recordId: string,
    paging: HistoryPage,
    isolation?: string,
  ): Promise<HttpList<HistoryEntry>> {
    const sql = this._sqlOf();
    let key: string | undefined;
    if (isolation === undefined) {
      const statement = sql.isolationsOf(entity, recordId);
      const found = await this._db().execute<{ isolation_key: string }>(
        statement.sql,
        statement.params,
      );
      if (found.rows.length > 1) {
        throw new BadRequestError(
          `${entity} ${recordId} has entries in several isolations; the read names one`,
          { field: 'isolation' },
        );
      }
      key = found.rows[0]?.isolation_key ?? '';
    } else {
      key = sql.isolationKey(this._parseIsolation(isolation));
      if (key === undefined) {
        throw new BadRequestError('isolation is not a JSON object of texts', {
          field: 'isolation',
          value: isolation,
        });
      }
    }
    return this._list(sql.ofRecord(entity, recordId, key), paging);
  }

  /**
   * The entries that match a filter, cut to the page: a `HttpFilterRequest` of
   * `@leyyo/common-http` (the body and the query of a route) or a plain object of its shape.
   * @throws {BadRequestError} for a field, an operator, values or a direction the list does not take.
   */
  find(input: HistoryFilterInput & HistoryPage): Promise<HttpList<HistoryEntry>> {
    return this._list(this._sqlOf().ofFilter(input), input);
  }

  /** A page of the entries of `parts`, with the number of all of them. */
  private async _list(
    parts: HistoryQueryParts,
    paging: HistoryPage,
  ): Promise<HttpList<HistoryEntry>> {
    const sql = this._sqlOf();
    const page = sql.page(parts, paging.limit, paging.offset);
    const count = sql.count(parts);
    const [rows, counted] = await Promise.all([
      this._db().execute<HistoryRow>(page.sql, page.params),
      this._db().execute<{ total: number | string }>(count.sql, count.params),
    ]);
    return HttpList.of(
      rows.rows.map((r) => this._entryOf(r)),
      { limit: paging.limit, offset: paging.offset, total: Number(counted.rows[0]?.total ?? 0) },
    );
  }

  /**
   * The id an event is kept under: its own id, or for an event without one the key of V004,
   * `key:{entity}|{record_id}|{revision}|{event}|{isolation}`, the text migration V005 gave the
   * rows kept before it.
   */
  private _eventIdOf(
    eventId: string | undefined,
    event: HistoryEvent,
    data: EntityEventData,
    isolation: string | null,
  ): string {
    if (eventId !== undefined && eventId !== '') {
      return eventId;
    }
    const parts = [data.entity, data.id, String(data.revision), event, isolation ?? ''];
    return `key:${parts.join('|')}`;
  }

  /**
   * What the application attached.
   * @throws {DeveloperError} `leyyo.history.store.not-attached`.
   */
  private _options(): HistoryStoreOptions {
    const options = historyStoreAttachment.options;
    if (options === undefined) {
      throw new DeveloperError(
        'leyyo.history.store.not-attached',
        'The history store is loaded, but the application attached none',
        {
          hint: 'The store keeps the history in the table histories of a SQL connection the application names; only the application attaches (a package never does).',
          fix: "Attach it at startup, before lifecycle.start(): HistoryStore.create().configure({ sql: 'main' }).attach() of @leyyo/history-store, after the SQL connection (SqlPostgres.create()...attach()).",
        },
      );
    }
    return options;
  }

  /** The connection of the store, read on every use: by its name in `sqls`, or itself. */
  private _db(): SqlBase {
    const { sql } = this._options();
    return typeof sql === 'string' ? sqls.get(sql) : sql;
  }

  /** The statements of the connection's database, made at the first use. */
  private _sqlOf(): HistorySql {
    this._sql ??= new HistorySql(this._db().tech);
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
   * Who wrote, as the event said it (`SysUser` of `@leyyo/entity-types`), each part left out when
   * empty; `{}` when nothing was known. The ids as they were, never named (the user, 2026-11-25).
   */
  private _byOf(row: HistoryRow): SysUser {
    const parts: [keyof SysUser, string | null][] = [
      ['user', row.by_user],
      ['client', row.by_client],
      ['actor', row.by_actor],
      ['kind', row.by_kind],
      ['source', row.by_source],
    ];
    return Object.fromEntries(parts.filter(([, v]) => v !== null));
  }

  /**
   * The parts of who wrote from an event: the object of `@leyyo/entity` 2.0.28 and later, or the
   * tuple `[client, user?, actor?]` of an event written before it (still in an outbox or a topic).
   */
  private _byFrom(by: unknown): SysUser {
    const text = (value: unknown): string | undefined =>
      typeof value === 'string' && value !== '' ? value : undefined;
    if (Array.isArray(by)) {
      const [client, user, actor] = by as unknown[];
      return this._compact({ user: text(user), client: text(client), actor: text(actor) });
    }
    if (typeof by === 'object' && by !== null) {
      const o = by as Record<string, unknown>;
      return this._compact({
        user: text(o['user']),
        client: text(o['client']),
        actor: text(o['actor']),
        kind: text(o['kind']),
        source: text(o['source']),
      });
    }
    return {};
  }

  /** The parts that have a value. */
  private _compact(parts: Partial<Record<keyof SysUser, string | undefined>>): SysUser {
    return Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== undefined));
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

  /**
   * The isolation values of a query's JSON text, `undefined` for a blank one (a global entity);
   * `false`, which no isolation key takes, for one that does not parse.
   */
  private _parseIsolation(text: string): unknown {
    if (text.trim() === '') {
      return undefined;
    }
    try {
      return JSON.parse(text);
    } catch {
      return false;
    }
  }

  /** A value of a JSON text, `undefined` for an empty column. */
  private _parse(text: string | null): unknown {
    return text === null ? undefined : JSON.parse(text);
  }
}

// The step `history` of `leyyo run core.schema`, the one deploy step of every package's schema.
schemaSteps.add({
  name: 'history',
  plan: () => container.get(HistoryStore).planSchema(),
  apply: () => container.get(HistoryStore).applySchema(),
});

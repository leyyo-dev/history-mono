import { BadRequestError, DeveloperError } from '@leyyo/core';
import { HistoryEventItems } from '@leyyo/history-types';
import type {
  HistoryCondition,
  HistoryConditionGroup,
  HistoryFilterInput,
  HistoryOrder,
} from './history-query.ts';

/** A statement and its parameters, in the form of the database it is built for. */
export interface HistoryStatement {
  readonly sql: string;
  readonly params: unknown[];
}

/** The parts of a select that a filter decides: the conditions and the sort. */
export interface HistoryQueryParts {
  /** `WHERE ...`, or `''` without conditions. */
  readonly where: string;
  /** `ORDER BY ...`, the entry's id last, so a page is always cut the same way. */
  readonly orderBy: string;
  readonly params: unknown[];
}

/** How a field is filtered: its values and its operators. */
type FieldKind = 'text' | 'nullable-text' | 'event' | 'time' | 'boolean' | 'id' | 'isolation';

/** A field a filter may name, with its column. */
interface FilterField {
  readonly column: string;
  readonly kind: FieldKind;
}

/** How many values an operator takes: none, one, two (a range) or at least one. */
type Arity = 0 | 1 | 2 | 'many';

/** The fields of `where` (design section 5), by their names in a filter. */
const FIELDS: Readonly<Record<string, FilterField>> = {
  entity: { column: 'entity', kind: 'text' },
  recordId: { column: 'record_id', kind: 'text' },
  event: { column: 'event', kind: 'event' },
  byUser: { column: 'by_user', kind: 'nullable-text' },
  at: { column: 'at', kind: 'time' },
  isSystem: { column: 'is_system', kind: 'boolean' },
  correlationId: { column: 'correlation_id', kind: 'id' },
  isolation: { column: 'isolation_key', kind: 'isolation' },
};

/** The names of `FIELDS`, for the message of a refused name. */
const FIELD_NAMES = Object.keys(FIELDS).join(', ');

/** The fields of `orderBy`, by their names in a filter. */
const SORTS: Readonly<Record<string, string>> = { at: 'at', revision: 'revision' };

const ARITY: Readonly<Record<string, Arity>> = {
  null: 0,
  'not-null': 0,
  true: 0,
  false: 0,
  eq: 1,
  'not-eq': 1,
  gt: 1,
  gte: 1,
  lt: 1,
  lte: 1,
  starts: 1,
  'not-starts': 1,
  ends: 1,
  'not-ends': 1,
  contains: 1,
  'not-contains': 1,
  between: 2,
  'not-between': 2,
  in: 'many',
  'not-in': 'many',
};

const RANGE_OPS = ['eq', 'not-eq', 'gt', 'gte', 'lt', 'lte', 'between', 'not-between'];
const TEXT_OPS = [
  ...RANGE_OPS,
  'in',
  'not-in',
  'starts',
  'not-starts',
  'ends',
  'not-ends',
  'contains',
  'not-contains',
];

/**
 * The operators per kind (`pag.2.5`): `matches` is left out (a pattern of the caller could make
 * the database spend its time on one call); `null` only where the column may be empty; an id
 * (the correlation id) is found by its value only, `eq` and `in`, on its index.
 */
const OPS_OF: Readonly<Record<FieldKind, readonly string[]>> = {
  text: TEXT_OPS,
  'nullable-text': [...TEXT_OPS, 'null', 'not-null'],
  event: ['eq', 'not-eq', 'in', 'not-in'],
  time: RANGE_OPS,
  boolean: ['eq', 'not-eq', 'true', 'false'],
  id: ['eq', 'in'],
  isolation: ['eq', 'in'],
};

/** How many values an operator takes, in the message of a refusal. */
const COUNT_OF: Readonly<Record<string, string>> = {
  '1': 'one value',
  '2': 'two values',
  many: 'one or more values',
};

/** What the values of a kind are, in the message of a refusal. */
const TYPE_OF: Readonly<Record<FieldKind, string>> = {
  text: 'texts',
  'nullable-text': 'texts',
  id: 'texts',
  isolation: 'objects of isolation values (texts by name), {} for a global entity',
  event: 'events of HistoryEvent',
  time: 'ISO 8601 times',
  boolean: 'booleans',
};

/** An ISO 8601 time, as `date` of `@leyyo/core` reads it. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

/** The columns of an entry, in the order `HistoryStore` reads them. */
const HISTORY_COLUMNS =
  'id, entity, record_id, event, revision, at, by_client, by_user, by_actor, by_kind, ' +
  'by_source, is_system, isolation, trash_id, fields, "values", correlation_id';

/** The table of the history; the migrations of the history service make the same one. */
export const HISTORY_TABLE = 'histories';

/** The last column added to the table: one that has it is up to date. */
const NEWEST_COLUMN = 'isolation_key';

/** The newest first; the id last, so two entries of the same time keep their place in pages. */
const DEFAULT_ORDER = 'ORDER BY at DESC, revision DESC, id';

/** The parameters of one statement, numbered (`$1`) on PostgreSQL, `?` on SQLite. */
class ParamList {
  readonly values: unknown[] = [];

  constructor(private readonly _isNumbered: boolean) {}

  /** Adds a value and answers its placeholder. */
  add(value: unknown): string {
    this.values.push(value);
    return this._isNumbered ? `$${String(this.values.length)}` : '?';
  }
}

/**
 * Builds the statements of the history store for the database of its connection (PostgreSQL or
 * SQLite), and turns a filter request into SQL: only the fields of the allow list, each operator
 * checked against the field's kind and the number and type of its values, every value a
 * parameter. Nothing from the caller reaches the SQL text unchecked (`pag.2.8`).
 */
export class HistorySql {
  private readonly _isPostgres: boolean;

  /**
   * The statements for a connection of `tech`.
   * @throws {DeveloperError} `leyyo.history.store.unsupported-database` for a database other than
   * PostgreSQL or SQLite.
   */
  constructor(tech: string) {
    if (tech !== 'postgres' && tech !== 'sqlite') {
      throw new DeveloperError(
        'leyyo.history.store.unsupported-database',
        `The history store runs on PostgreSQL or SQLite, not on ${tech}`,
        {
          tech,
          hint: 'The statements and the table of the history are written for PostgreSQL and SQLite.',
          fix: 'Name a connection of SqlPostgres (or of SqlSqlite in tests) in HistoryStore.create().configure({ sql }).',
        },
      );
    }
    this._isPostgres = tech === 'postgres';
  }

  /**
   * The statements that make the table and its indexes where they are missing, and leave what
   * exists: the table the migrations V001 to V006 of the history service end with (the same
   * columns in the same order, the same indexes), so data kept by either is read by both. Times
   * are `TIMESTAMPTZ` on PostgreSQL and ISO 8601 texts on SQLite, booleans `BOOLEAN` and 0 or 1.
   * @see ISO 8601
   */
  create(): readonly string[] {
    const [id, time, bool] = this._isPostgres
      ? ['UUID', 'TIMESTAMPTZ', 'BOOLEAN']
      : ['TEXT', 'TEXT', 'INTEGER'];
    return [
      `CREATE TABLE IF NOT EXISTS ${HISTORY_TABLE} (` +
        `id ${id} PRIMARY KEY, entity TEXT NOT NULL, record_id TEXT NOT NULL, event TEXT NOT NULL, ` +
        `revision INTEGER NOT NULL, at ${time} NOT NULL, recorded_at ${time} NOT NULL, ` +
        `by_client TEXT, by_user TEXT, by_actor TEXT, is_system ${bool} NOT NULL, isolation TEXT, ` +
        'trash_id TEXT, fields TEXT, "values" TEXT, correlation_id TEXT, by_kind TEXT, ' +
        `by_source TEXT, event_id TEXT, ${NEWEST_COLUMN} TEXT NOT NULL DEFAULT '')`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_histories_event_id ON ${HISTORY_TABLE} (event_id)`,
      `CREATE INDEX IF NOT EXISTS ix_histories_at ON ${HISTORY_TABLE} (at)`,
      `CREATE INDEX IF NOT EXISTS ix_histories_correlation ON ${HISTORY_TABLE} (correlation_id)`,
      `CREATE INDEX IF NOT EXISTS ix_histories_record_at ON ${HISTORY_TABLE} ` +
        `(entity, record_id, ${NEWEST_COLUMN}, at)`,
    ];
  }

  /**
   * Asks the catalog of the database whether the table exists with its newest column
   * (`isolation_key`); a row means it does. A table made before that column counts as missing.
   */
  exists(): HistoryStatement {
    return {
      sql: this._isPostgres
        ? 'SELECT 1 AS found FROM information_schema.columns WHERE table_schema = current_schema() ' +
          `AND table_name = '${HISTORY_TABLE}' AND column_name = '${NEWEST_COLUMN}'`
        : `SELECT 1 AS found FROM pragma_table_info('${HISTORY_TABLE}') WHERE name = '${NEWEST_COLUMN}'`,
      params: [],
    };
  }

  /** A boolean as the database keeps it: `true` / `false` on PostgreSQL, `1` / `0` on SQLite. */
  bool(value: boolean): boolean | number {
    return this._isPostgres ? value : Number(value);
  }

  /**
   * The insert of one entry; a second copy of an event (the same event id, `event_id`, the last
   * value) is dropped. `HistoryStore` gives an event without an id the key of its fields as its id.
   */
  insert(values: readonly unknown[]): HistoryStatement {
    const params = new ParamList(this._isPostgres);
    const placeholders = values.map((v) => params.add(v)).join(', ');
    return {
      sql:
        'INSERT INTO histories (id, entity, record_id, event, revision, at, recorded_at, by_client, ' +
        'by_user, by_actor, by_kind, by_source, is_system, isolation, trash_id, fields, "values", ' +
        'correlation_id, event_id, isolation_key) ' +
        `VALUES (${placeholders}) ON CONFLICT (event_id) DO NOTHING`,
      params: params.values,
    };
  }

  /** The delete of the retention purge: every entry whose event is older than `before` (ISO). */
  purge(before: string): HistoryStatement {
    const params = new ParamList(this._isPostgres);
    return { sql: `DELETE FROM histories WHERE at < ${params.add(before)}`, params: params.values };
  }

  /**
   * The conditions and the sort of the history of one record in one isolation (its
   * `isolationKey`), the newest first.
   */
  ofRecord(entity: string, recordId: string, isolationKey: string): HistoryQueryParts {
    const params = new ParamList(this._isPostgres);
    return {
      where:
        `WHERE entity = ${params.add(entity)} AND record_id = ${params.add(recordId)} ` +
        `AND isolation_key = ${params.add(isolationKey)}`,
      orderBy: DEFAULT_ORDER,
      params: params.values,
    };
  }

  /** The isolation keys a record id has entries in, at most two (enough to tell one from many). */
  isolationsOf(entity: string, recordId: string): HistoryStatement {
    const params = new ParamList(this._isPostgres);
    return {
      sql:
        'SELECT DISTINCT isolation_key FROM histories ' +
        `WHERE entity = ${params.add(entity)} AND record_id = ${params.add(recordId)} LIMIT 2`,
      params: params.values,
    };
  }

  /**
   * The canonical text of isolation values, as `isolation_key` keeps it: their JSON object with
   * the names sorted, `''` for none (a global entity, `{}`); `undefined` for a value that is not an
   * object of texts.
   */
  isolationKey(value: unknown): string | undefined {
    if (value === undefined || value === null) {
      return '';
    }
    if (typeof value !== 'object' || Array.isArray(value)) {
      return undefined;
    }
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.some(([, v]) => typeof v !== 'string')) {
      return undefined;
    }
    if (entries.length === 0) {
      return '';
    }
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify(Object.fromEntries(entries));
  }

  /**
   * The conditions and the sort of a filter request: the search (`query`, in the entity, the
   * record id, the event and the user, case-insensitive), the conditions joined with AND (a group of
   * them with OR), and the
   * sort (the newest first without one).
   * @throws {BadRequestError} for a field, an operator, values or a direction the list does not take.
   */
  ofFilter(input: HistoryFilterInput): HistoryQueryParts {
    const params = new ParamList(this._isPostgres);
    const conditions = (input.where ?? []).map((c, index) =>
      'or' in c
        ? this._group(c, index, params)
        : this._condition(c, `where.${String(index)}`, params),
    );
    const query = input.query?.trim().toLowerCase() ?? '';
    if (query !== '') {
      const columns = ['entity', 'record_id', 'event', "COALESCE(by_user, '')"];
      // One placeholder per column: SQLite's `?` takes one value each.
      const matches = columns.map((c) => this._has(`lower(${c})`, params.add(query)));
      conditions.push(`(${matches.join(' OR ')})`);
    }
    const orders = (input.orderBy ?? []).map((o, index) => this._order(o, index));
    return {
      where: conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`,
      orderBy: orders.length === 0 ? DEFAULT_ORDER : `ORDER BY ${orders.join(', ')}, id`,
      params: params.values,
    };
  }

  /** The page of a select: `LIMIT` and `OFFSET` as parameters after those of `parts`. */
  page(parts: HistoryQueryParts, limit: number, offset: number): HistoryStatement {
    const params = new ParamList(this._isPostgres);
    for (const value of parts.params) {
      params.add(value);
    }
    return {
      sql:
        `SELECT ${HISTORY_COLUMNS} FROM histories ${parts.where} ${parts.orderBy} ` +
        `LIMIT ${params.add(limit)} OFFSET ${params.add(offset)}`,
      params: params.values,
    };
  }

  /** The number of entries that match `parts`. */
  count(parts: HistoryQueryParts): HistoryStatement {
    return {
      sql: `SELECT COUNT(*) AS total FROM histories ${parts.where}`,
      params: [...parts.params],
    };
  }

  /** A group of conditions joined with OR, two at least. */
  private _group(group: HistoryConditionGroup, index: number, params: ParamList): string {
    const at = `where.${String(index)}.or`;
    if (group.or.length < 2) {
      throw new BadRequestError(`${at} holds two conditions at least`, {
        field: at,
        count: group.or.length,
      });
    }
    const parts = group.or.map((c, inner) => this._condition(c, `${at}.${String(inner)}`, params));
    return `(${parts.map((p) => `(${p})`).join(' OR ')})`;
  }

  /** One condition, checked against the allow list. */
  private _condition(c: HistoryCondition, at: string, params: ParamList): string {
    const field = Object.hasOwn(FIELDS, c.name) ? FIELDS[c.name] : undefined;
    if (field === undefined) {
      throw new BadRequestError(
        `${at}.name is not a field the filter takes; it takes ${FIELD_NAMES}`,
        { field: `${at}.name`, value: c.name },
      );
    }
    const ops = OPS_OF[field.kind];
    if (!ops.includes(c.op)) {
      throw new BadRequestError(
        `${at}.op is not an operator of ${c.name}; it takes ${ops.join(', ')}`,
        { field: `${at}.op`, value: c.op },
      );
    }
    const values = this._values(field.kind, c.op, c.values ?? []);
    if (values === undefined) {
      throw new BadRequestError(
        `${at}.values do not fit ${c.op} on ${c.name}: ${this._expected(field.kind, c.op)}`,
        { field: `${at}.values`, op: c.op },
      );
    }
    return this._sqlOf(field.column, c.op, values, params);
  }

  /**
   * The values of a condition as the database compares them (a time as ISO 8601 in UTC, a boolean
   * as the column keeps it); `undefined` when their number or their type does not fit.
   */
  private _values(kind: FieldKind, op: string, values: readonly unknown[]): unknown[] | undefined {
    const arity = ARITY[op];
    const isCountRight = arity === 'many' ? values.length > 0 : values.length === arity;
    if (!isCountRight) {
      return undefined;
    }
    const out: unknown[] = [];
    for (const value of values) {
      const checked = this._value(kind, value);
      if (checked === undefined) {
        return undefined;
      }
      out.push(checked);
    }
    return out;
  }

  /** One value of a condition, or `undefined` when it does not fit the kind. */
  private _value(kind: FieldKind, value: unknown): unknown {
    switch (kind) {
      case 'text':
      case 'nullable-text':
      case 'id':
        return typeof value === 'string' ? value : undefined;
      case 'event':
        return typeof value === 'string' && (HistoryEventItems as readonly string[]).includes(value)
          ? value
          : undefined;
      case 'time': {
        if (typeof value !== 'string' || !ISO_TIME.test(value.trim())) {
          return undefined;
        }
        const time = new Date(value.trim());
        return Number.isNaN(time.getTime()) ? undefined : time.toISOString();
      }
      case 'boolean':
        return typeof value === 'boolean' ? this.bool(value) : undefined;
      case 'isolation':
        return this.isolationKey(value);
    }
  }

  /** The SQL of a checked condition; `not-x` is the opposite of `x`, also for an empty column. */
  private _sqlOf(
    column: string,
    op: string,
    values: readonly unknown[],
    params: ParamList,
  ): string {
    const [a, b] = values;
    switch (op) {
      case 'null':
        return `${column} IS NULL`;
      case 'true':
        return `${column} = ${params.add(this.bool(true))}`;
      case 'false':
        return `${column} = ${params.add(this.bool(false))}`;
      case 'eq':
        return `${column} = ${params.add(a)}`;
      case 'gt':
        return `${column} > ${params.add(a)}`;
      case 'gte':
        return `${column} >= ${params.add(a)}`;
      case 'lt':
        return `${column} < ${params.add(a)}`;
      case 'lte':
        return `${column} <= ${params.add(a)}`;
      case 'between':
        return `${column} BETWEEN ${params.add(a)} AND ${params.add(b)}`;
      case 'in':
        return `${column} IN (${values.map((v) => params.add(v)).join(', ')})`;
      case 'starts':
        return `substr(${column}, 1, length(CAST(${params.add(a)} AS TEXT))) = ${params.add(a)}`;
      case 'ends':
        return (
          `substr(${column}, length(${column}) - length(CAST(${params.add(a)} AS TEXT)) + 1) = ` +
          params.add(a)
        );
      case 'contains':
        return this._has(column, params.add(a));
      default:
        // `not-null` and the other `not-x`: the opposite of `x`; an empty column is never `x`.
        return `NOT COALESCE((${this._sqlOf(column, op.slice('not-'.length), values, params)}), FALSE)`;
    }
  }

  /** What the values of `op` on a field of `kind` must be, for the message of a refusal. */
  private _expected(kind: FieldKind, op: string): string {
    const arity = ARITY[op];
    return arity === 0 ? 'no value' : `${COUNT_OF[String(arity)] ?? ''}, ${TYPE_OF[kind]}`;
  }

  /** Whether `haystack` holds the text of the placeholder `needle`. */
  private _has(haystack: string, needle: string): string {
    return this._isPostgres
      ? `strpos(${haystack}, ${needle}) > 0`
      : `instr(${haystack}, ${needle}) > 0`;
  }

  /** One sort key, checked against the allow list. */
  private _order(o: HistoryOrder, index: number): string {
    const at = `orderBy.${String(index)}`;
    const column = Object.hasOwn(SORTS, o.name) ? SORTS[o.name] : undefined;
    if (column === undefined) {
      throw new BadRequestError(
        `${at}.name is not a field the list is sorted by; it takes ${Object.keys(SORTS).join(', ')}`,
        { field: `${at}.name`, value: o.name },
      );
    }
    if (o.direction !== 'asc' && o.direction !== 'desc') {
      throw new BadRequestError(`${at}.direction is asc or desc`, {
        field: `${at}.direction`,
        value: o.direction,
      });
    }
    return `${column} ${o.direction.toUpperCase()}`;
  }
}

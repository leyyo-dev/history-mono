/** The page of a list: how many entries, and how many to skip (`pag`). */
export interface HistoryPage {
  /** The number of entries to answer. */
  readonly limit: number;
  /** The number of entries to skip; the first is 0. */
  readonly offset: number;
}

/** One condition of a filter: a field, an operator and its values. */
export interface HistoryCondition {
  /** A field the history is filtered by (`entity`, `recordId`, `event`, `at`, ...). */
  readonly name: string;
  /** `eq`, `in`, `starts`, `true`, ...: which ones depends on the field's type. */
  readonly op: string;
  /** None, one, two (a range) or any number, as the operator takes. */
  readonly values?: readonly unknown[] | undefined;
}

/** Conditions joined with OR: one of them holds; two at least, no group in a group. */
export interface HistoryConditionGroup {
  /** The conditions, one of which holds. */
  readonly or: readonly HistoryCondition[];
}

/** One field the list is sorted by. */
export interface HistoryOrder {
  /** A field the history is sorted by. */
  readonly name: string;
  /** `asc` or `desc`. */
  readonly direction: string;
}

/**
 * What to find in the history, the filter request of `pag`; every part is optional. A
 * `HttpFilterRequest` of `@leyyo/common-http` has this shape, and so does a plain object.
 */
export interface HistoryFilterInput {
  /** Free text, looked for in the entity, the record id, the event and the user (case-insensitive). */
  readonly query?: string | undefined;
  /** The conditions, joined with AND; a group among them joins its own with OR. */
  readonly where?: readonly (HistoryCondition | HistoryConditionGroup)[] | undefined;
  /** The sort, its first field first. */
  readonly orderBy?: readonly HistoryOrder[] | undefined;
}

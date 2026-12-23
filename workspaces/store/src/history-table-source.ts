// leyyo-define:literal
const ITEMS = ['schema-step', 'migrations'] as const;
/**
 * Who makes the table of the history: `schema-step`, the store itself (its step `history` of
 * `leyyo run core.schema`, or the start where `SCHEMA_ON_START` says so), or `migrations`, the
 * versioned migrations of the application (the history service), which the store then leaves alone.
 */
export type HistoryTableSource = (typeof ITEMS)[number];
/** Every value of `HistoryTableSource`. */
export const HistoryTableSourceItems: readonly [HistoryTableSource, ...HistoryTableSource[]] =
  ITEMS;

import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';
import { packageAssets } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';
import { BrokerMemory } from '@leyyo/broker/testing';
import { HistoryStore } from '@leyyo/history-store';
import { TestSecurityProvider } from '@leyyo/security/testing';
import { sqls } from '@leyyo/sql';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { testKit } from '@leyyo/test';
import '../src/index.ts';

const ASSETS = fileURLToPath(new URL('../src/assets', import.meta.url));

/** The table as SQLite describes it: its columns in order, and its indexes with their columns. */
interface TableShape {
  readonly columns: readonly unknown[];
  readonly indexes: readonly unknown[];
}

/**
 * Starts the service on a SQLite database in memory and describes its table `histories`: made by
 * the migrations of the service when `isMigrated`, else by the schema step of
 * `@leyyo/history-store` (the store attached before the start, as an application of its own does).
 */
const shapeOf = async (isMigrated: boolean): Promise<TableShape> => {
  const app = await testKit.app({
    config: { DEPLOY_ENV: 'test', SQL_MIGRATE_ON_START: String(isMigrated) },
    http: { contextPath: 'history-service' },
    setup: () => {
      packageAssets.useAppDir(ASSETS);
      SqlSqlite.create().configure({ file: ':memory:' }).attach();
      BrokerMemory.create().configure({}).attach();
      TestSecurityProvider.create()
        .test({ identity: { sub: 'u1', permissions: ['history:read'] } })
        .attach();
      if (!isMigrated) {
        HistoryStore.create().configure({ sql: 'main' }).attach();
      }
    },
  });
  try {
    const db = sqls.get();
    const columns = await db.execute(
      'SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info(\'histories\') ORDER BY cid',
      [],
    );
    const indexes = await db.execute(
      'SELECT l.name AS name, l."unique" AS is_unique, ' +
        '(SELECT group_concat(name) FROM (SELECT name FROM pragma_index_info(l.name) ORDER BY seqno)) AS columns ' +
        "FROM pragma_index_list('histories') l WHERE l.origin = 'c' ORDER BY l.name",
      [],
    );
    return { columns: columns.rows, indexes: indexes.rows };
  } finally {
    await app.stop();
  }
};

describe('the table of the history', () => {
  test('[history-t79] the migrations of the service and the schema step of the store make the same table', async () => {
    const migrated = await shapeOf(true);
    const stepped = await shapeOf(false);
    assert.equal(migrated.columns.length, 20);
    assert.equal(migrated.indexes.length, 4);
    testMatch.same(stepped.columns, migrated.columns);
    testMatch.same(stepped.indexes, migrated.indexes);
  });
});

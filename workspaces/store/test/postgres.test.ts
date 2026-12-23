import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { asl } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { entityNames, EVENT_ID_HEADER, type EntityEventData } from '@leyyo/entity';
import { HistoryRecorder, HistoryStore } from '@leyyo/history-store';
import { sqls } from '@leyyo/sql';
import { SqlPostgres, type SqlPostgresOptions } from '@leyyo/sql-postgres';
import { testKit } from '@leyyo/test';
import { veloFactories, veloFqns, veloPeople } from '@leyyo/test-velo';
import { vitestKit } from '@leyyo/test/vitest';

// Runs when the keys of a PostgreSQL server are set (`SQL_POSTGRES_HOST`, ...; CONTRIBUTING): the
// schema step and every statement of the store on the database of production.
const env = testTool.envOf('SQL_POSTGRES');
/** A schema of this run, so the tables of other tests on the same database are never touched. */
const SCHEMA = `history_store_test_${String(process.pid)}`;
const OPTIONS: SqlPostgresOptions = {
  host: env['host'] ?? '',
  database: env['database'] ?? '',
  user: env['user'] ?? '',
  ...(env['port'] === undefined ? {} : { port: Number(env['port']) }),
  ...(env['password'] === undefined ? {} : { password: env['password'] }),
};
const BIKE = veloFqns.bike;
const LARS = veloPeople.find((p) => p.id === 'lars-ostergaard')?.id ?? '';

/** A minute of the morning of the tests. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 23, 9, n)).toISOString();

describe.skipIf(env['host'] === undefined)('PostgreSQL', () => {
  vitestKit.useRealRun({
    package: '@leyyo/history-store',
    target: 'PostgreSQL 16 (postgres:16-alpine)',
    kind: 'container',
  });
  test('[history-t82] the store makes its table in PostgreSQL and keeps, reads and purges entries there', async () => {
    const app = await testKit.app({
      config: { DEPLOY_ENV: 'test' },
      setup: async () => {
        // A connection of its own makes the schema; the store's connection works in it.
        const admin = SqlPostgres.create('admin').configure(OPTIONS).attach();
        await admin.connect();
        await admin.execute(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
        const main = SqlPostgres.create()
          .configure(OPTIONS)
          .native({ options: `-c search_path=${SCHEMA}` })
          .attach();
        // The connection itself instead of its name.
        HistoryStore.create().configure({ sql: main }).attach();
      },
    });
    try {
      const store = app.get(HistoryStore);
      assert.equal(await store.hasTable(), true);
      testMatch.same(await store.planSchema(), []);
      // Run again, the step leaves what exists.
      await store.applySchema();
      const columns = await sqls
        .get()
        .execute<{ column_name: string; data_type: string }>(
          'SELECT column_name, data_type FROM information_schema.columns ' +
            "WHERE table_schema = $1 AND table_name = 'histories' ORDER BY ordinal_position",
          [SCHEMA],
        );
      testMatch.same(
        columns.rows.map((r) => `${r.column_name} ${r.data_type}`),
        [
          'id uuid',
          'entity text',
          'record_id text',
          'event text',
          'revision integer',
          'at timestamp with time zone',
          'recorded_at timestamp with time zone',
          'by_client text',
          'by_user text',
          'by_actor text',
          'is_system boolean',
          'isolation text',
          'trash_id text',
          'fields text',
          'values text',
          'correlation_id text',
          'by_kind text',
          'by_source text',
          'event_id text',
          'isolation_key text',
        ],
      );
      const indexes = await sqls
        .get()
        .execute<{ indexname: string }>(
          "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'histories' ORDER BY indexname",
          [SCHEMA],
        );
      testMatch.same(
        indexes.rows.map((r) => r.indexname),
        [
          'histories_pkey',
          'ix_histories_at',
          'ix_histories_correlation',
          'ix_histories_record_at',
          'uq_histories_event_id',
        ],
      );
      const bike = veloFactories.bikes.make();
      const created: EntityEventData = {
        entity: BIKE,
        id: bike.id,
        revision: 1,
        at: minute(1),
        by: { client: 'velo-workshop', user: LARS },
        isSystem: false,
        isolation: { branch: 'velo-kobenhavn' },
        values: { status: { after: 'in-stock' } },
      };
      const recorder = new HistoryRecorder();
      // In the process, with no event id: the copy is dropped by the key of its fields.
      const topic = entityNames.eventTopic(BIKE, 'record-created');
      await asl.run('event', () => recorder.handle(topic, created), {
        correlationId: 'req-stock-1',
      });
      await recorder.handle(topic, created);
      const updated = {
        topic: entityNames.eventTopic(BIKE, 'record-updated'),
        data: {
          ...created,
          revision: 2,
          at: minute(2),
          fields: ['status'],
          values: { status: { before: 'in-stock', after: 'rented' } },
        },
        headers: { [EVENT_ID_HEADER]: 'evt-pg-2' },
      };
      assert.equal(await recorder.take(updated), true);
      assert.equal(await recorder.take(updated), false);
      const page = await store.ofRecord(
        BIKE,
        bike.id,
        { limit: 1, offset: 1 },
        '{"branch":"velo-kobenhavn"}',
      );
      testMatch.same(page.pagination, { limit: 1, offset: 1, total: 2 });
      testMatch.like(page.items[0], {
        event: 'record-created',
        revision: 1,
        at: minute(1),
        by: { client: 'velo-workshop', user: LARS },
        isSystem: false,
        isolation: { branch: 'velo-kobenhavn' },
        correlationId: 'req-stock-1',
        values: { status: { after: 'in-stock' } },
      });
      assert.equal(await store.purge(new Date(minute(2))), 1);
      assert.equal(await store.purge(new Date()), 1);
    } finally {
      await sqls.find('admin')?.execute(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
      await app.stop();
    }
  });
});

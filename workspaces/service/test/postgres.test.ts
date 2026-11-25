import { afterAll, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';
import { packageAssets } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { brokers } from '@leyyo/broker';
import { BrokerMemory } from '@leyyo/broker/testing';
import { entityNames, type EntityEventData } from '@leyyo/entity';
import type { HistoryEntry, HistoryEvent } from '@leyyo/history-types';
import type { HttpReply } from '@leyyo/server';
import { sqls } from '@leyyo/sql';
import { SqlPostgres, type SqlPostgresOptions } from '@leyyo/sql-postgres';
import { vitestKit } from '@leyyo/test/vitest';
import { veloFactories, veloFqns, veloPeople } from '@leyyo/test-velo';
import '../src/index.ts';

type Json = Record<string, unknown>;

// Runs when the keys of a PostgreSQL server are set (`SQL_POSTGRES_HOST`, ...; CONTRIBUTING):
// the migrations and every statement of the store on the database of production.
const env = testTool.envOf('SQL_POSTGRES');
/** A schema of this run, so the tables of other tests on the same database are never touched. */
const SCHEMA = `history_test_${String(process.pid)}`;
const OPTIONS: SqlPostgresOptions = {
  host: env['host'] ?? '',
  database: env['database'] ?? '',
  user: env['user'] ?? '',
  ...(env['port'] === undefined ? {} : { port: Number(env['port']) }),
  ...(env['password'] === undefined ? {} : { password: env['password'] }),
};
const ASSETS = fileURLToPath(new URL('../src/assets', import.meta.url));
const BIKE = veloFqns.bike;
const LARS = veloPeople.find((p) => p.id === 'lars-ostergaard')?.id ?? '';

/** A minute of the morning of the tests. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 20, 9, n)).toISOString();

describe.skipIf(env['host'] === undefined)('PostgreSQL', () => {
  const app = vitestKit.useTestApp({
    config: { DEPLOY_ENV: 'test', HISTORY_ENTITIES: BIKE, SQL_MIGRATE_ON_START: 'true' },
    http: { contextPath: 'history-service' },
    setup: async () => {
      packageAssets.useAppDir(ASSETS);
      // A connection of its own makes the schema; the store's connection works in it.
      const admin = SqlPostgres.create('admin').configure(OPTIONS).attach();
      await admin.connect();
      await admin.execute(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
      SqlPostgres.create()
        .configure(OPTIONS)
        .native({ options: `-c search_path=${SCHEMA}` })
        .attach();
      BrokerMemory.create().configure({}).attach();
    },
  });

  // Runs before the kit stops the application (hooks run in reverse order).
  afterAll(async () => {
    await sqls.find('admin')?.execute(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  });

  const publish = async (event: HistoryEvent, data: EntityEventData): Promise<void> => {
    const broker = brokers.get();
    assert.ok(broker instanceof BrokerMemory);
    await broker.publish(entityNames.eventTopic(data.entity, event), { data });
    await broker.drain();
  };

  const listOf = (reply: HttpReply): { items: HistoryEntry[]; pagination: Json } => {
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    return reply.body as { items: HistoryEntry[]; pagination: Json };
  };

  const filter = (body: Json): Promise<HttpReply> =>
    app().inject({ method: 'POST', path: '/history-service/histories/filter', body });

  test('[history-t24] the events of a bike are kept once each and read back as they came', async () => {
    const bike = veloFactories.bikes.make();
    const payload = JSON.stringify({ v: 1, k: 'key-2026', data: 'ZnJhbWU=' });
    const created: EntityEventData = {
      entity: BIKE,
      id: bike.id,
      revision: 1,
      at: minute(1),
      by: { client: 'velo-workshop', user: LARS },
      isSystem: false,
      isolation: { branch: 'velo-kobenhavn' },
      values: { frameNumber: { after: payload, isProtected: true } },
    };
    await publish('record-created', created);
    await publish('record-created', created);
    await publish('record-updated', {
      ...created,
      revision: 2,
      at: minute(2),
      fields: ['status'],
      values: { status: { before: 'in-stock', after: 'rented' } },
    });
    await publish('record-removed', {
      entity: BIKE,
      id: bike.id,
      revision: 3,
      at: minute(3),
      by: {},
      isSystem: true,
    });
    const reply = await app().inject({
      method: 'GET',
      path: `/history-service/histories/${BIKE}/${bike.id}`,
      query: { limit: '2' },
    });
    const { items, pagination } = listOf(reply);
    testMatch.same(pagination, { limit: 2, offset: 0, total: 3 });
    testMatch.same(
      items.map((i) => [i.event, i.revision, i.at]),
      [
        ['record-removed', 3, minute(3)],
        ['record-updated', 2, minute(2)],
      ],
    );
    testMatch.like(items[0], { by: {}, isSystem: true });
    const first = listOf(
      await filter({
        where: [
          { name: 'recordId', op: 'ends', values: [bike.id.slice(-2)] },
          { name: 'entity', op: 'starts', values: ['velo.'] },
          { name: 'event', op: 'eq', values: ['record-created'] },
          { name: 'at', op: 'lt', values: ['2026-11-20T10:01:30+01:00'] },
          { name: 'isSystem', op: 'false' },
          { name: 'byUser', op: 'contains', values: ['ostergaard'] },
        ],
      }),
    );
    assert.equal(first.items.length, 1);
    testMatch.same(first.items[0]?.values, { frameNumber: { after: payload, isProtected: true } });
    testMatch.same(first.items[0]?.isolation, { branch: 'velo-kobenhavn' });
    const notLars = listOf(
      await filter({
        query: bike.id,
        where: [{ name: 'byUser', op: 'not-eq', values: [LARS] }],
        orderBy: [{ name: 'revision', direction: 'asc' }],
      }),
    );
    testMatch.same(
      notLars.items.map((i) => i.event),
      ['record-removed'],
    );
  });
});

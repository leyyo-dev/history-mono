import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { asl, DeveloperError, schemaSteps } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { entityNames, EVENT_ID_HEADER, type EntityEventData } from '@leyyo/entity';
import { HistoryRecorder, HistoryStore, type HistoryStoreOptions } from '@leyyo/history-store';
import { sqls } from '@leyyo/sql';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { testKit, type TestApp } from '@leyyo/test';
import { veloFactories, veloFqns, veloPeople } from '@leyyo/test-velo';

const BIKE = veloFqns.bike;
/** A mechanic of Velo's workshop, who writes the records in these tests. */
const LARS = veloPeople.find((p) => p.id === 'lars-ostergaard')?.id ?? '';

/** A minute of the morning of the tests. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 23, 9, n)).toISOString();

/**
 * An application of Velo's own that keeps the history in its process: SQLite in memory as its
 * connection `main`, the store attached with `options` (not at all for `undefined`), no broker and
 * no server.
 */
const shop = (
  options: HistoryStoreOptions | undefined,
  config: Record<string, string> = {},
): Promise<TestApp> =>
  testKit.app({
    config: { DEPLOY_ENV: 'test', ...config },
    setup: () => {
      SqlSqlite.create().configure({ file: ':memory:' }).attach();
      if (options !== undefined) {
        HistoryStore.create().configure(options).attach();
      }
    },
  });

/** The record events of a bike: created by Lars, then its status updated. */
const eventsOf = (id: string): [EntityEventData, EntityEventData] => {
  const created: EntityEventData = {
    entity: BIKE,
    id,
    revision: 1,
    at: minute(1),
    by: { client: 'velo-workshop', user: LARS },
    isSystem: false,
    values: { status: { after: 'in-stock' } },
  };
  const updated: EntityEventData = {
    ...created,
    revision: 2,
    at: minute(2),
    fields: ['status'],
    values: { status: { before: 'in-stock', after: 'rented' } },
  };
  return [created, updated];
};

describe('the history store in an application of its own', () => {
  test('[history-t76] an application that loads the store without attaching it does not start', async () => {
    const failure = await testTool.rejectionOf(shop(undefined));
    assert.ok(failure instanceof DeveloperError);
    assert.equal(failure.code, 'leyyo.history.store.not-attached');
    assert.match(String(failure.params['fix']), /HistoryStore\.create\(\)\.configure\(/);
    assert.equal(HistoryStore.isAttached, false);
  });

  test('[history-t77] the store makes its table at the start and keeps, pages, filters and purges entries', async () => {
    const app = await shop({ sql: 'main' });
    try {
      const store = app.get(HistoryStore);
      assert.equal(await store.hasTable(), true);
      // The step `history` of leyyo run core.schema finds nothing left to make.
      assert.ok(schemaSteps.list().some((s) => s.name === 'history'));
      testMatch.same(await store.planSchema(), []);
      const bike = veloFactories.bikes.make();
      const [created, updated] = eventsOf(bike.id);
      assert.equal(await store.add('record-created', created, { eventId: 'evt-1' }), true);
      assert.equal(await store.add('record-created', created, { eventId: 'evt-1' }), false);
      assert.equal(await store.add('record-updated', updated, { eventId: 'evt-2' }), true);
      const page = await store.ofRecord(BIKE, bike.id, { limit: 1, offset: 0 });
      testMatch.same(page.pagination, { limit: 1, offset: 0, total: 2 });
      testMatch.same(
        page.items.map((i) => [i.event, i.revision, i.at]),
        [['record-updated', 2, minute(2)]],
      );
      testMatch.like(page.items[0], {
        by: { client: 'velo-workshop', user: LARS },
        fields: ['status'],
        values: { status: { before: 'in-stock', after: 'rented' } },
      });
      const found = await store.find({
        limit: 20,
        offset: 0,
        where: [{ name: 'event', op: 'eq', values: ['record-created'] }],
      });
      testMatch.same(found.pagination, { limit: 20, offset: 0, total: 1 });
      assert.equal(found.items[0]?.recordId, bike.id);
      // Both entries are older than now; run again, the purge deletes nothing more.
      assert.equal(await store.purge(new Date()), 2);
      assert.equal(await store.purge(new Date()), 0);
    } finally {
      await app.stop();
    }
  });

  test('[history-t78] the recorder keeps an event handed over in the process, as an outbox handler or as a message', async () => {
    const app = await shop({ sql: 'main' });
    try {
      const recorder = new HistoryRecorder();
      const bike = veloFactories.bikes.make();
      const [created, updated] = eventsOf(bike.id);
      // As a handler of the entity outbox (no broker): the relay calls it in the context of the
      // request that wrote the record.
      await asl.run(
        'event',
        () => recorder.handle(entityNames.eventTopic(BIKE, 'record-created'), created),
        { correlationId: 'req-rental-1' },
      );
      // A copy delivered again is dropped by the key of its fields; another topic of the outbox
      // and data of another shape are skipped.
      await recorder.handle(entityNames.eventTopic(BIKE, 'record-created'), created);
      await recorder.handle(entityNames.lookupTopic(BIKE), created);
      await recorder.handle(entityNames.eventTopic(BIKE, 'record-updated'), { entity: BIKE });
      // As a message with its headers, the form a broker consumer hands over.
      const message = {
        topic: entityNames.eventTopic(BIKE, 'record-updated'),
        data: updated,
        headers: { [EVENT_ID_HEADER]: 'evt-updated', 'correlation-id': 'req-rental-2' },
      };
      assert.equal(await recorder.take(message), true);
      assert.equal(await recorder.take(message), false);
      const { items } = await app.get(HistoryStore).ofRecord(BIKE, bike.id, {
        limit: 20,
        offset: 0,
      });
      testMatch.same(
        items.map((i) => [i.event, i.correlationId]),
        [
          ['record-updated', 'req-rental-2'],
          ['record-created', 'req-rental-1'],
        ],
      );
      const { rows } = await sqls
        .get()
        .execute<{ event_id: string }>('SELECT event_id FROM histories ORDER BY revision', []);
      testMatch.same(rows, [
        { event_id: `key:${BIKE}|${bike.id}|1|record-created|` },
        { event_id: 'evt-updated' },
      ]);
    } finally {
      await app.stop();
    }
  });

  test('[history-t89] as an outbox handler the recorder keeps an event under the id the relay hands over: a record removed and created again keeps the events of both', async () => {
    const app = await shop({ sql: 'main' });
    try {
      const recorder = new HistoryRecorder();
      const store = app.get(HistoryStore);
      const topic = entityNames.eventTopic(BIKE, 'record-created');
      // The bike is created, removed and created again under its id: the second record starts at
      // revision 1 again, so its `record-created` has the fields of the first one's.
      const bike = veloFactories.bikes.make();
      const [created] = eventsOf(bike.id);
      const removed: EntityEventData = { ...created, revision: 2, at: minute(2) };
      delete (removed as { values?: unknown }).values;
      const again: EntityEventData = { ...created, at: minute(3) };
      await recorder.handle(topic, created, { eventId: 'evt-first' });
      // A second delivery of the same outbox row is dropped by its id.
      await recorder.handle(topic, created, { eventId: 'evt-first' });
      await recorder.handle(entityNames.eventTopic(BIKE, 'record-removed'), removed, {
        eventId: 'evt-removed',
      });
      await recorder.handle(topic, again, { eventId: 'evt-second' });
      const kept = await store.ofRecord(BIKE, bike.id, { limit: 20, offset: 0 });
      testMatch.same(
        kept.items.map((i) => [i.event, i.revision, i.at]),
        [
          ['record-created', 1, minute(3)],
          ['record-removed', 2, minute(2)],
          ['record-created', 1, minute(1)],
        ],
      );
      const { rows } = await sqls.get().execute<{
        event_id: string;
      }>('SELECT event_id FROM histories WHERE record_id = ? ORDER BY at', [bike.id]);
      testMatch.same(
        rows.map((r) => r.event_id),
        ['evt-first', 'evt-removed', 'evt-second'],
      );
      // Without the id (a relay of an older @leyyo/entity, a call by hand) the key of the fields
      // stands in, and the event of the second record is taken for a copy of the first one's.
      const other = veloFactories.bikes.make();
      const [first] = eventsOf(other.id);
      await recorder.handle(topic, first);
      await recorder.handle(topic, { ...first, at: minute(3) });
      const fallback = await store.ofRecord(BIKE, other.id, { limit: 20, offset: 0 });
      testMatch.same(
        fallback.items.map((i) => [i.event, i.at]),
        [['record-created', minute(1)]],
      );
    } finally {
      await app.stop();
    }
  });

  test('[history-t80] where the start makes no schema a missing table stops it, unless the migrations of the application own the table', async () => {
    const failure = await testTool.rejectionOf(shop({ sql: 'main' }, { SCHEMA_ON_START: 'false' }));
    assert.ok(failure instanceof DeveloperError);
    assert.equal(failure.code, 'leyyo.history.store.missing-table');
    assert.match(String(failure.params['fix']), /leyyo run core\.schema/);
    // A table of an older shape, without the newest column, counts as missing too.
    const older = await testTool.rejectionOf(
      testKit.app({
        config: { DEPLOY_ENV: 'test', SCHEMA_ON_START: 'false' },
        setup: async () => {
          const db = SqlSqlite.create().configure({ file: ':memory:' }).attach();
          await db.connect();
          await db.execute('CREATE TABLE histories (id TEXT PRIMARY KEY, entity TEXT)', []);
          HistoryStore.create().configure({ sql: db }).attach();
        },
      }),
    );
    assert.ok(older instanceof DeveloperError);
    assert.equal(older.code, 'leyyo.history.store.missing-table');
    // With `table: 'migrations'` the store leaves the table to the application: it starts, and
    // its schema step plans nothing.
    const app = await shop({ sql: 'main', table: 'migrations' });
    try {
      const store = app.get(HistoryStore);
      assert.equal(await store.hasTable(), false);
      testMatch.same(await store.planSchema(), []);
      await store.applySchema();
      assert.equal(await store.hasTable(), false);
    } finally {
      await app.stop();
    }
  });
});

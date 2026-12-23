import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { DeveloperError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { entityNames } from '@leyyo/entity';
import { HistoryReader, historyRoutes, type HistoryReaderOptions } from '@leyyo/history-reader';
import { HistoryRecorder, HistoryStore } from '@leyyo/history-store';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { testKit, type TestApp } from '@leyyo/test';
import { veloFactories, veloFqns } from '@leyyo/test-velo';

const BIKE = veloFqns.bike;

/** A minute of the morning of the tests. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 23, 9, n)).toISOString();

/**
 * Velo's workshop as an application of its own that reads the history only in its process: no
 * routes, no security provider, no `@leyyo/protect` (this file never imports it). The reader is
 * attached with `options`, not at all for `undefined`.
 */
const workshop = (options: HistoryReaderOptions | undefined): Promise<TestApp> =>
  testKit.app({
    config: { DEPLOY_ENV: 'test' },
    http: { contextPath: 'velo-workshop' },
    setup: () => {
      SqlSqlite.create().configure({ file: ':memory:' }).attach();
      HistoryStore.create().configure({ sql: 'main' }).attach();
      if (options !== undefined) {
        HistoryReader.create().configure(options).attach();
      }
    },
  });

describe('the history reader in the process', () => {
  test('[history-t85] the start names what is missing: a reader that is not attached, a key ring that reveal: required needs', async () => {
    const unattached = await testTool.rejectionOf(workshop(undefined));
    assert.ok(unattached instanceof DeveloperError);
    assert.equal(unattached.code, 'leyyo.history.reader.not-attached');
    assert.match(String(unattached.params['fix']), /HistoryReader\.create\(\)\.configure\(/);
    const failure = await testTool.rejectionOf(workshop({ reveal: 'required' }));
    assert.ok(failure instanceof DeveloperError);
    assert.equal(failure.code, 'leyyo.history.reader.no-key-ring');
    assert.match(String(failure.params['fix']), /@leyyo\/protect/);
  });

  test('[history-t86] without routes() no route is opened; the reader answers pages in the process and keeps payloads with reveal: off', async () => {
    const app = await workshop({ reveal: 'off' });
    try {
      assert.equal(historyRoutes.controller, undefined);
      const bike = veloFactories.bikes.make();
      const recorder = new HistoryRecorder();
      const payload = JSON.stringify({ v: 1, k: 'key-2026', data: 'ZnJhbWU=' });
      for (const revision of [1, 2, 3]) {
        await recorder.handle(
          entityNames.eventTopic(BIKE, revision === 1 ? 'record-created' : 'record-updated'),
          {
            entity: BIKE,
            id: bike.id,
            revision,
            at: minute(revision),
            by: { client: 'velo-workshop' },
            values: { frameNumber: { after: payload, isProtected: true } },
          },
        );
      }
      const reply = await app.inject({
        method: 'GET',
        path: `/velo-workshop/histories/${BIKE}/${bike.id}`,
      });
      assert.equal(reply.status, 404);
      const reader = app.get(HistoryReader);
      // The page of the rule: 20 without a limit, corrected into range, never refused.
      const all = await reader.record({ entity: BIKE, recordId: bike.id });
      testMatch.same(all.pagination, { limit: 20, offset: 0, total: 3 });
      const page = await reader.record({ entity: BIKE, recordId: bike.id, limit: 0, offset: 2 });
      testMatch.same(page.pagination, { limit: 1, offset: 2, total: 3 });
      testMatch.same(
        page.items.map((i) => [i.event, i.revision]),
        [['record-created', 1]],
      );
      testMatch.same(page.items[0]?.values, {
        frameNumber: { after: payload, isProtected: true },
      });
      const found = await reader.filter({
        where: [{ name: 'event', op: 'eq', values: ['record-updated'] }],
        orderBy: [{ name: 'at', direction: 'asc' }],
        limit: 5000,
      });
      testMatch.same(found.pagination, { limit: 100, offset: 0, total: 2 });
      testMatch.same(
        found.items.map((i) => i.revision),
        [2, 3],
      );
    } finally {
      await app.stop();
    }
  });
});

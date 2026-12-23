import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { randomBytes } from 'node:crypto';
import { DeveloperError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { entityNames } from '@leyyo/entity';
import { HistoryReader, historyRoutes, type HistoryReaderOptions } from '@leyyo/history-reader';
import { HistoryRecorder, HistoryStore } from '@leyyo/history-store';
import type { HistoryEntry } from '@leyyo/history-types';
import { dataProtection } from '@leyyo/protect';
import { TestSecurityProvider } from '@leyyo/security/testing';
import type { HttpReply } from '@leyyo/server';
import { SqlSqlite } from '@leyyo/sql-sqlite';
import { testKit, type TestApp } from '@leyyo/test';
import { veloFactories, veloFqns, veloPeople } from '@leyyo/test-velo';

type Json = Record<string, unknown>;

const ORDER = veloFqns.order;
/** A member of Velo's staff, the caller of the routes. */
const DEFNE = veloPeople.find((p) => p.id === 'defne-yildiz')?.id ?? veloPeople[0]?.id ?? '';
const READ = 'history:read';
const READ_PROTECTED = 'history:read-protected';

/** A minute of the morning of the tests. */
const minute = (n: number): string => new Date(Date.UTC(2026, 10, 23, 9, n)).toISOString();

/**
 * Velo's shop as an application of its own, with no history service and no broker: SQLite in
 * memory, the store, the reader with the routes of `HistoryApi` under the shop's context path,
 * and the security provider of its IAM when `isSecured`.
 */
const shop = (options: HistoryReaderOptions, isSecured = true): Promise<TestApp> =>
  testKit.app({
    config: { DEPLOY_ENV: 'test', PROTECT_MASTER_KEYS: randomBytes(32).toString('base64') },
    http: { contextPath: 'velo-shop' },
    setup: () => {
      SqlSqlite.create().configure({ file: ':memory:' }).attach();
      dataProtection.attachMemory();
      HistoryStore.create().configure({ sql: 'main' }).attach();
      HistoryReader.create().configure(options).routes().attach();
      if (isSecured) {
        TestSecurityProvider.create()
          .test({ identity: { sub: DEFNE, permissions: [READ] } })
          .attach();
      }
    },
  });

/** Sends a request to the shop as the caller of `permissions`. */
const send = (
  app: TestApp,
  method: 'GET' | 'POST',
  path: string,
  permissions: string[],
  body?: Json,
): Promise<HttpReply> =>
  app.inject({
    method,
    path: `/velo-shop${path}`,
    ...(body === undefined ? {} : { body }),
    headers: TestSecurityProvider.header({ sub: DEFNE, permissions }),
  });

/** The list answer of a reply. */
const listOf = (reply: HttpReply): { items: HistoryEntry[]; pagination: Json } => {
  assert.equal(reply.status, 200, JSON.stringify(reply.body));
  return reply.body as { items: HistoryEntry[]; pagination: Json };
};

describe('the routes of the history on the application of the developer', () => {
  test('[history-t83] the routes are never open: without a security provider the application does not start', async () => {
    const failure = await testTool.rejectionOf(shop({ reveal: 'off' }, false));
    assert.ok(failure instanceof DeveloperError);
    assert.equal(failure.code, 'leyyo.security.provider.none');
    // The controller exists only because the setup asked for the routes.
    assert.equal(historyRoutes.controller?.name, 'HistoryController');
  });

  test('[history-t84] the routes answer pages to a caller with history:read, and protected values in clear with history:read-protected', async () => {
    const app = await shop({ reveal: 'required' });
    try {
      const order = veloFactories.orders.make();
      // A payload as entity-mono makes the value of a `@Pii` field in the history.
      const payload = dataProtection
        .forPurpose('entity')
        .forPurpose('history')
        .forPurpose(ORDER)
        .forPurpose('email')
        .protect(JSON.stringify('arda@velo.example'));
      const recorder = new HistoryRecorder();
      const created = {
        entity: ORDER,
        id: order.id,
        revision: 1,
        at: minute(1),
        by: { client: 'velo-web-shop', actor: 'checkout' },
        values: { email: { after: payload, isProtected: true }, total: { after: 1499 } },
      };
      await recorder.handle(entityNames.eventTopic(ORDER, 'record-created'), created);
      await recorder.handle(entityNames.eventTopic(ORDER, 'record-updated'), {
        ...created,
        revision: 2,
        at: minute(2),
        fields: ['total'],
        values: { total: { before: 1499, after: 1299 } },
      });
      const path = `/histories/${ORDER}/${order.id}`;
      // No permission, another permission: refused on both routes. glo:read reads every service.
      assert.equal((await send(app, 'GET', path, [])).status, 403);
      assert.equal(
        (await send(app, 'POST', '/histories/filter', [READ_PROTECTED], {})).status,
        403,
      );
      assert.equal((await send(app, 'GET', path, ['glo:read'])).status, 200);
      // Pages by limit and offset, the newest first; a limit out of range is corrected.
      const page = listOf(await send(app, 'GET', `${path}?limit=1&offset=1`, [READ]));
      testMatch.same(page.pagination, { limit: 1, offset: 1, total: 2 });
      testMatch.same(page.items[0]?.values, {
        email: { after: payload, isProtected: true },
        total: { after: 1499 },
      });
      const wide = listOf(await send(app, 'GET', `${path}?limit=5000`, [READ]));
      testMatch.same(wide.pagination, { limit: 100, offset: 0, total: 2 });
      // The filter route, and the protected value in clear for the caller allowed to see it.
      const where = { where: [{ name: 'event', op: 'eq', values: ['record-created'] }] };
      const found = listOf(
        await send(app, 'POST', '/histories/filter?limit=10', [READ, READ_PROTECTED], where),
      );
      testMatch.same(found.pagination, { limit: 10, offset: 0, total: 1 });
      testMatch.same(found.items[0]?.values, {
        email: { after: 'arda@velo.example', isProtected: true, isRevealed: true },
        total: { after: 1499 },
      });
    } finally {
      await app.stop();
    }
  });
});

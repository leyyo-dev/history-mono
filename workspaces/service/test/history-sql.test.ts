import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { BadRequestError, DeveloperError } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';
import {
  HttpFilterCondition,
  HttpFilterGroup,
  HttpFilterOrder,
  HttpFilterRequest,
} from '@leyyo/common-http';
import { HistorySql } from '../src/history/history-sql.ts';

/** A condition as the pipeline builds it from a body. */
const condition = (name: string, op: string, values?: unknown[]): HttpFilterCondition =>
  Object.assign(new HttpFilterCondition(), {
    name,
    op,
    ...(values === undefined ? {} : { values }),
  });

/** A filter request with these conditions, as the pipeline builds it from a body. */
const filterOf = (...where: (HttpFilterCondition | HttpFilterGroup)[]): HttpFilterRequest =>
  Object.assign(new HttpFilterRequest(), { where });

describe('the statements of a database', () => {
  test('[history-t20] only PostgreSQL and SQLite are taken', () => {
    assert.throws(
      () => new HistorySql('mysql'),
      (e: unknown) =>
        e instanceof DeveloperError && e.code === 'leyyo.history.service.unsupported-database',
    );
  });

  test('[history-t21] PostgreSQL numbers its parameters and keeps booleans; SQLite takes ? and 1 / 0', () => {
    const pg = new HistorySql('postgres');
    const insert = pg.insert(Array.from({ length: 16 }, (_, i) => i));
    assert.match(insert.sql, /VALUES \(\$1, \$2, .*\$16\) ON CONFLICT/);
    assert.equal(pg.bool(true), true);
    const sqlite = new HistorySql('sqlite');
    assert.match(sqlite.insert([1, 2]).sql, /VALUES \(\?, \?\)/);
    assert.equal(sqlite.bool(true), 1);
  });

  test('[history-t22] the page takes its limit and offset after the parameters of the filter', () => {
    const pg = new HistorySql('postgres');
    const parts = pg.ofFilter(filterOf(condition('entity', 'starts', ['velo.'])));
    const page = pg.page(parts, 20, 40);
    assert.match(page.sql, /length\(CAST\(\$1 AS TEXT\)\)\) = \$2 .*LIMIT \$3 OFFSET \$4$/);
    testMatch.same(page.params, ['velo.', 'velo.', 20, 40]);
    testMatch.same(pg.count(parts).params, ['velo.', 'velo.']);
  });

  test('[history-t23] every value is a parameter, a time is kept in UTC, the opposite holds for an empty column', () => {
    const sqlite = new HistorySql('sqlite');
    const parts = sqlite.ofFilter(
      filterOf(
        condition('byUser', 'not-in', ["x'); DROP TABLE histories; --"]),
        condition('at', 'gte', ['2026-11-20T12:00:00+03:00']),
        condition('isSystem', 'eq', [false]),
      ),
    );
    assert.ok(!parts.where.includes('DROP'));
    assert.match(parts.where, /NOT COALESCE\(\(by_user IN \(\?\)\), FALSE\)/);
    testMatch.same(parts.params, ["x'); DROP TABLE histories; --", '2026-11-20T09:00:00.000Z', 0]);
    assert.equal(parts.orderBy, 'ORDER BY at DESC, revision DESC, id');
  });

  test('[history-t31] a refusal is a BadRequestError whose message names the problem, its params keep the path', () => {
    const sql = new HistorySql('sqlite');
    const refuses = (input: HttpFilterRequest, message: RegExp, field: string): void => {
      assert.throws(
        () => sql.ofFilter(input),
        (e: unknown) =>
          e instanceof BadRequestError && message.test(e.message) && e.params['field'] === field,
      );
    };
    refuses(
      filterOf(condition('byClient', 'eq', ['x'])),
      /^where\.0\.name is not a field the filter takes; it takes entity, recordId, .*correlationId, isolation$/,
      'where.0.name',
    );
    refuses(
      filterOf(condition('isSystem', 'starts', ['t'])),
      /^where\.0\.op is not an operator of isSystem; it takes eq, not-eq, true, false$/,
      'where.0.op',
    );
    refuses(
      filterOf(condition('correlationId', 'contains', ['x'])),
      /^where\.0\.op is not an operator of correlationId; it takes eq, in$/,
      'where.0.op',
    );
    refuses(
      filterOf(condition('at', 'gte', ['yesterday'])),
      /^where\.0\.values do not fit gte on at: one value, ISO 8601 times$/,
      'where.0.values',
    );
    refuses(
      filterOf(condition('event', 'in', [])),
      /^where\.0\.values do not fit in on event: one or more values, events of HistoryEvent$/,
      'where.0.values',
    );
    refuses(
      Object.assign(new HttpFilterRequest(), {
        orderBy: [Object.assign(new HttpFilterOrder(), { name: 'at', direction: 'up' })],
      }),
      /^orderBy\.0\.direction is asc or desc$/,
      'orderBy.0.direction',
    );
  });

  test('[history-t33] the correlation id is found by eq and in, as parameters', () => {
    const pg = new HistorySql('postgres');
    const parts = pg.ofFilter(filterOf(condition('correlationId', 'in', ['req-1', 'req-2'])));
    assert.equal(parts.where, 'WHERE correlation_id IN ($1, $2)');
    testMatch.same(parts.params, ['req-1', 'req-2']);
    assert.equal(
      pg.ofFilter(filterOf(condition('correlationId', 'eq', ['req-1']))).where,
      'WHERE correlation_id = $1',
    );
  });
});

describe('groups of a filter', () => {
  test('[history-t45] a group joins its conditions with OR in parentheses; it needs two', () => {
    const pg = new HistorySql('postgres');
    const group = Object.assign(new HttpFilterGroup(), {
      or: [
        condition('event', 'eq', ['record-created']),
        condition('event', 'eq', ['record-removed']),
      ],
    });
    const parts = pg.ofFilter(filterOf(group, condition('entity', 'eq', ['velo.Bike'])));
    assert.match(parts.where, /^WHERE \(\(.*\$1.*\) OR \(.*\$2.*\)\) AND .*\$3/);
    testMatch.same(parts.params, ['record-created', 'record-removed', 'velo.Bike']);
    const alone = Object.assign(new HttpFilterGroup(), { or: [condition('event', 'eq', ['x'])] });
    assert.throws(() => pg.ofFilter(filterOf(alone)), BadRequestError);
  });
});

import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { DeveloperError } from '@leyyo/core';
import { testMatch } from '@leyyo/core/testing';
import { HttpFilterCondition, HttpFilterRequest } from '@leyyo/common-http';
import { HistorySql } from '../src/history/history-sql.ts';

/** A condition as the pipeline builds it from a body. */
const condition = (name: string, op: string, values?: unknown[]): HttpFilterCondition =>
  Object.assign(new HttpFilterCondition(), {
    name,
    op,
    ...(values === undefined ? {} : { values }),
  });

/** A filter request with these conditions, as the pipeline builds it from a body. */
const filterOf = (...where: HttpFilterCondition[]): HttpFilterRequest =>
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
});

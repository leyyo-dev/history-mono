import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { resolveType, stereotypes } from '@leyyo/core';
import { HistoryApi, HistoryRemote } from '@leyyo/history-contracts';

describe('the contract and its remote', () => {
  test('[history-t6] the remote extends the contract and is a remote', () => {
    assert.ok(HistoryRemote.prototype instanceof HistoryApi);
    assert.equal(stereotypes.of(HistoryRemote)?.kind, 'remote');
  });

  test('[history-t7] the record events of the types package are a registered literal', () => {
    assert.equal(resolveType('leyyo.history.HistoryEvent').name, 'leyyo.history.HistoryEvent');
  });
});

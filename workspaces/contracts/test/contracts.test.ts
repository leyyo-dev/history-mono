import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { resolveType, stereotypes } from '@leyyo/core';
import { HistoryApi, HistoryRemote } from '@leyyo/history-contracts';

describe('[1.1] the contract and its remote', () => {
  test('[1.1.1] the remote extends the contract and is a remote', () => {
    assert.ok(HistoryRemote.prototype instanceof HistoryApi);
    assert.equal(stereotypes.of(HistoryRemote)?.kind, 'remote');
  });

  test('[1.1.2] the record events of the types package are a registered literal', () => {
    assert.equal(resolveType('leyyo.history.HistoryEvent').name, 'leyyo.history.HistoryEvent');
  });
});

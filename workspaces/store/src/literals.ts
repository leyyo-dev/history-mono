// The literals of the package get their FQNs here (the literal files hold only their lists):
// their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { HistoryTableSourceItems } from './history-table-source.ts';
import { FQN } from './namespace.ts';

defineLiteral(HistoryTableSourceItems, FQN.of('HistoryTableSource'));

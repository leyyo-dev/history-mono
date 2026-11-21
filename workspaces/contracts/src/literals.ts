// The literals of the monorepo get their FQNs here: `@leyyo/history-types` has no `@leyyo/core`,
// so its literals are registered by this package (the leyyo rule `lit.1.4`). Their texts ship
// with the types package (`src/assets/i18n/en.json` there).
import { defineLiteral } from '@leyyo/core';
import { HistoryEventItems } from '@leyyo/history-types';
import { FQN } from './namespace.ts';

defineLiteral(HistoryEventItems, FQN.of('HistoryEvent'));

import { guardSuite } from '@leyyo/test/vitest';

guardSuite(2, '@leyyo/history-contracts', () => import('@leyyo/history-contracts'));

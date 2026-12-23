// The application without its start: its consumer and its hosts over the store and the reader of
// the history (`@leyyo/history-store`, `@leyyo/history-reader`, attached by `HistoryAppSetup`).
// `main.ts` starts it; tests import this file and mount what they need.
import './guard.ts';
import './literals.ts';
// The migrations of src/assets/migrations run at bootstrap with SQL_MIGRATE_ON_START=true.
import '@leyyo/sql-migrate';

export { HistoryAppSetup } from './app-setup.service.ts';
export { HistoryConfig } from './config/history.config.ts';
export { HistoryConsumer } from './history/history-consumer.service.ts';
export { historyHubEntities } from './history/history-hub-entities.ts';
export { HistoryRetentionScheduler } from './history/history-retention.scheduler.ts';
// The store, from its package: tests and tasks of the application read it from the container.
export { HistoryStore } from '@leyyo/history-store';

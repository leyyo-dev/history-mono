import { config, Injectable, logger, OnBootstrap, provider } from '@leyyo/core';
import { BrokerHost, brokers } from '@leyyo/broker';
import { HistoryReader } from '@leyyo/history-reader';
import { HistoryStore } from '@leyyo/history-store';
import { SchedulerHost, SchedulerProvider, schedulers } from '@leyyo/scheduler';
import { CronerProvider } from '@leyyo/scheduler-croner';
import { HttpServerProvider } from '@leyyo/server';
import { NodeHttpProvider } from '@leyyo/server-node';
import { SqlHost, sqls } from '@leyyo/sql';
import { SQL_POSTGRES_CONFIG, SqlPostgres } from '@leyyo/sql-postgres';
import { HistoryConfig } from './config/history.config.ts';
import { PrjConfig } from './config/prj.config.ts';
import { FQN } from './namespace.ts';

const log = logger.named(FQN.of('HistoryAppSetup'));

/**
 * Attaches what the application runs on once its config is loaded, before the hosts open them:
 * the HTTP server on `PORT` under `PRJ_CONTEXT_PATH`, the PostgreSQL connection `main`
 * (`SQL_POSTGRES_*`) and the broker of `HISTORY_BROKER_DRIVER` (its package is loaded only then;
 * it reads its own `BROKER_*` keys), the scheduler of the retention purge (croner, runs in
 * memory), and the history itself: the store of `@leyyo/history-store` on the connection `main`
 * (its table made by the migrations of this application) and the reader of
 * `@leyyo/history-reader` with the routes of `HistoryApi`. What is attached before the start is
 * kept: the in-memory server, the SQLite database and the memory broker the tests attach.
 *
 * The security provider the routes need and the key ring that opens protected values are not
 * attached here: the service cannot know the IAM or the key store of the writers (design
 * section 6). Without a security provider the start stops (`leyyo.security.provider.none`).
 */
@Injectable()
export class HistoryAppSetup {
  /** Attaches the HTTP server, the database and the broker, unless they are attached already. */
  @OnBootstrap({ before: [SqlHost, BrokerHost, SchedulerHost] })
  async attach(): Promise<void> {
    if (provider.find(HttpServerProvider) === undefined) {
      const prj = config.get(PrjConfig);
      NodeHttpProvider.create().http({ host: prj.host, contextPath: prj.contextPath }).attach();
    }
    if (sqls.find() === undefined) {
      SqlPostgres.create().configure(SQL_POSTGRES_CONFIG).attach();
    }
    if (brokers.find() === undefined) {
      await this._attachBroker();
    }
    this._attachScheduler();
    this._attachHistory();
  }

  /**
   * The store and the reader of the history, the packages an application of its own would attach
   * (history-44): the table `histories` on the connection `main`, made by the migrations of
   * `src/assets/migrations` (`table: 'migrations'`, so the store's schema step leaves it alone);
   * the routes of `HistoryApi`, with protected values opened when a key ring is there
   * (`reveal: 'when-ready'`, the behaviour since history-1). What is attached before the start is
   * kept.
   */
  private _attachHistory(): void {
    if (!HistoryStore.isAttached) {
      HistoryStore.create().configure({ sql: 'main', table: 'migrations' }).attach();
    }
    if (!HistoryReader.isAttached) {
      HistoryReader.create().configure({ reveal: 'when-ready' }).routes().attach();
    }
  }

  /**
   * The scheduler of the retention purge (`HistoryRetentionScheduler`): croner times it, and its
   * runs are kept in memory, since the purge is an idempotent delete by time that every pod may
   * run; no store of runs is needed (history-3). What is attached before the start is kept.
   */
  private _attachScheduler(): void {
    if (schedulers.find() === undefined) {
      schedulers.attachMemory('main', {
        memory: { reason: 'the history purge is an idempotent delete that every pod may run' },
      });
    }
    if (provider.find(SchedulerProvider) === undefined) {
      CronerProvider.create().attach();
    }
  }

  /** Attaches the broker `main` of the configured driver. */
  private async _attachBroker(): Promise<void> {
    const { brokerDriver } = config.get(HistoryConfig);
    switch (brokerDriver) {
      case 'kafka': {
        const { BrokerKafka, BROKER_KAFKA_CONFIG } = await import('@leyyo/broker-kafka');
        BrokerKafka.create().configure(BROKER_KAFKA_CONFIG).attach();
        break;
      }
      case 'nats': {
        const { BrokerNats, BROKER_NATS_CONFIG } = await import('@leyyo/broker-nats');
        BrokerNats.create().configure(BROKER_NATS_CONFIG).attach();
        break;
      }
      case 'rabbitmq': {
        const { BrokerRabbitmq, BROKER_RABBITMQ_CONFIG } = await import('@leyyo/broker-rabbitmq');
        BrokerRabbitmq.create().configure(BROKER_RABBITMQ_CONFIG).attach();
        break;
      }
    }
    log.info('history broker attached', { driver: brokerDriver });
  }
}

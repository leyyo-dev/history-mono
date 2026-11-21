import { config, Injectable, logger, OnBootstrap, provider } from '@leyyo/core';
import { BrokerHost, brokers } from '@leyyo/broker';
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
 * the HTTP server on `PRJ_PORT` under `PRJ_CONTEXT_PATH`, the PostgreSQL connection `main`
 * (`SQL_POSTGRES_*`) and the broker of `HISTORY_BROKER_DRIVER` (its package is loaded only then;
 * it reads its own `BROKER_*` keys). What is attached before the start is kept: the in-memory
 * server, the SQLite database and the memory broker the tests attach.
 */
@Injectable()
export class HistoryAppSetup {
  /** Attaches the HTTP server, the database and the broker, unless they are attached already. */
  @OnBootstrap({ before: [SqlHost, BrokerHost] })
  async attach(): Promise<void> {
    if (provider.find(HttpServerProvider) === undefined) {
      const prj = config.get(PrjConfig);
      NodeHttpProvider.create()
        .http({ port: prj.port, host: prj.host, contextPath: prj.contextPath })
        .attach();
    }
    if (sqls.find() === undefined) {
      SqlPostgres.create().configure(SQL_POSTGRES_CONFIG).attach();
    }
    if (brokers.find() === undefined) {
      await this._attachBroker();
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

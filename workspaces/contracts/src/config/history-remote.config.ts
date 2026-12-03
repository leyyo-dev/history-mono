import { Config, Field, Url } from '@leyyo/core';
import { FQN } from '../namespace.ts';

/**
 * Where `HistoryRemote` sends its calls (`HISTORY_REMOTE_*`). On demand: only a service that calls
 * the history service through the remote needs its keys.
 */
@Config(FQN.of('HistoryRemoteConfig'), { prefix: 'HISTORY_REMOTE', onDemand: true })
export class HistoryRemoteConfig {
  /**
   * `HISTORY_REMOTE_BASE_URL`: the address of the history service with its context path
   * (`http://history-service:7252/history-service`).
   */
  @Field('leyyo.core.PlainText')
  @Url()
  baseUrl!: string;
}

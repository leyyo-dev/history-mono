import { config } from '@leyyo/core';
import { Remote } from '@leyyo/http';
import { HistoryRemoteConfig } from './config/history-remote.config.ts';
import { HistoryApi } from './history.api.ts';

/**
 * Calls `HistoryApi` of the history service, at `HISTORY_REMOTE_BASE_URL`; each call waits at most
 * 5 seconds.
 */
@Remote({ baseUrl: () => config.get(HistoryRemoteConfig).baseUrl, timeoutMs: 5000 })
export class HistoryRemote extends HistoryApi {}

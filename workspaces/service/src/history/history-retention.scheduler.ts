import { config, Inject } from '@leyyo/core';
import { BaseScheduler, Scheduler, type SchedulerContext } from '@leyyo/scheduler';
import { HistoryConfig } from '../config/history.config.ts';
import { HistoryStore } from './history-store.service.ts';

const DAY_MS = 86_400_000;

/**
 * The retention purge (`HISTORY_RETENTION_DAYS`): every day at 03:00 UTC it deletes the entries
 * whose event is older than the retention. Off while the retention is `0`. The delete is idempotent,
 * so the runs are kept in memory and every pod may run it (`HistoryAppSetup`).
 */
@Scheduler({
  pattern: '0 3 * * *',
  timezone: 'UTC',
  isEnabled: () => config.get(HistoryConfig).retentionDays > 0,
  description: 'Deletes the history entries older than HISTORY_RETENTION_DAYS',
})
export class HistoryRetentionScheduler extends BaseScheduler<{ deleted: number }> {
  @Inject(HistoryStore)
  private accessor _store!: HistoryStore;

  /**
   *
   */
  override async run(ctx: SchedulerContext): Promise<{ deleted: number }> {
    const { retentionDays } = config.get(HistoryConfig);
    if (retentionDays <= 0 || ctx.isDryRun) {
      return { deleted: 0 };
    }
    const before = new Date(ctx.scheduledAt.getTime() - retentionDays * DAY_MS);
    return { deleted: await this._store.purge(before) };
  }
}

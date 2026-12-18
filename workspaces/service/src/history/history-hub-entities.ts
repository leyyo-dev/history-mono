import { hub, logger, systemInfo, testResets } from '@leyyo/core';
import { FQN } from '../namespace.ts';

const log = logger.named(FQN.of('HistoryHubEntities'));

/** What a listener of the entities hears: nothing; it reads `historyHubEntities.entities`. */
type EntitiesListener = () => void;

/**
 * The entities whose history the hub of the application (`hub` of `@leyyo/core`, the central
 * application behind it) names, besides `HISTORY_ENTITIES` (history-4). Its area `history`:
 *
 * | Channel                   | Direction             | Data                                          |
 * | ------------------------- | --------------------- | --------------------------------------------- |
 * | `history.entities`        | request, at start     | asks `{ service }`, answers `{ entities }`    |
 * | `history.entity-appeared` | downstream, every pod | `{ entity }`: the FQN of an entity to follow |
 *
 * The answer at start is the whole list and replaces what the hub named before; an entity that
 * appears is added. Without a hub transport nothing comes and the service keeps the history of
 * `HISTORY_ENTITIES` alone. Data of another shape is logged and skipped.
 */
class HistoryHubEntities {
  private readonly _entities = new Set<string>();
  private readonly _listeners = new Set<EntitiesListener>();

  /** The FQNs the hub named, in the order they came. */
  get entities(): readonly string[] {
    return [...this._entities];
  }

  /** Listens to a change of the list; returns what stops listening. */
  onChange(listener: EntitiesListener): () => void {
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  /** Takes the whole list of the hub (the answer of `history.entities`). */
  replace(answer: unknown): void {
    const entities = this._listOf(answer);
    if (entities === undefined) {
      log.warn('the entities of the hub are not a list of FQNs; skipped', {
        channel: 'history.entities',
      });
      return;
    }
    const isSame =
      entities.length === this._entities.size && entities.every((e) => this._entities.has(e));
    if (isSame) {
      return;
    }
    this._entities.clear();
    entities.forEach((e) => this._entities.add(e));
    this._notify();
  }

  /** Adds an entity that appeared (`history.entity-appeared`). */
  add(data: unknown): void {
    const entity = this._fqnOf((data as { entity?: unknown } | null)?.entity);
    if (entity === undefined) {
      log.warn('an entity of the hub is not an FQN; skipped', {
        channel: 'history.entity-appeared',
      });
      return;
    }
    if (this._entities.has(entity)) {
      return;
    }
    this._entities.add(entity);
    log.info('an entity appeared on the hub', { entity });
    this._notify();
  }

  /** Forgets the entities and the listeners. Only for tests. */
  $testReset(): void {
    this._entities.clear();
    this._listeners.clear();
  }

  /** Tells every listener; one that fails is logged and the others go on. */
  private _notify(): void {
    for (const listener of this._listeners) {
      try {
        listener();
      } catch (e) {
        log.error('a listener of the hub entities failed', { error: e });
      }
    }
  }

  /** The FQNs of `{ entities: [...] }`, or `undefined` for data of another shape. */
  private _listOf(answer: unknown): string[] | undefined {
    const list = (answer as { entities?: unknown } | null)?.entities;
    if (!Array.isArray(list)) {
      return undefined;
    }
    const entities = list.map((e) => this._fqnOf(e));
    return entities.every((e) => e !== undefined) ? [...new Set(entities)] : undefined;
  }

  /** A text that is not empty, trimmed; `undefined` otherwise. */
  private _fqnOf(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
  }
}

/** The entities the hub names for the history. */
export const historyHubEntities = new HistoryHubEntities();

hub.area({
  name: 'history',
  resync: {
    channel: 'history.entities',
    isOn: () => true,
    request: () => ({ service: systemInfo.serviceName }),
    apply: (answer) => {
      historyHubEntities.replace(answer);
    },
  },
  channels: [
    {
      channel: 'history.entity-appeared',
      mode: 'broadcast',
      apply: (data) => {
        historyHubEntities.add(data);
      },
    },
  ],
});

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.history.service.hub-entities', () => {
  historyHubEntities.$testReset();
});

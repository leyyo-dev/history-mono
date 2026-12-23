import { createHash } from 'node:crypto';
import { Injectable, logger, permissionCheck } from '@leyyo/core';
import type { HistoryEntry, HistoryValue } from '@leyyo/history-types';
import { historyReaderAttachment } from './history-reader-attachment.ts';
import { FQN } from './namespace.ts';

const log = logger.named(FQN.of('HistoryReveal'));

/**
 * The key under which `@leyyo/protect` keeps its `dataProtection` on `globalThis`
 * (`DATA_PROTECTION_KEY`). The reader never imports the package: importing it makes its key ring
 * a part of the start, and an application that keeps the payloads (`reveal: 'off'`) needs none.
 */
const DATA_PROTECTION_KEY = '@leyyo/protect/protection';

/** The most characters of a purpose of `@leyyo/protect` (`PURPOSE_MAX`). */
const PURPOSE_MAX = 256;

/** The error of `@leyyo/protect` for a payload that is not of the protector's purposes. */
const PAYLOAD_INVALID = 'ProtectedPayloadInvalidError';

/**
 * The errors of `@leyyo/protect` for a payload the key ring cannot open: changed or of other
 * purposes, expired, of a key the ring does not hold, of a revoked key. The value stays the payload.
 */
const UNREADABLE = new Set([
  PAYLOAD_INVALID,
  'ProtectedPayloadExpiredError',
  'ProtectionKeyNotFoundError',
  'ProtectionKeyRevokedError',
]);

/**
 * The resource the permissions of the history are asked on: `history:read`,
 * `history:read-protected`. The same name in every application; in the history service, whose
 * project group is `history`, it is what `this:` stood for.
 */
export const HISTORY_RESOURCE = 'history';

/** The action that shows protected values in clear: `history:read-protected`. */
export const HISTORY_READ_PROTECTED_ACTION = 'read-protected';

/** What the reader uses of a protector of `@leyyo/protect`. */
interface PayloadOpener {
  forPurpose(purpose: string): PayloadOpener;
  unprotect(payload: string): string;
}

/** What the reader uses of `dataProtection` of `@leyyo/protect`. */
interface PayloadProtection extends PayloadOpener {
  readonly isConfigured: boolean;
  readonly isReady: boolean;
}

/**
 * Shows the protected values of entries (`@Pii`, `@Encrypted` fields of `@InHistory`) in clear to
 * a caller with `history:read-protected` (history-1), unless the reader was set up with
 * `reveal: 'off'`. The values are opened with the key ring of
 * the process, `dataProtection` of `@leyyo/protect`, which the application sets up with the key
 * store of the services that wrote them; the purposes are the ones leyyo/entity-mono protects them
 * with: the nested purposes `entity`, `history`, the entity's FQN and the field, then one more per
 * isolation value in the order of the event (`branch=kadikoy`; a value too long for a purpose as
 * its SHA-256, `branch#sha256=<hex>`). Without the permission, without a key ring, or for a payload the ring
 * cannot open (another key ring, a revoked key), the value stays the payload as it came.
 */
@Injectable()
export class HistoryReveal {
  /**
   * The entries with their protected values opened when the caller may see them; the same entries
   * otherwise.
   */
  reveal(entries: readonly HistoryEntry[]): HistoryEntry[] {
    if (
      historyReaderAttachment.options?.reveal === 'off' ||
      !entries.some((e) => this._hasProtected(e))
    ) {
      return [...entries];
    }
    const protection = this._protection();
    if (
      protection === undefined ||
      !permissionCheck.has(HISTORY_READ_PROTECTED_ACTION, HISTORY_RESOURCE, { fallback: false })
    ) {
      return [...entries];
    }
    return entries.map((e) => (this._hasProtected(e) ? this._entry(protection, e) : e));
  }

  /**
   * Whether the process has a key ring: `@leyyo/protect` is loaded and a key store is attached
   * (`dataProtection.isConfigured`); the ring itself is loaded with the application.
   */
  get hasKeyRing(): boolean {
    const found = (globalThis as Record<symbol, unknown>)[Symbol.for(DATA_PROTECTION_KEY)] as
      PayloadProtection | undefined;
    return found?.isConfigured === true;
  }

  /** Whether an entry has a protected value. */
  private _hasProtected(entry: HistoryEntry): boolean {
    return Object.values(entry.values ?? {}).some((v) => v.isProtected === true);
  }

  /** The key ring of the process, when `@leyyo/protect` is loaded, set up and ready. */
  private _protection(): PayloadProtection | undefined {
    const found = (globalThis as Record<symbol, unknown>)[Symbol.for(DATA_PROTECTION_KEY)] as
      PayloadProtection | undefined;
    return found?.isConfigured === true && found.isReady ? found : undefined;
  }

  /** An entry with its protected values opened, each that opens. */
  private _entry(protection: PayloadProtection, entry: HistoryEntry): HistoryEntry {
    const values: Record<string, HistoryValue> = {};
    for (const [field, value] of Object.entries(entry.values ?? {})) {
      values[field] =
        value.isProtected === true ? this._value(protection, entry, field, value) : value;
    }
    return { ...entry, values };
  }

  /** One protected value opened, or as it came when the ring cannot open a side of it. */
  private _value(
    protection: PayloadProtection,
    entry: HistoryEntry,
    field: string,
    value: HistoryValue,
  ): HistoryValue {
    const opener = this._opener(protection, entry, field);
    try {
      return {
        ...('before' in value ? { before: this._open(opener, value.before) } : {}),
        ...('after' in value ? { after: this._open(opener, value.after) } : {}),
        isProtected: true,
        isRevealed: true,
      };
    } catch (e) {
      const name = e instanceof Error ? e.name : undefined;
      if (name === undefined || (!UNREADABLE.has(name) && !(e instanceof SyntaxError))) {
        throw e;
      }
      log.debug('a protected history value stays a payload', {
        entity: entry.entity,
        field,
        reason: name,
      });
      return value;
    }
  }

  /**
   * The value a side's payload holds; a side without a value stays as it is, and one that is no
   * text is no payload (`ProtectedPayloadInvalidError` of the protector, so it stays as it came).
   */
  private _open(opener: PayloadOpener, side: unknown): unknown {
    if (side === undefined || side === null) {
      return side;
    }
    return JSON.parse(opener.unprotect(typeof side === 'string' ? side : '')) as unknown;
  }

  /**
   * The protector of a field of an entry: the chain `entity`, `history`, FQN, field, with the
   * isolation values of the entry.
   */
  private _opener(
    protection: PayloadProtection,
    entry: HistoryEntry,
    field: string,
  ): PayloadOpener {
    return this._isolated(
      protection
        .forPurpose('entity')
        .forPurpose('history')
        .forPurpose(entry.entity)
        .forPurpose(field),
      entry,
    );
  }

  /** A protector narrowed by the isolation values of an entry, one purpose each. */
  private _isolated(base: PayloadOpener, entry: HistoryEntry): PayloadOpener {
    let opener = base;
    for (const [name, value] of Object.entries(entry.isolation ?? {})) {
      const purpose = `${name}=${value}`;
      opener = opener.forPurpose(
        purpose.length <= PURPOSE_MAX
          ? purpose
          : `${name}#sha256=${createHash('sha256').update(value).digest('hex')}`,
      );
    }
    return opener;
  }
}

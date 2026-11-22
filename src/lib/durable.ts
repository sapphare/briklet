/**
 * Storage primitives shared by the persistence facade.
 *
 * Kept pure (no IndexedDB, no DOM) so ordering, validation and error
 * classification can be unit-tested deterministically:
 *
 * - `LatestWinsWriter` serializes writes and coalesces a burst into the newest
 *   value, so a slow old write can never land after a newer one.
 * - `isStateShape` rejects a malformed primary blob *before* it reaches the
 *   migration/render pipeline (the caller can then try the recovery slot).
 * - `classifyStorageError` turns quota/unavailable failures into messages the
 *   UI can show instead of a silent "saved".
 */

export type StorageFailure = 'quota' | 'unavailable' | 'corrupt' | 'error';

export interface SaveResult {
  ok: boolean;
  reason?: StorageFailure;
  message?: string;
}

export type LoadResult<T> =
  | { status: 'ok'; state: T }
  | { status: 'empty' }
  | { status: 'recovered'; state: T; savedAt: number }
  | { status: 'corrupt'; reason: StorageFailure; message: string };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Minimal AppState shape: enough to know this is our document and not a
 * truncated/corrupt blob. Collection internals are repaired later.
 */
export const isStateShape = (raw: unknown): raw is { texts: unknown[]; vocabulary: Record<string, unknown>; languages: unknown[]; settings: Record<string, unknown> } => {
  if (!isPlainObject(raw)) return false;
  return (
    Array.isArray(raw.texts) &&
    isPlainObject(raw.vocabulary) &&
    Array.isArray(raw.languages) &&
    isPlainObject(raw.settings)
  );
};

export const classifyStorageError = (
  error: unknown,
): { reason: StorageFailure; message: string } => {
  const name = isPlainObject(error) && typeof error.name === 'string' ? error.name : '';
  const rawMessage = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const message = rawMessage.trim() || 'Unknown storage error';

  if (
    name === 'QuotaExceededError' ||
    /quota|storage full|not enough space/i.test(`${name} ${message}`)
  ) {
    return {
      reason: 'quota',
      message: 'Not enough device storage to save. Free some space and try again — your last confirmed save is untouched.',
    };
  }
  if (name === 'InvalidStateError' || /indexeddb|not available|unavailable|database/i.test(`${name} ${message}`)) {
    return {
      reason: 'unavailable',
      message: 'Local storage is unavailable right now. Your data stays in this session; avoid closing the app.',
    };
  }
  return { reason: 'error', message: `Could not save your data: ${message}` };
};

interface WriteJob<T> {
  state: T;
  waiters: Array<(result: SaveResult) => void>;
}

/**
 * Serialized, coalescing writer.
 *
 * At most one physical write is in flight. Every save() issued while a write
 * is running is coalesced into a single pending value — the newest one — so
 * writes reach the backend in call order and an older snapshot can never
 * overwrite a newer one. Callers whose value was superseded resolve with the
 * result of the write that replaced it.
 */
export class LatestWinsWriter<T> {
  private writing = false;
  private pending: WriteJob<T> | null = null;
  private lastConfirmed: T | null = null;
  private readonly write: (value: T) => Promise<void>;

  constructor(write: (value: T) => Promise<void>) {
    this.write = write;
  }

  save(state: T): Promise<SaveResult> {
    return new Promise<SaveResult>(resolve => {
      if (this.writing) {
        if (this.pending) {
          this.pending.state = state;
          this.pending.waiters.push(resolve);
        } else {
          this.pending = { state, waiters: [resolve] };
        }
        return;
      }
      void this.run({ state, waiters: [resolve] });
    });
  }

  private async run(job: WriteJob<T>): Promise<void> {
    this.writing = true;
    let result: SaveResult;
    try {
      await this.write(job.state);
      this.lastConfirmed = job.state;
      result = { ok: true };
    } catch (error) {
      const classified = classifyStorageError(error);
      result = { ok: false, ...classified };
    }

    const next = this.pending;
    this.pending = null;
    for (const resolve of job.waiters) resolve(result);
    if (next) {
      await this.run(next);
    } else {
      this.writing = false;
    }
  }

  /** Newest value that reached the backend successfully (or null). */
  getLastConfirmed(): T | null {
    return this.lastConfirmed;
  }

  /** Test/teardown helper: resolves when the queue has drained. */
  async whenIdle(): Promise<void> {
    while (this.writing || this.pending) {
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
}

export interface RecoveryEnvelope<T> {
  state: T;
  savedAt: number;
}

/** Parse a recovery slot; malformed or shape-wrong data is ignored, not thrown. */
export const parseRecoveryEnvelope = <T>(raw: string | null | undefined): RecoveryEnvelope<T> | null => {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainObject(parsed) || !isStateShape(parsed.state)) return null;
    const savedAt = typeof parsed.savedAt === 'number' && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0;
    return { state: parsed.state as T, savedAt };
  } catch {
    return null;
  }
};

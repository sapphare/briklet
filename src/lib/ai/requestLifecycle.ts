/** Owns cancellation and ensures a stale completion cannot clear its replacement. */

export function cancelRequest(ref: { current: AbortController | null }): void {
  const current = ref.current;
  ref.current = null;
  current?.abort();
}

export function finishRequest(ref: { current: AbortController | null }, controller: AbortController): boolean {
  if (ref.current !== controller) return false;
  ref.current = null;
  return true;
}

/** Shared request convention (§13). Deliberately small: features keep their
    own payload types and rendering, but agree on these phases and on the two
    hard rules — one request in flight per feature, and a stale completion can
    never clear or overwrite its replacement. */

export type AiRequestPhase =
  /** Nothing has been requested yet. */
  | 'idle'
  /** One request is in flight (connecting or streaming; feature detail lives
      in the feature's own loading copy). */
  | 'running'
  | 'done'
  | 'failed'
  /** Ended by the user (or superseded), not by the provider. */
  | 'cancelled';

export interface AiRequestSnapshot {
  phase: AiRequestPhase;
  /** Null unless a request has started at least once. */
  id: number | null;
}

export interface AiRequestTracker {
  /** Claim the single request slot. Returns null while another request is in
      flight, so a double click or a stale retry cannot start a second one. */
  start(): { id: number; controller: AbortController } | null;
  isCurrent(id: number): boolean;
  /** Settle a request. Returns false for a stale id (it must be ignored). */
  settle(id: number, phase: 'done' | 'failed' | 'cancelled'): boolean;
  /** Abort the in-flight request and mark it cancelled. No-op when idle. */
  cancel(): void;
  snapshot(): AiRequestSnapshot;
}

export function createAiRequestTracker(onChange?: (snapshot: AiRequestSnapshot) => void): AiRequestTracker {
  let id: number | null = null;
  let phase: AiRequestPhase = 'idle';
  let controller: AbortController | null = null;

  const emit = () => { onChange?.({ phase, id }); };

  return {
    start() {
      if (controller) return null;
      id = (id ?? 0) + 1;
      phase = 'running';
      controller = new AbortController();
      emit();
      return { id, controller };
    },
    isCurrent(candidate) {
      return candidate === id && controller !== null;
    },
    settle(candidate, next) {
      if (candidate !== id || !controller) return false;
      controller = null;
      phase = next;
      emit();
      return true;
    },
    cancel() {
      if (!controller) return;
      const current = controller;
      controller = null;
      phase = 'cancelled';
      emit();
      current.abort();
    },
    snapshot() {
      return { phase, id };
    },
  };
}

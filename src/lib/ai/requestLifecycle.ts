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

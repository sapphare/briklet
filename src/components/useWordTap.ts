import { useCallback, useEffect, useRef } from 'react';

const DOUBLE_TAP_MS = 280;

/**
 * Keeps mouse clicks immediate while briefly deferring touch taps so a second
 * tap on the same word can be interpreted as the configured double-tap action.
 */
export function useWordTap(onSingleTap: (word: string) => void, onDoubleTap: (word: string) => void) {
  const callbacksRef = useRef({ onSingleTap, onDoubleTap });
  callbacksRef.current = { onSingleTap, onDoubleTap };
  const pendingRef = useRef<{ word: string; timer: number } | null>(null);

  const clearPending = useCallback((runSingle: boolean) => {
    const pending = pendingRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingRef.current = null;
    if (runSingle) callbacksRef.current.onSingleTap(pending.word);
  }, []);

  useEffect(() => () => clearPending(false), [clearPending]);

  return useCallback((word: string, isTouch: boolean) => {
    if (!isTouch) {
      clearPending(true);
      callbacksRef.current.onSingleTap(word);
      return;
    }

    if (pendingRef.current?.word === word) {
      clearPending(false);
      callbacksRef.current.onDoubleTap(word);
      return;
    }

    clearPending(true);
    const timer = window.setTimeout(() => {
      pendingRef.current = null;
      callbacksRef.current.onSingleTap(word);
    }, DOUBLE_TAP_MS);
    pendingRef.current = { word, timer };
  }, [clearPending]);
}

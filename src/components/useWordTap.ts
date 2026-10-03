import { useCallback, useEffect, useRef } from 'react';

const DOUBLE_TAP_MS = 280;

/**
 * Keeps mouse clicks immediate while briefly deferring touch taps so a second
 * tap on the same word can be interpreted as the configured double-tap action.
 *
 * `onSingleTap` receives whether the tap came from a touch pointer, so the
 * readers can show the touch info popup instead of the desktop editor.
 */
export function useWordTap(
  onSingleTap: (word: string, isTouch: boolean) => void,
  onDoubleTap: (word: string) => void,
) {
  const callbacksRef = useRef({ onSingleTap, onDoubleTap });
  callbacksRef.current = { onSingleTap, onDoubleTap };
  const pendingRef = useRef<{ word: string; timer: number } | null>(null);

  const clearPending = useCallback((runSingle: boolean) => {
    const pending = pendingRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingRef.current = null;
    // A deferred (touch) tap is only ever deferred because it was a touch.
    if (runSingle) callbacksRef.current.onSingleTap(pending.word, true);
  }, []);

  useEffect(() => () => clearPending(false), [clearPending]);

  return useCallback((word: string, isTouch: boolean) => {
    if (!isTouch) {
      clearPending(true);
      callbacksRef.current.onSingleTap(word, false);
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
      callbacksRef.current.onSingleTap(word, true);
    }, DOUBLE_TAP_MS);
    pendingRef.current = { word, timer };
  }, [clearPending]);
}

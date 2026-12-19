/**
 * Pointer capability helpers.
 *
 * Touch devices synthesize compatibility MOUSE events after a tap
 * (mouseover → mouseenter → …). The readers show a hover tooltip on mouseenter
 * and a compact info card on tap, so without a guard a single tap opened BOTH
 * cards at once. Everything hover-only funnels through `canHover`.
 */

/**
 * True when the primary pointer can hover (a mouse/trackpad is present).
 * `hover: none` (touchscreens, mobile) means the synthesized mouse events
 * carry no hover intent and must not drive hover-only UI.
 */
export const canHover = (): boolean =>
  typeof window === 'undefined' || window.matchMedia('(hover: hover)').matches;

export interface BoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const toBoxRect = (r: DOMRect): BoxRect => ({
  left: r.left,
  top: r.top,
  right: r.right,
  bottom: r.bottom,
});

const rectsIntersect = (a: BoxRect, b: BoxRect): boolean =>
  a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

/**
 * Individual line boxes for an inline word/phrase span.
 *
 * When CSS hyphenation (`hyphens: auto`) or line wrapping splits one span across
 * two lines (e.g. `normal-` / `mente`), `getBoundingClientRect()` returns the
 * union spanning the full column width, which centres overlays in the middle of
 * the page. Using `getClientRects()` keeps each fragment tightly bounded.
 */
export function getElementFragmentRects(el: Element, clipRect?: BoxRect | null): BoxRect[] {
  const visible = Array.from(el.getClientRects())
    .filter((r) => r.width > 0.5 && r.height > 0.5)
    .map(toBoxRect);
  if (visible.length === 0) {
    return [toBoxRect(el.getBoundingClientRect())];
  }
  if (!clipRect) return visible;
  const clipped = visible.filter((r) => rectsIntersect(r, clipRect));
  return clipped.length > 0 ? clipped : visible;
}

/**
 * Picks the fragment rect under (or closest to) `point` for multi-line /
 * hyphenated inline spans, falling back to the first visible fragment.
 */
export function getAnchorRectAtPoint(
  el: Element,
  point?: { x: number; y: number } | null,
  clipRect?: BoxRect | null,
): BoxRect {
  const fragments = getElementFragmentRects(el, clipRect);
  if (fragments.length === 1 || !point) return fragments[0];

  const tol = 2;
  const hit = fragments.find(
    (r) =>
      point.x >= r.left - tol &&
      point.x <= r.right + tol &&
      point.y >= r.top - tol &&
      point.y <= r.bottom + tol,
  );
  if (hit) return hit;

  let best = fragments[0];
  let bestDist = Infinity;
  for (const r of fragments) {
    const dx = point.x < r.left ? r.left - point.x : point.x > r.right ? point.x - r.right : 0;
    const dy = point.y < r.top ? r.top - point.y : point.y > r.bottom ? point.y - r.bottom : 0;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      best = r;
    }
  }
  return best;
}

/** Displacement (px) a held finger may wander during the long-press delay
    before the gesture reads as scroll/swipe intent instead of a hold. */
export const HOLD_JITTER_PX = 16;

export interface TouchHoldGuard {
  /** The long-press fired: block every move for this touch until release. */
  engage: () => void;
  /** Remove all listeners. Idempotent; safe to call on up/cancel/unmount. */
  release: () => void;
  /** True once the finger escaped the jitter radius (scroll intent won). */
  readonly escaped: boolean;
}

/**
 * Touch-drag ownership for the long-press status wheel, armed AT touchstart.
 *
 * Chromium locks `touch-action` when the touch begins, so `touch-none` on a
 * portal mounted 450ms later (when the ring opens) cannot stop the native
 * pan/scroll/page-swipe recognizer from taking the gesture over — in WebView
 * that means a downward drag scrolls instead of grading, and a sideways drag
 * turns the page. A non-passive `touchmove` listener registered at press time
 * CAN still cancel the scroll (scrolling is the touchmove default action):
 *
 * - hold phase (long-press timer pending): moves within HOLD_JITTER_PX of the
 *   start point are cancelled (thumb jitter never starts a scroll, never
 *   cancels the hold); moving past it calls `onEscape` once (reader cancels
 *   the long-press) and stops blocking, so normal scroll/swipe starts cleanly
 *   from that move on.
 * - engaged phase (ring open, same finger still down): every move for the
 *   tracked touch is cancelled, in any direction/distance, until release.
 * - a second finger landing during hold escapes (intent changed); while
 *   engaged it is simply ignored.
 * - `contextmenu` is swallowed for the guard's lifetime (WebView fires it on
 *   long-press and it would otherwise disrupt the gesture).
 *
 * Android touch only — callers gate on native Android + touch pointer type so
 * mouse/pen (phrase drag-select, hover) are never touched.
 */
export function armTouchHoldGuard(
  startPoint: { x: number; y: number },
  onEscape: () => void,
): TouchHoldGuard {
  let identifier: number | null = null;
  let engaged = false;
  let escaped = false;
  let released = false;

  const findTouch = (list: TouchList | undefined): Touch | undefined => {
    if (!list || list.length === 0) return undefined;
    if (identifier !== null) {
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === identifier) return list[i];
      }
      return undefined;
    }
    identifier = list[0].identifier;
    return list[0];
  };

  const escape = () => {
    if (escaped || engaged) return;
    escaped = true;
    onEscape();
  };

  const onTouchMove = (event: TouchEvent) => {
    if (released) return;
    const touch = findTouch(event.touches) ?? findTouch(event.changedTouches);
    if (!touch) return;
    if (event.touches.length > 1 && !engaged) {
      escape();
      return;
    }
    if (engaged) {
      if (event.cancelable) event.preventDefault();
      return;
    }
    if (escaped) return;
    const disp = Math.hypot(touch.clientX - startPoint.x, touch.clientY - startPoint.y);
    if (disp <= HOLD_JITTER_PX) {
      if (event.cancelable) event.preventDefault();
    } else {
      escape();
    }
  };

  const release = () => {
    if (released) return;
    released = true;
    window.removeEventListener('touchmove', onTouchMove, true);
    window.removeEventListener('touchend', release, true);
    window.removeEventListener('touchcancel', release, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
  };

  const onContextMenu = (event: Event) => {
    event.preventDefault();
  };

  window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
  window.addEventListener('touchend', release, true);
  window.addEventListener('touchcancel', release, true);
  window.addEventListener('contextmenu', onContextMenu, true);

  return {
    get escaped() {
      return escaped;
    },
    engage() {
      if (!released && !escaped) engaged = true;
    },
    release,
  };
}

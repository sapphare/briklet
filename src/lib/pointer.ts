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

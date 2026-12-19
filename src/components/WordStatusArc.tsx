import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '../lib/utils';
import { statusDotColors, statusLabelKey } from '../lib/status';
import type { LearningStatus } from '../types';

export interface StatusArcAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

type ChoiceStatus = Exclude<LearningStatus, 'new'>;

interface WordStatusArcProps {
  anchor: StatusArcAnchor | null;
  /** Optional sibling line-box rects when a word wraps or hyphenates across lines. */
  highlightRects?: StatusArcAnchor[];
  /** Real press coordinates so touch drag distance starts at the user's finger. */
  pressPoint?: { x: number; y: number };
  word: string;
  currentStatus?: LearningStatus;
  onSelect: (status: ChoiceStatus) => void;
  /** BRK-01 (RECONCILED D1): 'release' = the opening press ended without
      choosing a chip (reader keeps the selection seed); 'dismiss' = backdrop
      tap / Escape (reader clears the seed). Callers may ignore the reason. */
  onClose: (reason?: 'release' | 'dismiss') => void;
}

// A compact ring around the word: five equal 72° steps, so the choices surround
// the pressed word instead of stacking on one side. Angles are measured
// clockwise from straight up (0° = above, 90° = right, 180° = below).
// Familiar and Ignore are the two most-used quick actions, so they sit at the
// easiest targets — bottom and right — and the ladder flows around from there.
const CHOICES: { status: ChoiceStatus; angle: number }[] = [
  { status: 'learning-1', angle: 180 }, // Familiar — bottom
  { status: 'learning-2', angle: 252 }, // Learning
  { status: 'learning-3', angle: 324 }, // Solid
  { status: 'known', angle: 36 }, // Known
  { status: 'ignore', angle: 108 }, // Ignore — right
];

const RADIUS = 62;
const HIT = 48; // invisible touch target around each chip
const MARGIN = 8; // viewport collision gap
const LABEL_HALF_W = 42; // conservative half-size of the outward label readout
const LABEL_HALF_H = 16;

interface Layout {
  points: { x: number; y: number }[];
  originX: number;
  originY: number;
}

function getLayout(anchor: StatusArcAnchor): Layout {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cx = (anchor.left + anchor.right) / 2;
  const cy = (anchor.top + anchor.bottom) / 2;
  // Clamp each chip individually into the viewport instead of translating the
  // whole ring: a word near an edge used to shift every chip by up to ~80px,
  // so dragging straight down from the word no longer aimed at the bottom
  // chip (and a chip could end up right under the held finger). Per-chip
  // clamping keeps the origin on the word and each chip as close to its
  // intuitive drag direction as the viewport allows.
  const clampX = (x: number) => Math.max(MARGIN + HIT / 2, Math.min(x, vw - MARGIN - HIT / 2));
  const clampY = (y: number) => Math.max(MARGIN + HIT / 2, Math.min(y, vh - MARGIN - HIT / 2));
  const points = CHOICES.map(({ angle }) => {
    const rad = (angle * Math.PI) / 180;
    return {
      x: clampX(cx + RADIUS * Math.sin(rad)),
      y: clampY(cy - RADIUS * Math.cos(rad)),
    };
  });

  return { points, originX: cx, originY: cy };
}

function sameRect(a: StatusArcAnchor, b: StatusArcAnchor): boolean {
  return (
    Math.abs(a.left - b.left) < 1 &&
    Math.abs(a.top - b.top) < 1 &&
    Math.abs(a.right - b.right) < 1 &&
    Math.abs(a.bottom - b.bottom) < 1
  );
}

export default function WordStatusArc({
  anchor,
  highlightRects,
  pressPoint,
  word,
  currentStatus,
  onSelect,
  onClose,
}: WordStatusArcProps) {
  const [hovered, setHovered] = useState<ChoiceStatus | null>(null);
  // The chip the finger is currently over after a long-press drag.
  const [dragged, setDragged] = useState<ChoiceStatus | null>(null);
  // The backdrop only closes on a genuinely NEW touch: the press that opened
  // the ring ends with a tap (click) synthesized by the browser, and that
  // release must do nothing. A backdrop pointerdown can only come from a fresh
  // gesture — the opening press happened on the word before the ring existed.
  const backdropArmedRef = useRef(false);
  // Chips mirror the backdrop guard: the opening press started on the word
  // before any chip existed, so it never arms a chip. Its synthesized click
  // (fired at the release point, which an edge-clamped chip can cover) must
  // not grade; only a fresh pointerdown on the chip, or a keyboard click
  // outside the swallow window below, grades.
  const chipArmedRef = useRef(false);
  const swallowChipClickUntilRef = useRef(0);
  const layoutRef = useRef<Layout | null>(null);
  const pointerRef = useRef<{ x: number; y: number; moved: boolean; handledTouch: boolean } | null>(null);
  const pressPointRef = useRef(pressPoint);
  pressPointRef.current = pressPoint;
  // The readers pass inline arrow callbacks; holding them in a ref keeps the
  // gesture effect below tied to the ring opening/closing only.
  const callbacksRef = useRef({ onSelect, onClose });
  callbacksRef.current = { onSelect, onClose };

  useEffect(() => {
    if (!anchor) {
      setHovered(null);
      setDragged(null);
    }
  }, [anchor]);

  useEffect(() => {
    if (!anchor) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose('dismiss');
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [anchor, onClose]);

  const { t } = useTranslation();
  const layout = anchor ? getLayout(anchor) : null;
  // The ring is laid out during render; the gesture listeners read the latest
  // geometry through this ref (assigned after every render).
  useEffect(() => {
    layoutRef.current = layout;
  });

  // Long-press → drag → release, in ONE finger: once the ring is open the same
  // press can be dragged onto a status chip and released there, so picking a
  // status never requires lifting and tapping again. BRK-01 (RECONCILED D1):
  // releasing without choosing a chip closes the ring and hands the pressed
  // run to the reader's expression selection ('release' close) — the old
  // "ring stays open for a follow-up tap" path is retired.
  useEffect(() => {
    if (!anchor) return;
    const startPoint = pressPointRef.current;
    chipArmedRef.current = false;
    pointerRef.current = {
      x: startPoint?.x ?? (anchor.left + anchor.right) / 2,
      y: startPoint?.y ?? (anchor.top + anchor.bottom) / 2,
      moved: false,
      handledTouch: false,
    };
    const hitTest = (x: number, y: number): ChoiceStatus | null => {
      const ring = layoutRef.current;
      if (!ring) return null;
      let best: ChoiceStatus | null = null;
      let bestDistance = Infinity;
      CHOICES.forEach(({ status }, index) => {
        const point = ring.points[index];
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance <= HIT / 2 + 10 && distance < bestDistance) {
          bestDistance = distance;
          best = status;
        }
      });
      return best;
    };
    const handleMove = (x: number, y: number) => {
      const pointer = pointerRef.current;
      if (!pointer) return;
      if (!pointer.moved && Math.hypot(x - pointer.x, y - pointer.y) > 12) {
        pointer.moved = true;
      }
      if (pointer.moved) setDragged(hitTest(x, y));
    };
    const handleEnd = (x: number, y: number) => {
      const pointer = pointerRef.current;
      // The opening press ends here; its synthesized click follows within
      // milliseconds and must be swallowed by the chips (see chip guard).
      swallowChipClickUntilRef.current = performance.now() + 700;
      pointerRef.current = null;
      setDragged(null);
      if (!pointer) return;
      // A long press released without dragging is not a status choice — it
      // must never pick the chip that happens to sit near the word once the
      // ring has been nudged inside the viewport. Per D1 it closes the ring
      // and leaves the pressed run selected in the reader.
      if (!pointer.moved) {
        callbacksRef.current.onClose('release');
        return;
      }
      const target = hitTest(x, y);
      // Dragging straight onto a chip grades and discards the selection
      // seed; releasing anywhere else closes the ring and keeps the seed.
      if (target) callbacksRef.current.onSelect(target);
      else callbacksRef.current.onClose('release');
    };
    const onTouchMove = (event: TouchEvent) => {
      const pointer = pointerRef.current;
      if (!pointer) return;
      // A second finger never drives the drag (pinch/palm noise).
      if (event.touches.length > 1) return;
      // Stop the scroll/pan recognizer from cancelling the touch gesture once
      // the status ring owns the press.
      if (event.cancelable) event.preventDefault();
      pointer.handledTouch = true;
      const touch = event.touches[0] ?? event.changedTouches[0];
      if (touch) handleMove(touch.clientX, touch.clientY);
    };
    const onTouchEnd = (event: TouchEvent) => {
      const pointer = pointerRef.current;
      if (!pointer) {
        // pointerup already ended the opening press (Chromium fires it
        // first); still cancel that press's synthesized click.
        if (performance.now() <= swallowChipClickUntilRef.current && event.cancelable) {
          event.preventDefault();
        }
        return;
      }
      // The ring owns this press: cancel its synthesized click whether or
      // not it dragged, so a release over an edge-clamped chip cannot grade
      // through the click path (handleEnd above grades real drags itself).
      if (event.cancelable) event.preventDefault();
      const touch = event.changedTouches[0] ?? event.touches[0];
      if (touch) {
        handleEnd(touch.clientX, touch.clientY);
      } else {
        swallowChipClickUntilRef.current = performance.now() + 700;
        pointerRef.current = null;
        setDragged(null);
      }
    };
    const onTouchCancel = () => {
      pointerRef.current = null;
      setDragged(null);
    };
    const onPointerMove = (event: PointerEvent) => {
      const pointer = pointerRef.current;
      if (!pointer) return;
      if (event.pointerType === 'touch' && pointer.handledTouch) return;
      handleMove(event.clientX, event.clientY);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (!pointerRef.current) return;
      // Same ownership as the touchend cancel above: handleEnd grades a
      // real drag, and this press's click must never grade a second time
      // (or at all, when released without dragging over a chip).
      if (event.cancelable) event.preventDefault();
      handleEnd(event.clientX, event.clientY);
    };
    // Keep touch drags alive even if Chromium dispatches pointercancel after
    // scroll inertia checks; only OS-level touchcancel aborts a touch drag.
    // The browser/OS took the gesture over (scroll pan despite the hold
    // guard, palm rejection, OS interruption): abort the drag WITHOUT grading
    // and leave the ring open for a plain tap — the original semantics. The
    // touchmove hold-guard in the readers should prevent this for scroll, but
    // if a cancel still arrives, never pick a status from dead coordinates.
    const onPointerCancel = () => {
      pointerRef.current = null;
      setDragged(null);
    };
    // Capture phase: the events are dispatched on the pressed word (touch keeps
    // implicit capture on it), so listening high on the window is what makes
    // the drag visible here.
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    window.addEventListener('touchcancel', onTouchCancel, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    return () => {
      window.removeEventListener('touchmove', onTouchMove, true);
      window.removeEventListener('touchend', onTouchEnd, true);
      window.removeEventListener('touchcancel', onTouchCancel, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor]);

  const active =
    dragged ??
    hovered ??
    (currentStatus && currentStatus !== 'new' ? (currentStatus as ChoiceStatus) : null);

  // The readout floats radially outward from the active chip — never over the
  // word — then clamps inside the viewport so it can never be cut off.
  const readout = (() => {
    if (!layout || !active) return null;
    const index = CHOICES.findIndex((choice) => choice.status === active);
    if (index < 0) return null;
    const point = layout.points[index];
    const rad = (CHOICES[index].angle * Math.PI) / 180;
    // Sit the readout just outside its chip along the radial: clear the chip's
    // 18px radius plus a gap, then its own extent in that direction.
    const reach =
      HIT / 2 + 8 + LABEL_HALF_W * Math.abs(Math.sin(rad)) + LABEL_HALF_H * Math.abs(Math.cos(rad));
    const rawX = point.x + Math.sin(rad) * reach;
    const rawY = point.y - Math.cos(rad) * reach;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    return {
      status: active,
      x: Math.max(MARGIN + LABEL_HALF_W, Math.min(rawX, vw - MARGIN - LABEL_HALF_W)),
      y: Math.max(MARGIN + LABEL_HALF_H, Math.min(rawY, vh - MARGIN - LABEL_HALF_H)),
    };
  })();

  const extraFragments = anchor ? (highlightRects ?? []).filter((r) => !sameRect(r, anchor)) : [];

  return createPortal(
    <AnimatePresence>
      {anchor && layout && (
        <>
          <motion.button
            type="button"
            aria-label={t('reading.closeStatusChoicesAria')}
            className="fixed inset-0 z-[118] cursor-default bg-transparent touch-none"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            onPointerDown={() => {
              backdropArmedRef.current = true;
              // A fresh press: the opening press is over, so its swallow
              // window must not cancel this press's synthesized click.
              swallowChipClickUntilRef.current = 0;
            }}
            onClick={() => {
              if (!backdropArmedRef.current) return; // the opening press's release
              backdropArmedRef.current = false;
              onClose('dismiss');
            }}
          />
          {/* The pressed word stays visible and becomes the centre of the
              interaction — a soft highlight instead of a second bubble. */}
          <motion.div
            data-slot="status-arc-word"
            aria-hidden="true"
            className="pointer-events-none fixed z-[116] rounded-md bg-primary/20 ring-1 ring-primary/40"
            style={{
              left: anchor.left - 2,
              top: anchor.top - 1,
              width: anchor.right - anchor.left + 4,
              height: anchor.bottom - anchor.top + 2,
            }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, pointerEvents: 'none' }}
            transition={{ duration: 0.12 }}
          />
          {extraFragments.map((frag, index) => (
            <motion.div
              key={`frag-${index}`}
              data-slot="status-arc-word-fragment"
              aria-hidden="true"
              className="pointer-events-none fixed z-[116] rounded-md bg-primary/20 ring-1 ring-primary/40"
              style={{
                left: frag.left - 2,
                top: frag.top - 1,
                width: frag.right - frag.left + 4,
                height: frag.bottom - frag.top + 2,
              }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
            />
          ))}
          <motion.div
            role="menu"
            aria-label={t('reading.setStatusForAria', { word })}
            data-slot="word-status-arc"
            className="pointer-events-none fixed inset-0 z-[120]"
            style={{ transformOrigin: `${layout.originX}px ${layout.originY}px` }}
            initial={{ opacity: 0, scale: 0.86 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.92 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
          >
            {CHOICES.map(({ status }, index) => {
              const selected = currentStatus === status;
              const point = layout.points[index];
              return (
                <button
                  key={status}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  aria-label={t(`common.status.${statusLabelKey[status]}`)}
                  title={t(`common.status.${statusLabelKey[status]}`)}
                  data-status={status}
                  data-selected={selected}
                  data-slot="status-arc-item"
                  className={cn(
                    'group pointer-events-auto absolute flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center hover:z-10 focus-visible:z-10 focus-visible:outline-none',
                    selected && 'z-10',
                    dragged === status && 'z-20',
                  )}
                  style={{ left: point.x, top: point.y }}
                  onPointerDown={() => {
                    chipArmedRef.current = true;
                    swallowChipClickUntilRef.current = 0;
                  }}
                  onClick={() => {
                    if (chipArmedRef.current) {
                      chipArmedRef.current = false;
                      onSelect(status);
                      return;
                    }
                    // No pointerdown on this chip: the opening press's
                    // synthesized click inside the swallow window. Outside
                    // it, this is a keyboard/other non-pointer activation.
                    if (performance.now() <= swallowChipClickUntilRef.current) return;
                    onSelect(status);
                  }}
                  onPointerEnter={() => setHovered(status)}
                  onPointerLeave={() => setHovered(null)}
                  onFocus={() => setHovered(status)}
                  onBlur={() => setHovered(null)}
                >
                  <span
                    data-slot="status-arc-chip"
                    className={cn(
                      'flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-popover/95 shadow-sm backdrop-blur-md transition-all duration-150 group-hover:scale-110 group-focus-visible:scale-110 active:scale-95 dark:border-white/15 dark:bg-popover/92',
                      selected && 'ring-2 ring-primary',
                      dragged === status && 'scale-125 ring-2 ring-primary',
                    )}
                  >
                    <span className={cn('size-3.5 rounded-full', statusDotColors[status])} />
                  </span>
                </button>
              );
            })}

            {readout && (
              <motion.div
                key={readout.status}
                data-slot="status-arc-label"
                className="pointer-events-none absolute flex h-7 -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/25 bg-popover/95 px-2.5 text-[11px] font-semibold text-popover-foreground shadow-sm backdrop-blur-md dark:border-white/15 dark:bg-popover/92"
                style={{ left: readout.x, top: readout.y }}
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                transition={{ duration: 0.12, ease: 'easeOut' }}
              >
                <span className={cn('size-2.5 rounded-full', statusDotColors[readout.status])} />
                {t(`common.status.${statusLabelKey[readout.status]}`)}
              </motion.div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

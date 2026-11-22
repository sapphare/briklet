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
  word: string;
  currentStatus?: LearningStatus;
  onSelect: (status: ChoiceStatus) => void;
  onClose: () => void;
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
  const points = CHOICES.map(({ angle }) => {
    const rad = (angle * Math.PI) / 180;
    return { x: cx + RADIUS * Math.sin(rad), y: cy - RADIUS * Math.cos(rad) };
  });

  // Translate the whole ring (shape intact) so every touch target keeps an 8px
  // viewport gap.
  let dx = 0;
  const minX = Math.min(...points.map((p) => p.x)) - HIT / 2;
  const maxX = Math.max(...points.map((p) => p.x)) + HIT / 2;
  if (minX + dx < MARGIN) dx = MARGIN - minX;
  if (maxX + dx > vw - MARGIN) dx = vw - MARGIN - maxX;
  if (minX + dx < MARGIN) dx = MARGIN - minX;
  let dy = 0;
  const minY = Math.min(...points.map((p) => p.y)) - HIT / 2;
  const maxY = Math.max(...points.map((p) => p.y)) + HIT / 2;
  if (minY + dy < MARGIN) dy = MARGIN - minY;
  if (maxY + dy > vh - MARGIN) dy = vh - MARGIN - maxY;
  if (minY + dy < MARGIN) dy = MARGIN - minY;

  return {
    points: points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    originX: cx + dx,
    originY: cy + dy,
  };
}

export default function WordStatusArc({
  anchor,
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
  const layoutRef = useRef<Layout | null>(null);
  const pointerRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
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
      if (event.key === 'Escape') onClose();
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
  // status never requires lifting and tapping again. Releasing without moving
  // keeps the ring open for a tap (the old flow); releasing after a drag that
  // ended on empty space dismisses it.
  useEffect(() => {
    if (!anchor) return;
    pointerRef.current = {
      x: (anchor.left + anchor.right) / 2,
      y: (anchor.top + anchor.bottom) / 2,
      moved: false,
    };
    const hitTest = (x: number, y: number): ChoiceStatus | null => {
      const ring = layoutRef.current;
      if (!ring) return null;
      let best: ChoiceStatus | null = null;
      let bestDistance = Infinity;
      CHOICES.forEach(({ status }, index) => {
        const point = ring.points[index];
        const distance = Math.hypot(x - point.x, y - point.y);
        if (distance <= HIT / 2 + 8 && distance < bestDistance) {
          bestDistance = distance;
          best = status;
        }
      });
      return best;
    };
    const onPointerMove = (event: PointerEvent) => {
      const pointer = pointerRef.current;
      if (!pointer) return;
      if (!pointer.moved && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 12) {
        pointer.moved = true;
      }
      if (pointer.moved) setDragged(hitTest(event.clientX, event.clientY));
    };
    const onPointerUp = (event: PointerEvent) => {
      const pointer = pointerRef.current;
      pointerRef.current = null;
      setDragged(null);
      if (!pointer) return;
      // A long press released without dragging is not a choice — it leaves the
      // ring open for a tap (and must never pick the chip that happens to sit
      // near the word once the ring has been nudged inside the viewport).
      if (!pointer.moved) return;
      const target = hitTest(event.clientX, event.clientY);
      // Dragging straight onto a chip still grades (an optional shortcut), but
      // releasing anywhere else must do NOTHING — the ring stays open for a
      // plain tap on a chip or a tap outside to dismiss.
      if (target) callbacksRef.current.onSelect(target);
    };
    // The browser took the gesture over (a scroll pan, say). Never grade from
    // that — just drop the drag and leave the ring for a plain tap.
    const onPointerCancel = () => {
      pointerRef.current = null;
      setDragged(null);
    };
    // Capture phase: the events are dispatched on the pressed word (touch keeps
    // implicit capture on it), so listening high on the window is what makes
    // the drag visible here.
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    return () => {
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

  return createPortal(
    <AnimatePresence>
      {anchor && layout && (
        <>
          <motion.button
            type="button"
            aria-label={t('reading.closeStatusChoicesAria')}
            className="fixed inset-0 z-[118] cursor-default bg-transparent"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={() => { backdropArmedRef.current = true; }}
            onClick={() => {
              if (!backdropArmedRef.current) return; // the opening press's release
              backdropArmedRef.current = false;
              onClose();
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
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          />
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
                  onClick={() => onSelect(status)}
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

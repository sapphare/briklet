import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '../lib/utils';
import { statusDotColors, statusLabels } from '../lib/status';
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

  useEffect(() => {
    if (!anchor) setHovered(null);
  }, [anchor]);

  useEffect(() => {
    if (!anchor) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [anchor, onClose]);

  const layout = anchor ? getLayout(anchor) : null;
  const active =
    hovered ?? (currentStatus && currentStatus !== 'new' ? (currentStatus as ChoiceStatus) : null);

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
            aria-label="Close status choices"
            className="fixed inset-0 z-[118] cursor-default bg-transparent"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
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
            aria-label={`Set status for ${word}`}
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
                  aria-label={statusLabels[status]}
                  title={statusLabels[status]}
                  data-status={status}
                  data-selected={selected}
                  data-slot="status-arc-item"
                  className={cn(
                    'group pointer-events-auto absolute flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center hover:z-10 focus-visible:z-10 focus-visible:outline-none',
                    selected && 'z-10',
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
                {statusLabels[readout.status]}
              </motion.div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

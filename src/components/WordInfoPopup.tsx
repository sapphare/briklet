import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { Pencil } from 'lucide-react';
import { Badge } from './ui/badge';
import { cn } from '../lib/utils';
import { statusColorsReading, statusLabelKey } from '../lib/status';
import { resolveTranslation } from '../lib/vocab';
import AnnotationImage from './AnnotationImage';
import type { WordAnnotation } from '../types';

/** The pressed/hovered word's box in viewport coordinates. Shares the shape of
    `StatusArcAnchor`, so readers can pass the same rect to either overlay. */
export interface WordInfoAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface WordInfoPopupProps {
  annotation: WordAnnotation;
  vocabulary: Record<string, WordAnnotation>;
  anchor: WordInfoAnchor;
  /** Touch devices: the popup is tappable (opens the editor) and casts a
      dismiss-on-outside-tap backdrop. Desktop hover keeps it inert. */
  interactive?: boolean;
  onActivate?: () => void;
  onDismiss?: () => void;
}

const MARGIN = 8; // viewport collision gap
const GAP = 8; // gap between the word and the popup

/**
 * The compact word card: word, image, translation, parent and status. Desktop
 * shows it on hover; touch devices show the SAME card when an annotated word is
 * tapped (there is no hover there). It anchors above the word, flips below when
 * there is no room, and is clamped to the viewport on both axes so it is never
 * clipped off-screen.
 */
export default function WordInfoPopup({
  annotation,
  vocabulary,
  anchor,
  interactive,
  onActivate,
  onDismiss,
}: WordInfoPopupProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const reposition = useCallback(() => {
    const el = panelRef.current;
    if (!el) return;
    // offsetWidth/Height ignore the enter/exit transform (motion scales the
    // panel), so the size measured here is the final, untransformed one. A
    // hidden (visibility: hidden) element still has layout, so this works
    // before the first paint — the popup never flashes off-position.
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const centreX = (anchor.left + anchor.right) / 2;
    const left = Math.min(Math.max(centreX - width / 2, MARGIN), Math.max(MARGIN, vw - MARGIN - width));
    let top = anchor.top - GAP - height; // preferred: above the word
    if (top < MARGIN) top = anchor.bottom + GAP; // no room above → below
    if (top + height > vh - MARGIN) top = Math.max(MARGIN, vh - MARGIN - height);
    setPos(prev => (prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5 ? prev : { left, top }));
  }, [anchor]);

  // Measure + place whenever the anchor (or the word's content height) changes,
  // and keep it inside the viewport if the window resizes/rotates.
  //
  // The previous position is NOT cleared while re-measuring: a layout effect
  // runs before paint, so the new spot is in place for the frame the user sees,
  // and the panel never blinks to `visibility: hidden` (which a tap could
  // otherwise catch mid-flight) when a re-render hands it a fresh anchor.
  useLayoutEffect(() => {
    reposition();
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, [reposition]);

  return (
    <>
      {interactive && (
        <div
          aria-hidden="true"
          data-slot="word-info-backdrop"
          className="fixed inset-0 z-[104]"
          onClick={() => onDismiss?.()}
        />
      )}
      <motion.div
        ref={panelRef}
        data-slot="word-info-popup"
        role={interactive ? 'button' : undefined}
        aria-label={interactive ? t('reading.editWordAria', { word: annotation.word }) : undefined}
        initial={{ opacity: 0, y: 5, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 5, scale: 0.95 }}
        transition={{ duration: 0.15 }}
        onClick={interactive ? onActivate : undefined}
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
        className={cn(
          'fixed z-[105] w-52 bg-card border border-hairline rounded-2xl shadow-xl p-3 text-sm',
          interactive ? 'cursor-pointer text-left' : 'pointer-events-none',
        )}
      >
        <div className="font-bold border-b border-hairline pb-1 mb-1 truncate tracking-tight-apple">
          {annotation.word}
        </div>
        {annotation.imageUrl && (
          <AnnotationImage
            url={annotation.imageUrl}
            className="mb-2 h-24 w-full rounded-lg border border-hairline object-cover"
          />
        )}
        <div className="text-primary font-medium line-clamp-2">{resolveTranslation(vocabulary, annotation)}</div>
        {annotation.parentWord && (
          <div className="text-[10px] text-muted-foreground mt-1 italic flex items-center gap-1">
            <span className="opacity-60">{t('reading.parentLabel')}</span>
            <span className="font-medium text-foreground">{annotation.parentWord}</span>
          </div>
        )}
        {annotation.usageContext && (
          <div className="text-[11px] text-muted-foreground mt-1.5 italic line-clamp-2">
            {annotation.usageContext}
          </div>
        )}
        {/* 'new' words are the not-yet-seen default — no category badge to show */}
        {annotation.status !== 'new' && (
          <div className="mt-2 flex gap-1">
            <Badge
              variant="outline"
              className={cn('text-[9px] px-1 py-0 h-4 rounded-full', statusColorsReading[annotation.status])}
            >
              {t(`common.status.${statusLabelKey[annotation.status]}`)}
            </Badge>
          </div>
        )}
        {interactive && (
          <div className="mt-2 flex items-center gap-1 border-t border-hairline pt-2 text-[11px] font-medium text-muted-foreground">
            <Pencil className="h-3 w-3" />
            {t('reading.tapToEdit')}
          </div>
        )}
      </motion.div>
    </>
  );
}

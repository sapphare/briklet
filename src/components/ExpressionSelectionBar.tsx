import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookmarkCheck, BookmarkPlus, Languages, Sparkles, WandSparkles, X } from 'lucide-react';
import { Button } from './ui/button';
import { cn } from '../lib/utils';

export interface SelectionBarRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface ExpressionSelectionBarProps {
  /** Union rect of the selected runs (viewport coords). */
  rect: SelectionBarRect;
  /** AI Explain hidden entirely when AI is off. */
  aiExplainVisible: boolean;
  /** Enabled+requestable=false renders muted (still tappable → setup notice). */
  aiExplainMuted: boolean;
  /** BookmarkCheck state when the expression already exists in vocabulary. */
  isDuplicate: boolean;
  /** First-use coach line shown directly above the pill (session-local). */
  hint?: string | null;
  onTranslate: () => void;
  onExplain: () => void;
  onSaveExpression: () => void;
  onCreateCards: () => void;
  onCancel: () => void;
}

/**
 * BRK-01 unified selection action bar (RECONCILED D2, UX §1.5): one floating
 * pill in both readers, LTR shell, viewport-clamped, docked to the bottom
 * when it fits neither below nor above the selection. Button order is exact:
 * Translate · AI Explain (gated) · Save expression · Create cards · Cancel.
 * Showing the bar sends nothing anywhere.
 */
/** Clamp a center-anchored pill fully inside [MARGIN, vw - MARGIN]. */
const dockedSafeLeft = (centerX: number, measuredWidth: number, vw: number, margin: number): number =>
  Math.round(
    Math.min(
      Math.max(centerX - measuredWidth / 2, margin),
      Math.max(margin, vw - margin - measuredWidth),
    ),
  );

export default function ExpressionSelectionBar({
  rect,
  aiExplainVisible,
  aiExplainMuted,
  isDuplicate,
  hint,
  onTranslate,
  onExplain,
  onSaveExpression,
  onCreateCards,
  onCancel,
}: ExpressionSelectionBarProps) {
  const { t } = useTranslation();
  const barRef = useRef<HTMLDivElement>(null);
  const [barSize, setBarSize] = useState({ width: 0, height: 56 });
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 400,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));

  // Measure the real pill (width + height): button count/labels change with
  // AI gating, duplicate state and the coach hint, and the clamp below must
  // use the rendered size — never a center-anchored transform that can
  // push half the bar off either viewport edge.
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const measure = () => {
      setBarSize({ width: el.offsetWidth || 0, height: el.offsetHeight || 56 });
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [aiExplainVisible, isDuplicate, hint]);

  const MARGIN = 8;
  const vw = viewport.width;
  const vh = viewport.height;
  const barHeight = barSize.height;
  const maxBarWidth = Math.max(0, vw - MARGIN * 2);
  const measuredWidth = barSize.width > 0 ? Math.min(barSize.width, maxBarWidth) : Math.min(340, maxBarWidth);
  const centerX = (rect.left + rect.right) / 2;
  // Pure left-edge clamp (no translateX(-50%)): the whole pill always sits
  // inside [MARGIN, vw - MARGIN], even for selections hugging an edge.
  const left = dockedSafeLeft(centerX, measuredWidth, vw, MARGIN);
  // Clear the 24px handle circle centered on rect.bottom / rect.top.
  const belowTop = rect.bottom + 16;
  const aboveTop = rect.top - 12 - barHeight;
  const docked = belowTop + barHeight > vh - MARGIN && aboveTop < MARGIN;
  const top = docked ? undefined : belowTop + barHeight <= vh - MARGIN ? belowTop : Math.max(MARGIN, aboveTop);
  const clampedLeft = docked ? undefined : left;

  const buttonClass =
    'flex min-h-12 min-w-11 shrink-0 flex-col items-center justify-center gap-0.5 px-1.5 text-[10.5px] leading-tight sm:min-h-11 sm:flex-row sm:gap-1.5 sm:px-2 sm:text-[13px]';

  return (
    <div
      ref={barRef}
      data-slot="word-selection-bar-wrap"
      dir="ltr"
      className={cn('fixed z-[100] flex flex-col items-center gap-1.5', docked && 'inset-x-2')}
      style={
        docked
          ? { bottom: 'max(8px, env(safe-area-inset-bottom))', maxWidth: 'calc(100vw - 16px)' }
          : {
              left: clampedLeft,
              top,
              maxWidth: 'calc(100vw - 16px)',
            }
      }
    >
      {hint && (
        <div
          data-slot="word-selection-hint"
          className="pointer-events-none rounded-full border border-hairline bg-popover px-3 py-1 text-center text-[11px] font-medium text-muted-foreground shadow-sm"
        >
          {hint}
        </div>
      )}
      <div
        role="toolbar"
        aria-label={t('reading.selectionActionsAria')}
        data-slot="word-selection-bar"
        className={cn(
          'flex max-w-full items-center gap-0.5 overflow-x-auto rounded-2xl border border-hairline bg-popover p-1.5 brick-shadow',
          docked && 'justify-center',
        )}
      >
      <Button type="button" variant="ghost" className={buttonClass} onClick={onTranslate}>
        <Languages className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('reading.selectionTranslate')}</span>
      </Button>
      {aiExplainVisible && (
        <Button
          type="button"
          variant="ghost"
          className={cn(buttonClass, aiExplainMuted && 'text-muted-foreground opacity-60')}
          aria-label={t('reading.selectionAiExplainAria')}
          data-muted={aiExplainMuted || undefined}
          onClick={onExplain}
        >
          <Sparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{t('reading.selectionAiExplain')}</span>
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        className={buttonClass}
        aria-label={t('reading.selectionSaveExpression')}
        onClick={onSaveExpression}
      >
        {isDuplicate ? (
          <BookmarkCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
        ) : (
          <BookmarkPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}
        <span className="sm:hidden">{t('reading.selectionSave')}</span>
        <span className="hidden sm:inline">{t('reading.selectionSaveExpression')}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        className={buttonClass}
        aria-label={t('reading.createCardsAria')}
        onClick={onCreateCards}
      >
        <WandSparkles className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('reading.selectionCards')}</span>
      </Button>
      <Button
        type="button"
        variant="ghost"
        className={cn(buttonClass, 'min-w-11')}
        aria-label={t('reading.selectionCancel')}
        onClick={onCancel}
      >
        <X className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('reading.selectionCancel')}</span>
      </Button>
      </div>
    </div>
  );
}

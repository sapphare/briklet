import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { Check, CornerDownRight, MessageCircle, Pencil } from 'lucide-react';
import { chatText } from '../locales/chat';
import { Button } from './ui/button';
import { Badge } from './ui/badge';
import { cn } from '../lib/utils';
import { statusColors, statusColorsReading, statusDotColors, statusLabelKey } from '../lib/status';
import { resolveTranslation } from '../lib/vocab';
import { useApp } from '../context/AppContext';
import type { LearningStatus, WordAnnotation } from '../types';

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
  /** Surface form encountered in the text when recognized via a parent's forms[]. */
  encounteredWord?: string;
  /** Touch devices: the panel is interactive (status + Save + More) and casts
      a dismiss-on-outside-tap backdrop. Desktop hover keeps it inert. */
  interactive?: boolean;
  onActivate?: () => void;
  onDismiss?: () => void;
  /** §9 contextual action: ask Brikky about this exact word occurrence.
      The reader supplies the chat opening with the tapped sentence. */
  onAskBrikky?: () => void;
}

const MARGIN = 8; // viewport collision gap
const GAP = 8; // gap between the word and the popup
const PANEL_WIDTH = 320; // desktop popover width

/** Status order for the quick picker, matching the annotation dialog. */
const STATUS_ORDER: LearningStatus[] = [
  'new',
  'learning-1',
  'learning-2',
  'learning-3',
  'known',
  'ignore',
];

/**
 * Quick word lookup. Desktop hover shows a compact, non-interactive card.
 * Touch shows the same information as a bottom sheet (max 55dvh) with a
 * six-status picker, Save and More details. The advanced annotation dialog is
 * only opened from More, so a tap on a word never jumps straight into a form.
 * Everything is fixed-positioned: dismissing never moves the reading page.
 */
export default function WordInfoPopup({
  annotation,
  vocabulary,
  anchor,
  encounteredWord,
  interactive,
  onActivate,
  onDismiss,
  onAskBrikky,
}: WordInfoPopupProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { t } = useTranslation();
  const { languages, saveWord, settings } = useApp();
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches,
  );
  const [status, setStatus] = useState<LearningStatus>(annotation.status);

  const sheet = !!interactive && compact;

  useEffect(() => {
    setStatus(annotation.status);
  }, [annotation.status, annotation.word]);

  useEffect(() => {
    const query = window.matchMedia('(max-width: 639px)');
    const onChange = () => setCompact(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!interactive || !onDismiss) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Own the key while the sheet is open: otherwise the reader's own
        // Escape handler also runs and can leave the reading screen.
        event.preventDefault();
        event.stopPropagation();
        onDismiss();
      }
    };
    // Capture phase: the reader handles Escape for its own chrome and may stop
    // propagation before the event bubbles to window.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [interactive, onDismiss]);

  // Move focus into the panel without scrolling the reading page (preventScroll
  // is essential on touch: focusing an offscreen element would shift the page).
  useEffect(() => {
    if (!interactive) return;
    panelRef.current?.focus({ preventScroll: true });
  }, [interactive, annotation.word]);

  const reposition = useCallback(() => {
    const el = panelRef.current;
    if (!el || sheet) return;
    // offsetWidth/Height ignore the enter/exit transform, so the measured size
    // is the final one and the panel never flashes off-position.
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
  }, [anchor, sheet]);

  useLayoutEffect(() => {
    reposition();
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, [reposition]);

  const langName = languages.find(language => language.id === annotation.language)?.name
    ?? annotation.language.toUpperCase();
  const translation = resolveTranslation(vocabulary, annotation);
  const statusLabel = t(`common.status.${statusLabelKey[status]}`);
  const changed = status !== annotation.status;

  const handleSave = () => {
    if (changed) {
      saveWord(annotation.word, annotation.language, { status });
    }
    onDismiss?.();
  };

  return (
    <>
      {interactive && (
        <div
          aria-hidden="true"
          data-slot="word-info-backdrop"
          className={cn('fixed inset-0 z-[104]', sheet && 'bg-foreground/10')}
          onClick={() => onDismiss?.()}
        />
      )}
      <motion.div
        ref={panelRef}
        data-slot="word-info-popup"
        role={interactive ? 'dialog' : undefined}
        aria-modal={false}
        tabIndex={interactive ? -1 : undefined}
        aria-label={interactive ? t('reading.editWordAria', { word: annotation.word }) : undefined}
        initial={sheet ? { opacity: 0 } : { opacity: 0, y: 5, scale: 0.95 }}
        animate={sheet ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
        exit={sheet ? { opacity: 0 } : { opacity: 0, y: 5, scale: 0.95 }}
        transition={{ duration: 0.15 }}
        style={sheet ? undefined : { left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden', width: PANEL_WIDTH, maxWidth: 'calc(100vw - 24px)' }}
        className={cn(
          'fixed z-[105] bg-card text-sm text-card-foreground outline-none',
          sheet
            ? 'inset-x-0 bottom-0 max-h-[55dvh] overflow-y-auto overscroll-contain rounded-t-xl border-t border-border px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-8px_30px_rgb(0_0_0_/_0.16)]'
            : 'rounded-xl border border-border p-3 shadow-lg',
          !interactive && 'pointer-events-none',
        )}
      >
        {sheet && (
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-border" aria-hidden="true" />
        )}

        <div className="min-w-0">
          <h2 className="break-words font-heading text-[22px] font-bold leading-tight tracking-tight">
            {encounteredWord ?? annotation.word}
          </h2>
          {encounteredWord && (
            <p data-slot="word-info-parent" className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <CornerDownRight className="size-3 shrink-0" aria-hidden="true" />
              <span>{t('dialogs.childOfParent', { parent: annotation.word })}</span>
            </p>
          )}
          <p className="mt-0.5 flex items-center gap-1.5 text-xs leading-4 text-muted-foreground">
            <span
              className={cn('size-2 shrink-0 rounded-full', statusDotColors[status])}
              aria-hidden="true"
            />
            <span className="truncate">{langName}</span>
            <span aria-hidden="true">·</span>
            <span>{statusLabel}</span>
          </p>
        </div>

        {translation && (
          <p className="mt-2 line-clamp-3 text-base leading-6 text-foreground">{translation}</p>
        )}

        {annotation.usageContext && (
          <p className="mt-1.5 line-clamp-2 text-sm leading-5 text-muted-foreground">
            {annotation.usageContext}
          </p>
        )}

        {interactive ? (
          <>
            <div className="mt-3" role="group" aria-label={t('dialogs.learningStatus')}>
              <div className="grid grid-cols-3 gap-2">
                {STATUS_ORDER.map((option) => {
                  const selected = status === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setStatus(option)}
                      className={cn(
                        'flex min-h-11 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors',
                        selected
                          ? cn('border-transparent ring-1 ring-foreground/15', statusColors[option])
                          : 'border-border bg-background text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                      )}
                    >
                      {selected ? (
                        <Check className="size-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <span className={cn('size-2 shrink-0 rounded-full', statusDotColors[option])} aria-hidden="true" />
                      )}
                      <span className="truncate">{t(`common.status.${statusLabelKey[option]}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-3 flex gap-2 border-t border-border pt-3">
              <Button size="lg" onClick={handleSave} className="flex-1">
                <Check className="size-4" />
                {changed ? t('common.save') : t('common.close')}
              </Button>
              <Button size="lg" variant="outline" onClick={onActivate} className="flex-1">
                <Pencil className="size-4" />
                {t('dialogs.moreDetails')}
              </Button>
            </div>
            {onAskBrikky && (
              <Button
                size="lg"
                variant="outline"
                className="mt-2 w-full justify-start gap-2"
                onClick={onAskBrikky}
                aria-label={chatText(settings.uiLocale, 'askAboutWord', { word: annotation.word })}
              >
                <MessageCircle className="size-4 shrink-0" />
                {chatText(settings.uiLocale, 'askAboutWord', { word: annotation.word })}
              </Button>
            )}
          </>
        ) : (
          annotation.status !== 'new' && (
            <div className="mt-2">
              <Badge
                variant="outline"
                className={cn('h-5 rounded-md px-1.5 text-[11px]', statusColorsReading[annotation.status])}
              >
                {t(`common.status.${statusLabelKey[annotation.status]}`)}
              </Badge>
            </div>
          )
        )}
      </motion.div>
    </>
  );
}

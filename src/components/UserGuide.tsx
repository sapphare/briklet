import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Upload,
  BookOpen,
  MousePointerClick,
  Brain,
  Layers,
  Search,
  BookMarked,
  Repeat2,
  BarChart3,
  ChevronDown,
  Sparkles,
  Hand,
  Zap,
  ArrowLeftRight,
  Keyboard,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '../lib/utils';
import { statusLabelKey } from '../lib/status';
import type { LearningStatus } from '../types';

/** Core loop — the four steps a new user goes through. */
const STEPS = [
  { icon: Upload, title: 'guide.stepAddTitle', text: 'guide.stepAddText' },
  { icon: BookOpen, title: 'guide.stepReadTitle', text: 'guide.stepReadText' },
  { icon: MousePointerClick, title: 'guide.stepAnnotateTitle', text: 'guide.stepAnnotateText' },
  { icon: Brain, title: 'guide.stepReviewTitle', text: 'guide.stepReviewText' },
];

/** Touch-only reading gestures. */
const TOUCH_HINTS = [
  { icon: MousePointerClick, title: 'guide.touchTapTitle', text: 'guide.touchTapText' },
  { icon: Hand, title: 'guide.touchLongPressTitle', text: 'guide.touchLongPressText' },
  { icon: Zap, title: 'guide.touchDoubleTapTitle', text: 'guide.touchDoubleTapText' },
  { icon: ArrowLeftRight, title: 'guide.touchSwipeTitle', text: 'guide.touchSwipeText' },
];

/**
 * Desktop-only keyboard shortcuts (both reader engines). Keys are grouped per
 * status: `4` and `K` both mean Known, so they share one chip.
 */
const STATUS_KEYS: { keys: string[]; status: LearningStatus }[] = [
  { keys: ['1'], status: 'learning-1' },
  { keys: ['2'], status: 'learning-2' },
  { keys: ['3'], status: 'learning-3' },
  { keys: ['4', 'K'], status: 'known' },
  { keys: ['I'], status: 'ignore' },
];

const NAV_KEYS = [
  { keys: ['←', '→', 'Space'], text: 'guide.navTurnPage' },
  { keys: ['Esc'], text: 'guide.navEscape' },
  { keys: ['⌘K', 'Ctrl K'], text: 'guide.navPalette' },
];

/** Feature tour — the rest of what Briklet does. */
const FEATURES = [
  { icon: MousePointerClick, title: 'guide.featureTapTitle', text: 'guide.featureTapText' },
  { icon: Layers, title: 'guide.featureStatusTitle', text: 'guide.featureStatusText' },
  { icon: Search, title: 'guide.featureSearchTitle', text: 'guide.featureSearchText' },
  { icon: BookMarked, title: 'guide.featureVocabTitle', text: 'guide.featureVocabText' },
  { icon: Repeat2, title: 'guide.featureSrsTitle', text: 'guide.featureSrsText' },
  { icon: BarChart3, title: 'guide.featureStatsTitle', text: 'guide.featureStatsText' },
];

function Key({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-hairline bg-muted px-1 text-[10px] font-semibold text-foreground">
      {children}
    </kbd>
  );
}

interface UserGuideProps {
  /** Start expanded (first-run onboarding) vs collapsed (Home for returning users). */
  defaultOpen?: boolean;
  className?: string;
}

/**
 * User guide — the same content in two presentations: a compact collapsible
 * card at the bottom of Home for everyone, and an expanded onboarding block in
 * the first-run empty state. Pure content, no app state involved.
 *
 * The "While you read" tips are audience-specific: `.touch-only-hint` is hidden
 * on fine-pointer desktops and `.desktop-only-hint` on touch devices, so each
 * user only reads the controls they actually have.
 */
export default function UserGuide({ defaultOpen = false, className }: UserGuideProps) {
  const [open, setOpen] = useState(defaultOpen);
  const { t } = useTranslation();

  return (
    <section className={cn('overflow-hidden rounded-xl border border-hairline bg-card ring-1 ring-foreground/10', className)}>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className="flex min-h-[44px] w-full items-center gap-3 px-4 py-2.5 text-left md:px-5"
      >
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10">
          <Sparkles className="h-4 w-4 text-primary" />
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold tracking-tight-apple md:text-base">{t('guide.title')}</h3>
          <p className="hidden text-xs text-muted-foreground sm:block">
            {t('guide.subtitle')}
          </p>
        </div>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')}
        />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="overflow-hidden"
          >
            <div className="space-y-6 border-t border-hairline px-4 py-5 md:px-5">
              {/* Core loop */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('guide.gettingStarted')}</h4>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {STEPS.map(({ icon: Icon, title, text }, i) => (
                    <div key={title} className="rounded-xl border border-hairline bg-muted/30 p-3.5">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                        </span>
                        <span className="text-sm font-semibold tracking-tight-apple">
                          {i + 1}. {t(title)}
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{t(text)}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Reading controls — device specific */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('guide.whileYouRead')}</h4>

                {/* Touch */}
                <div className="touch-only-hint rounded-xl border border-hairline bg-muted/30 p-3.5">
                  <p className="flex items-center gap-2 text-sm font-semibold tracking-tight-apple">
                    <Hand className="h-4 w-4 text-primary" />
                    {t('guide.onTouchscreen')}
                  </p>
                  <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                    {TOUCH_HINTS.map(({ icon: Icon, title, text }) => (
                      <li key={title} className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-background/70">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold tracking-tight-apple">{t(title)}</span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{t(text)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Desktop keyboard */}
                <div className="desktop-only-hint rounded-xl border border-hairline bg-muted/30 p-3.5">
                  <p className="flex items-center gap-2 text-sm font-semibold tracking-tight-apple">
                    <Keyboard className="h-4 w-4 text-primary" />
                    {t('guide.onKeyboard')}
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    {t('guide.keyboardBodyBefore')}
                    <span className="font-medium text-foreground">{t('guide.keyboardBodyK')}</span>
                    {t('guide.keyboardBodyMiddle')}
                    <span className="font-medium text-foreground">{t('guide.keyboardBodyI')}</span>
                    {t('guide.keyboardBodyAfter')}
                  </p>
                  <ul data-testid="guide-status-keys" className="mt-3 flex flex-wrap gap-2">
                    {STATUS_KEYS.map(({ keys, status }) => (
                      <li
                        key={status}
                        className="flex items-center gap-1.5 rounded-full border border-hairline bg-background/70 px-2 py-1"
                      >
                        <span className="flex items-center gap-0.5">
                          {keys.map((k, i) => (
                            <span key={k} className="flex items-center gap-0.5">
                              {i > 0 && <span className="text-[10px] text-muted-foreground">/</span>}
                              <Key>{k}</Key>
                            </span>
                          ))}
                        </span>
                        <span className="text-xs font-medium">{t(`common.status.${statusLabelKey[status]}`)}</span>
                      </li>
                    ))}
                  </ul>
                  <ul className="mt-3 space-y-1.5">
                    {NAV_KEYS.map(({ keys, text }) => (
                      <li key={text} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                        {keys.map(k => <Key key={k}>{k}</Key>)}
                        <span className="ml-0.5 leading-relaxed text-foreground/80">{t(text)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Features tour */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('guide.features')}</h4>
                <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                  {FEATURES.map(({ icon: Icon, title, text }) => (
                    <div key={title} className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
                        <Icon className="h-4 w-4 text-primary" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold tracking-tight-apple">{t(title)}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{t(text)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

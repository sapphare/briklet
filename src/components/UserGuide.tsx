import { useState } from 'react';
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

/** Core loop — the four steps a new user goes through. */
const STEPS = [
  { icon: Upload, title: 'Add something to read', text: 'Import a book (EPUB, FB2, HTML) or paste a text, and pick its language.' },
  { icon: BookOpen, title: 'Read', text: 'Open any text from your Library and read it naturally — no dictionary needed.' },
  { icon: MousePointerClick, title: 'Annotate words', text: 'Tap a word to add its translation, an image, or tags, and set a learning status.' },
  { icon: Brain, title: 'Review', text: 'Words you’ve met become flashcards. Each day, review the ones that are due.' },
];

/** Touch-only reading gestures. */
const TOUCH_HINTS = [
  { icon: MousePointerClick, title: 'Tap a word', text: 'Opens the word editor — translation, image, tags and learning status.' },
  {
    icon: Hand,
    title: 'Long-press (tap and hold) a word',
    text: 'Opens the quick status ring and holds it right around the word — Familiar sits at the bottom, Ignore on the right. Pick one and the ring closes.',
  },
  {
    icon: Zap,
    title: 'Double-tap a word',
    text: 'Skips the ring and applies the shortcut you chose in Settings → Reading Gestures (ignores the word by default).',
  },
  { icon: ArrowLeftRight, title: 'Swipe left or right', text: 'Turns the page while reading a book.' },
];

/**
 * Desktop-only keyboard shortcuts (both reader engines). Keys are grouped per
 * status: `4` and `K` both mean Known, so they share one chip.
 */
const STATUS_KEYS = [
  { keys: ['1'], label: 'Familiar' },
  { keys: ['2'], label: 'Learning' },
  { keys: ['3'], label: 'Solid' },
  { keys: ['4', 'K'], label: 'Known' },
  { keys: ['I'], label: 'Ignore' },
];

const NAV_KEYS = [
  { keys: ['←', '→', 'Space'], text: 'Turn the page in a book and move between chapters.' },
  { keys: ['Esc'], text: 'Leave the reader and go back to the Library.' },
  { keys: ['⌘K', 'Ctrl K'], text: 'Open the command palette.' },
];

/** Feature tour — the rest of what Briklet does. */
const FEATURES = [
  { icon: MousePointerClick, title: 'Tap to translate', text: 'Hover or tap any word in a text to see its translation instantly.' },
  { icon: Layers, title: 'Learning statuses', text: 'Words move Familiar → Learning → Solid → Known; ignore the ones you don’t need.' },
  { icon: Search, title: 'In-text search', text: 'Find any word or phrase in the current text, highlighted with one-tap jumps.' },
  { icon: BookMarked, title: 'Vocabulary', text: 'Every word you’ve met in one place — filter by status, language, or tags, and edit.' },
  { icon: Repeat2, title: 'Spaced repetition', text: 'SM-2 scheduling decides when each word comes back for review.' },
  { icon: BarChart3, title: 'Statistics', text: 'Charts of your vocabulary growth and recent activity.' },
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
          <h3 className="text-sm font-semibold tracking-tight-apple md:text-base">How to use Briklet</h3>
          <p className="hidden text-xs text-muted-foreground sm:block">
            The core loop, the reading gestures and the keyboard in one place.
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
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Getting started</h4>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {STEPS.map(({ icon: Icon, title, text }, i) => (
                    <div key={title} className="rounded-xl border border-hairline bg-muted/30 p-3.5">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                        </span>
                        <span className="text-sm font-semibold tracking-tight-apple">
                          {i + 1}. {title}
                        </span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{text}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Reading controls — device specific */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">While you read</h4>

                {/* Touch */}
                <div className="touch-only-hint rounded-xl border border-hairline bg-muted/30 p-3.5">
                  <p className="flex items-center gap-2 text-sm font-semibold tracking-tight-apple">
                    <Hand className="h-4 w-4 text-primary" />
                    On a touchscreen
                  </p>
                  <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                    {TOUCH_HINTS.map(({ icon: Icon, title, text }) => (
                      <li key={title} className="flex items-start gap-2.5">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-background/70">
                          <Icon className="h-3.5 w-3.5 text-primary" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-xs font-semibold tracking-tight-apple">{title}</span>
                          <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{text}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Desktop keyboard */}
                <div className="desktop-only-hint rounded-xl border border-hairline bg-muted/30 p-3.5">
                  <p className="flex items-center gap-2 text-sm font-semibold tracking-tight-apple">
                    <Keyboard className="h-4 w-4 text-primary" />
                    On a keyboard
                  </p>
                  <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                    Hover a word, then tap a key to set its status instantly — no dialog needed. The number
                    keys walk the ladder; <span className="font-medium text-foreground">K</span> and{' '}
                    <span className="font-medium text-foreground">I</span> jump straight to the ends.
                  </p>
                  <ul data-testid="guide-status-keys" className="mt-3 flex flex-wrap gap-2">
                    {STATUS_KEYS.map(({ keys, label }) => (
                      <li
                        key={label}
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
                        <span className="text-xs font-medium">{label}</span>
                      </li>
                    ))}
                  </ul>
                  <ul className="mt-3 space-y-1.5">
                    {NAV_KEYS.map(({ keys, text }) => (
                      <li key={text} className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
                        {keys.map(k => <Key key={k}>{k}</Key>)}
                        <span className="ml-0.5 leading-relaxed text-foreground/80">{text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {/* Features tour */}
              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Features</h4>
                <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
                  {FEATURES.map(({ icon: Icon, title, text }) => (
                    <div key={title} className="flex items-start gap-3">
                      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10">
                        <Icon className="h-4 w-4 text-primary" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold tracking-tight-apple">{title}</p>
                        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{text}</p>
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

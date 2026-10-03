import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { deriveHomeData, HomeContinueReading, HomeData, HomeRecent } from '../lib/home';
import {
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronRight,
  Globe,
  Layers,
  Plus,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Progress } from '../components/ui/progress';
import { cn } from '../lib/utils';
import { Placeholder, formatLabel } from '../components/LibraryCard';
import UserGuide from '../components/UserGuide';
import PageLayout from '../components/PageLayout';
import { motion } from 'motion/react';

interface HomeViewProps {
  onOpenText: (id: string) => void;
  onStartReview: () => void;
  onViewAll: () => void;
  onAddText: () => void;
  onImportBook: () => void;
}

/**
 * Typography system — three deliberate roles, used consistently:
 *   display  Space Grotesk (font-heading) — page/section/content titles
 *   mono     JetBrains Mono (font-mono)   — eyebrows, metadata, counts, actions
 *   sans     Geist                        — descriptions, excerpts, supporting copy
 */

/** One shared recipe for dashboard actions, so LIBRARY / REVIEW / Continue
 *  Reading / Start Review all read as the same component family. */
const actionClass = 'h-10 gap-2 font-mono text-xs font-bold uppercase tracking-wider';

/** Mono metadata label — the technical voice of the interface. */
const metaClass = 'font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground';

export default function HomeView({
  onOpenText,
  onStartReview,
  onViewAll,
  onAddText,
  onImportBook,
}: HomeViewProps) {
  const { texts, vocabulary, languages, readingProgress, settings } = useApp();

  // All Home data derives from the real app state in ONE place (lib/home.ts),
  // shared by the desktop and mobile presentations below — they can never
  // disagree about what to show.
  const data = useMemo(
    () => deriveHomeData({ texts, vocabulary, languages, readingProgress, hideParentWords: settings.hideParentWords }),
    [texts, vocabulary, languages, readingProgress, settings.hideParentWords],
  );
  const continueReading = data.continueReading;

  return (
    <PageLayout className="lg:space-y-8">
      {/* Header — no container: spacing and alignment define the section.
          Mono eyebrow, display title, mono subtitle, actions on the right. */}
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div className="space-y-1.5">
          <p className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-primary">
            {data.greeting}
          </p>
          <h1 className="font-heading text-3xl font-bold uppercase leading-[1.05] tracking-tight sm:text-4xl">
            Briklet Dashboard
          </h1>
          <p className="font-mono text-xs text-muted-foreground">
            Continue reading where you left off or review due flashcards
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <Button variant="outline" onClick={onViewAll} className={actionClass}>
            Library ({texts.length})
          </Button>
          <Button onClick={onStartReview} disabled={data.dueCount === 0} className={actionClass}>
            <Brain className="size-3.5" />
            Review ({data.dueCount})
          </Button>
        </div>
      </div>

      {data.hasTexts ? (
        <>
          {continueReading && (
            <ContinueReadingCard
              item={continueReading}
              onOpen={() => onOpenText(continueReading.text.id)}
            />
          )}
          {data.dueCount > 0 && (
            <ReviewDueStrip dueCount={data.dueCount} onStartReview={onStartReview} />
          )}
          <RecentlyOpenedSection recent={data.recent} onOpenText={onOpenText} onViewAll={onViewAll} />
          <ProgressSection data={data} />
          {/* Returning users: a compact collapsible guide sits at the bottom. */}
          <UserGuide />
        </>
      ) : (
        <>
          <EmptyState onAddText={onAddText} onImportBook={onImportBook} />
          {/* First run: the full guide is part of the onboarding, expanded. */}
          <UserGuide defaultOpen />
        </>
      )}
    </PageLayout>
  );
}

/**
 * Continue Reading — the one large card on the page (it is the primary
 * interactive object). A compact decorative panel, then a measured content
 * column: mono metadata, display title, supporting copy, and a progress bar
 * that sits directly beside its CTA instead of stretching to the far edge.
 */
function ContinueReadingCard({ item, onOpen }: { item: HomeContinueReading; onOpen: () => void }) {
  const { text, progress, langName } = item;
  const label = formatLabel(text.format);

  return (
    <div data-slot="continue-reading" className="overflow-hidden rounded-xl border border-hairline bg-card ring-1 ring-foreground/10">
      <div className="flex flex-col sm:flex-row">
        {/* Decorative panel: compact 240px column on desktop, thin strip on phones. */}
        {text.coverUrl ? (
          <img
            src={text.coverUrl}
            alt={`${text.title} cover`}
            className="h-28 w-full object-cover sm:h-auto sm:w-60 sm:shrink-0"
          />
        ) : (
          <Placeholder label={label} className="h-28 w-full sm:h-auto sm:w-60 sm:shrink-0" />
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-3 p-5 md:p-6">
          {/* Metadata — language and format, each stated exactly once. */}
          <div className={cn('flex items-center gap-2', metaClass)}>
            <span className="flex items-center gap-1.5">
              <Globe className="size-3" />
              {langName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{label}</span>
          </div>

          {/* Content title — display family. */}
          <h3 className="line-clamp-2 font-heading text-xl font-semibold leading-tight tracking-tight md:text-2xl">
            {text.title}
          </h3>

          {/* Supporting copy — readable sans (author only; the language is
              already in the metadata row, so it is never repeated). */}
          {text.author && (
            <p className="truncate text-sm text-muted-foreground">{text.author}</p>
          )}

          {/* The progress read-out and its CTA span the whole content column:
              the bar fills the space, the button anchors the right edge. */}
          <div className="mt-auto flex flex-col gap-3 sm:flex-row sm:items-end sm:gap-6">
            <div className="min-w-0 flex-1 space-y-1.5">
              <span className={cn('block', metaClass)}>{progress}% read</span>
              <Progress value={progress} className="[&_[data-slot=progress-track]]:h-1.5" />
            </div>
            <Button onClick={onOpen} className={cn(actionClass, 'w-full shrink-0 sm:w-auto')}>
              <BookOpen className="size-3.5" />
              Continue Reading
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Review Due — a compact strip (~96px on desktop), not another hero card:
 * brain icon, display title, mono count, one action.
 */
function ReviewDueStrip({ dueCount, onStartReview }: { dueCount: number; onStartReview: () => void }) {
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-hairline bg-card px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:py-6">
      <div className="flex min-w-0 items-center gap-3">
        <Brain className="size-5 shrink-0 text-primary" />
        <div className="min-w-0">
          <h3 className="font-heading text-base font-bold tracking-tight">Review Due</h3>
          <p className={cn('mt-0.5', metaClass)}>
            <span className="tabular-nums text-foreground">{dueCount}</span> words ready
          </p>
        </div>
      </div>
      <Button onClick={onStartReview} className={cn(actionClass, 'w-full sm:w-auto')}>
        <Brain className="size-3.5" />
        Start Review
      </Button>
    </div>
  );
}

/**
 * Recently Opened — desktop shows up to 3 compact cards in one row; mobile
 * swaps the grid for a horizontally scrollable carousel (edge-to-edge bleed,
 * snap) so nothing gets squeezed into a phone-width column.
 */
function RecentlyOpenedSection({
  recent,
  onOpenText,
  onViewAll,
}: {
  recent: HomeRecent[];
  onOpenText: (id: string) => void;
  onViewAll: () => void;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <h3 className="font-heading text-base font-bold tracking-tight">Recently Opened</h3>
        {recent.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onViewAll}
            className="gap-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-primary hover:text-primary"
          >
            View all
            <ChevronRight className="size-3.5" />
          </Button>
        )}
      </div>

      {recent.length === 0 ? (
        <div className="rounded-xl border border-hairline bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">Your recently opened texts will appear here.</p>
          <Button variant="outline" onClick={onViewAll} className={cn(actionClass, 'mt-3')}>
            <BookOpen className="size-3.5" />
            Browse Library
          </Button>
        </div>
      ) : (
        <>
          <div className="hidden grid-cols-3 gap-4 md:grid">
            {recent.slice(0, 3).map(r => (
              <RecentCard key={r.text.id} item={r} onOpen={() => onOpenText(r.text.id)} />
            ))}
          </div>
          <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 snap-x snap-mandatory md:hidden">
            {recent.map(r => (
              <RecentCard
                key={r.text.id}
                item={r}
                onOpen={() => onOpenText(r.text.id)}
                className="w-44 shrink-0 snap-start"
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function RecentCard({ item, onOpen, className }: { item: HomeRecent; onOpen: () => void; className?: string }) {
  const { text, langName } = item;
  const authorLabel = text.author ? `${text.author} · ${langName}` : langName;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "group min-h-[44px] overflow-hidden rounded-xl border border-hairline bg-card text-left ring-1 ring-foreground/10 transition-all hover:border-primary/30",
        className,
      )}
    >
      {text.coverUrl ? (
        <img src={text.coverUrl} alt={`${text.title} cover`} loading="lazy" className="h-24 w-full object-cover" />
      ) : (
        <Placeholder label={formatLabel(text.format)} className="h-24 w-full" />
      )}
      <div className="space-y-1 p-3">
        <p className="line-clamp-1 font-heading text-sm font-semibold tracking-tight">{text.title}</p>
        <p className="truncate text-xs text-muted-foreground">{authorLabel}</p>
      </div>
    </button>
  );
}

/**
 * Your progress — three compact stat cards: tinted icon chip, mono label,
 * mono value. Colors stay on the canonical ladder (lib/status.ts): the
 * learning metric keeps the Familiar orange it has always used (it aggregates
 * learning-1/2/3), known is the canonical green, the total uses brick primary.
 */
function ProgressSection({ data }: { data: HomeData }) {
  const stats = [
    {
      label: 'Total Words',
      value: data.totalWords,
      icon: Layers,
      chip: 'bg-primary/10 text-primary',
      valueClass: 'text-foreground',
    },
    {
      label: 'In Learning',
      value: data.learningCount,
      icon: TrendingUp,
      chip: 'bg-[#E36F1C]/10 text-[#E36F1C]',
      valueClass: 'text-[#E36F1C]',
    },
    {
      label: 'Known Words',
      value: data.knownCount,
      icon: CheckCircle2,
      chip: 'bg-green-500/10 text-green-500',
      valueClass: 'text-green-500',
    },
  ];

  return (
    <section className="space-y-3">
      <h3 className="font-heading text-base font-bold tracking-tight">Your progress</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
        {stats.map(s => (
          <div
            key={s.label}
            className="flex items-center gap-3.5 rounded-2xl border border-hairline bg-card px-5 py-4 ring-1 ring-foreground/10"
          >
            <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-full', s.chip)}>
              <s.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className={metaClass}>{s.label}</p>
              <p className={cn('font-mono text-2xl font-bold tabular-nums tracking-tight', s.valueClass)}>
                {s.value}
              </p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * First-run empty state (no texts at all) — onboarding copy plus the two
 * existing flows: Import a Book and Add a Text. Desktop places the actions
 * side by side; mobile stacks them full-width.
 */
function EmptyState({ onAddText, onImportBook }: { onAddText: () => void; onImportBook: () => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex flex-col items-center justify-center py-16 text-center space-y-6 md:py-24"
    >
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-muted">
        <BookOpen className="h-10 w-10 text-muted-foreground" />
      </div>
      <div className="space-y-2">
        <h3 className="font-heading text-2xl font-bold tracking-tight">Start learning through texts</h3>
        <p className="mx-auto max-w-sm text-base text-muted-foreground">
          Add something you actually want to read.
        </p>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-3 pt-2 md:w-auto md:max-w-none md:flex-row">
        <Button variant="outline" onClick={onImportBook} className="h-12 w-full gap-2 md:w-auto md:px-6">
          <Upload className="size-4" />
          Import a Book
        </Button>
        <Button onClick={onAddText} className="h-12 w-full gap-2 md:w-auto md:px-6">
          <Plus className="size-4" />
          Add a Text
        </Button>
      </div>
    </motion.div>
  );
}

import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { deriveHomeData, HomeContinueReading, HomeData, HomeRecent } from '../lib/home';
import {
  Home as HomeIcon,
  BookOpen,
  Brain,
  ChevronRight,
  Globe,
  Plus,
  Upload,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Badge } from '../components/ui/badge';
import { Progress } from '../components/ui/progress';
import { cn } from '../lib/utils';
import { statusDotColors } from '../lib/status';
import { Placeholder, formatLabel } from '../components/LibraryCard';
import UserGuide from '../components/UserGuide';
import PageLayout from '../components/PageLayout';
import PageHeader from '../components/PageHeader';
import { motion } from 'motion/react';

interface HomeViewProps {
  onOpenText: (id: string) => void;
  onStartReview: () => void;
  onViewAll: () => void;
  onAddText: () => void;
  onImportBook: () => void;
}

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
      <PageHeader icon={HomeIcon} title="Home" subtitle="Your reading and learning overview." />
      <div className="space-y-1">
        <h2 className="text-2xl font-semibold tracking-tight-apple md:text-3xl">{data.greeting}</h2>
        <p className="text-base text-muted-foreground">Continue where you left off.</p>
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
            <ReviewDueCard dueCount={data.dueCount} onStartReview={onStartReview} />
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
 * Continue Reading — one component, two deliberate presentations: a wide
 * horizontal card on desktop (cover column left, details + progress + CTA
 * right) that stacks into a full-width mobile card with the cover on top and
 * a full-width touch CTA.
 */
function ContinueReadingCard({ item, onOpen }: { item: HomeContinueReading; onOpen: () => void }) {
  const { text, progress, langName } = item;
  const label = formatLabel(text.format);
  const authorLabel = text.author ? `${text.author} · ${langName}` : langName;

  return (
    <div className="overflow-hidden rounded-xl border border-hairline bg-card ring-1 ring-foreground/10">
      <div className="flex flex-col md:flex-row">
        {/* Media: full-width strip on mobile, fixed cover column on desktop */}
        {text.coverUrl ? (
          <img
            src={text.coverUrl}
            alt={`${text.title} cover`}
            className="h-44 w-full object-cover md:h-52 md:w-52 md:shrink-0"
          />
        ) : (
          <Placeholder label={label} className="h-44 w-full md:h-52 md:w-52 md:shrink-0" />
        )}

        <div className="flex min-w-0 flex-1 flex-col gap-4 p-5 md:p-6">
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="gap-1 rounded-full border-hairline">
              <Globe className="h-3 w-3" />
              {langName}
            </Badge>
            <Badge variant="outline" className="rounded-full border-hairline text-[10px] uppercase text-muted-foreground">
              {label}
            </Badge>
          </div>

          <div className="min-w-0">
            <h3 className="line-clamp-2 text-xl font-semibold tracking-tight-apple md:text-2xl">
              {text.title}
            </h3>
            <p className="mt-1 truncate text-sm text-muted-foreground">{authorLabel}</p>
          </div>

          <div className="mt-auto space-y-3">
            {/* Desktop: the bar and the CTA share one row */}
            <div className="hidden items-end justify-between gap-4 md:flex">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex justify-between text-xs font-medium text-muted-foreground">
                  <span>{progress}% read</span>
                </div>
                <Progress value={progress} className="[&_[data-slot=progress-track]]:h-1.5" />
              </div>
              <Button onClick={onOpen} className="h-10 shrink-0 gap-2">
                <BookOpen className="h-4 w-4" />
                Continue Reading
              </Button>
            </div>
            {/* Mobile: full-width CTA stacked under the bar */}
            <div className="space-y-1.5 md:hidden">
              <div className="flex justify-between text-xs font-medium text-muted-foreground">
                <span>{progress}% read</span>
              </div>
              <Progress value={progress} className="[&_[data-slot=progress-track]]:h-1.5" />
            </div>
            <Button onClick={onOpen} className="h-11 w-full gap-2 md:hidden">
              <BookOpen className="h-4 w-4" />
              Continue Reading
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Review Due — compact. Mobile keeps the label to "Review" + "words due";
 * desktop says "Review Due" + "words ready". Never the full Review settings
 * screen — just the count and one action.
 */
function ReviewDueCard({ dueCount, onStartReview }: { dueCount: number; onStartReview: () => void }) {
  return (
    <div className="rounded-xl border border-hairline bg-card ring-1 ring-foreground/10">
      <div className="flex flex-col gap-3 p-5 md:flex-row md:items-center md:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
            <Brain className="h-5 w-5 text-primary" />
          </div>
          <div className="min-w-0">
            <h3 className="text-lg font-semibold tracking-tight-apple">
              <span className="md:hidden">Review</span>
              <span className="hidden md:inline">Review Due</span>
            </h3>
            <p className="text-sm text-muted-foreground">
              <span className="font-semibold tabular-nums text-foreground">{dueCount}</span>{' '}
              <span className="md:hidden">words due</span>
              <span className="hidden md:inline">words ready</span>
            </p>
          </div>
        </div>
        <Button onClick={onStartReview} className="h-11 w-full shrink-0 gap-2 md:h-10 md:w-auto">
          <Brain className="h-4 w-4" />
          Start Review
        </Button>
      </div>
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
        <h3 className="text-lg font-semibold tracking-tight-apple">Recently Opened</h3>
        {recent.length > 0 && (
          <Button variant="ghost" size="sm" onClick={onViewAll} className="gap-0.5 text-primary hover:text-primary">
            View all
            <ChevronRight className="h-4 w-4" />
          </Button>
        )}
      </div>

      {recent.length === 0 ? (
        <div className="rounded-2xl border border-hairline bg-card p-6 text-center">
          <p className="text-sm text-muted-foreground">Your recently opened texts will appear here.</p>
          <Button variant="outline" onClick={onViewAll} className="mt-3 h-11 gap-2 md:h-10">
            <BookOpen className="h-4 w-4" />
            Browse Library
          </Button>
        </div>
      ) : (
        <>
          <div className="hidden grid-cols-3 gap-4 md:grid lg:gap-6">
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
        <img src={text.coverUrl} alt={`${text.title} cover`} loading="lazy" className="h-28 w-full object-cover" />
      ) : (
        <Placeholder label={formatLabel(text.format)} className="h-28 w-full" />
      )}
      <div className="space-y-0.5 p-3">
        <p className="line-clamp-1 text-sm font-semibold tracking-tight-apple">{text.title}</p>
        <p className="truncate text-xs text-muted-foreground">{authorLabel}</p>
      </div>
    </button>
  );
}

/**
 * Your progress — the same three numbers everywhere; desktop shows a stat card
 * with three cells, mobile a compact wrapped row (the Vocabulary-page pattern).
 */
function ProgressSection({ data }: { data: HomeData }) {
  const stats = [
    { label: 'words', value: data.totalWords, dot: null as string | null },
    { label: 'learning', value: data.learningCount, dot: statusDotColors['learning-1'] },
    { label: 'known', value: data.knownCount, dot: statusDotColors['known'] },
  ];

  return (
    <section className="space-y-2">
      <h3 className="text-base font-semibold tracking-tight-apple">Your progress</h3>
      <div className="hidden grid-cols-3 divide-x divide-border/50 overflow-hidden rounded-2xl border border-hairline bg-card ring-1 ring-foreground/10 md:grid">
        {stats.map(s => (
          <div key={s.label} className="flex flex-col items-center gap-1 px-4 py-4">
            <span className="text-2xl font-semibold tabular-nums tracking-tight-apple">{s.value}</span>
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
              {s.dot && <span className={cn('h-2 w-2 rounded-full', s.dot)} />}
              {s.label}
            </span>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm md:hidden">
        <span className="text-foreground">
          <span className="font-semibold tabular-nums">{data.totalWords}</span>{' '}
          <span className="text-muted-foreground">words</span>
        </span>{' '}
        <span className="flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', statusDotColors['learning-1'])} />
          <span className="font-semibold tabular-nums">{data.learningCount}</span>{' '}
          <span className="text-muted-foreground">learning</span>
        </span>{' '}
        <span className="flex items-center gap-1.5">
          <span className={cn('h-2 w-2 rounded-full', statusDotColors['known'])} />
          <span className="font-semibold tabular-nums">{data.knownCount}</span>{' '}
          <span className="text-muted-foreground">known</span>
        </span>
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
        <h3 className="text-2xl font-semibold tracking-tight-apple">Start learning through texts</h3>
        <p className="mx-auto max-w-sm text-base text-muted-foreground">
          Add something you actually want to read.
        </p>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-3 pt-2 md:w-auto md:max-w-none md:flex-row">
        <Button variant="outline" onClick={onImportBook} className="h-12 w-full gap-2 md:w-auto md:px-6">
          <Upload className="h-4 w-4" />
          Import a Book
        </Button>
        <Button onClick={onAddText} className="h-12 w-full gap-2 md:w-auto md:px-6">
          <Plus className="h-4 w-4" />
          Add a Text
        </Button>
      </div>
    </motion.div>
  );
}

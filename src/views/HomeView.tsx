import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { deriveHomeData, HomeContinueReading, HomeData, HomeRecent } from '../lib/home';
import { resolveAtmosphere } from '../lib/atmosphere';
import HomeAtmosphere from '../components/HomeAtmosphere';
import {
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronRight,
  Flame,
  Globe,
  Layers,
  Plus,
  Target,
  TrendingUp,
  Upload,
  Zap,
} from 'lucide-react';
import { Button } from '../components/ui/button';
import { Progress } from '../components/ui/progress';
import { cn } from '../lib/utils';
import { formatReadingLabel } from '../lib/readingProgress';
import { Placeholder, formatLabel } from '../components/LibraryCard';
import UserGuide from '../components/UserGuide';
import PageLayout from '../components/PageLayout';

interface HomeViewProps {
  onOpenText: (id: string) => void;
  onStartReview: () => void;
  onViewAll: () => void;
  onViewStats?: () => void;
  onAddText: () => void;
  onImportBook: () => void;
}

/** Mono metadata label — the technical voice of the interface (original). */
const metaClass = 'font-mono text-[10px] font-bold uppercase tracking-[0.15em] text-muted-foreground';

/** One shared recipe for Home actions (original ed3074fc treatment):
 *  uppercase bold mono labels, original h-10 desktop sizing, >=44px targets on mobile. */
const actionClass = 'h-10 gap-2 font-mono text-xs font-bold uppercase tracking-wider max-sm:min-h-11';

/**
 * Home answers three questions in order: what am I reading, what is due, and
 * how is it going. Only the continue-reading card carries a shadow; every other
 * surface is a single 1px border. All values come from `deriveHomeData` or the
 * real text list — nothing is fabricated in the view.
 */
export default function HomeView({
  onOpenText,
  onStartReview,
  onViewAll,
  onViewStats,
  onAddText,
  onImportBook,
}: HomeViewProps) {
  const { texts, vocabulary, languages, readingProgress, settings, preferences, gamification, homeLanguage } = useApp();
  const { t } = useTranslation();

  const data = useMemo(
    () => deriveHomeData({ texts, vocabulary, languages, readingProgress, gamification, settings, preferences }),
    [texts, vocabulary, languages, readingProgress, gamification, settings, preferences],
  );

  // Most recently opened text (completed included) drives the match mode.
  // An empty language list passes undefined, so the resolver never assumes
  // 'en' just because that is the app's last-resort UI fallback.
  const atmosphere = useMemo(() => {
    // A stored homeLanguage can outlive an empty language list (deleted or an
    // imported state). Do not let that stale id turn into an implicit 'en'
    // background: with no configured languages, the neutral art is correct.
    const scopedSettings = languages.length ? settings : { ...settings, homeLanguage: undefined };
    return resolveAtmosphere(
      scopedSettings,
      data.recent[0]?.text?.language,
      languages.length ? homeLanguage : undefined,
    );
  }, [settings, data.recent, homeLanguage, languages.length]);

  return (
    <HomeAtmosphere
      {...atmosphere}
      settingsMode={settings.atmosphere?.mode ?? 'match'}
    >
      <PageLayout className="max-sm:space-y-5 lg:space-y-8">
      {/* Editorial hero — the only Home title. No header actions. An active
          atmosphere gets room beneath the text so the scene is actually seen;
          minimal keeps the original compact rhythm. */}
      <header className={cn('max-w-2xl space-y-1.5', atmosphere.src && atmosphere.intensity > 0 && 'min-h-[104px] sm:min-h-[168px]')}>
        <p className="text-[13px] leading-5 text-foreground/80">
          {t(`home.greeting.${data.greeting}`)}
        </p>
        <h1 className="font-heading text-[26px] font-bold uppercase leading-[1.15] tracking-tight text-foreground sm:text-[32px]">
          {t('home.dashboardTitle')}
        </h1>
        {data.hasTexts && (
          <p className="text-sm leading-5 text-foreground/80">{t('home.subtitle')}</p>
        )}
        {data.gamificationEnabled && data.streak > 0 && <StreakBadge streak={data.streak} />}
      </header>

      {data.hasTexts ? (
        <>
          {data.continueReading ? (
            <ContinueReadingCard
              item={data.continueReading}
              onOpen={() => onOpenText(data.continueReading!.text.id)}
            />
          ) : (
            <QuietStart onBrowse={onViewAll} onAddText={onAddText} />
          )}

          {data.dueCount > 0 && (
            <ReviewDueStrip dueCount={data.dueCount} onStartReview={onStartReview} />
          )}

          <Bookshelf
            recent={data.recent}
            totalTexts={texts.length}
            onOpenText={onOpenText}
            onViewAll={onViewAll}
          />

          <LearningSummary
            totalWords={data.totalWords}
            learning={data.learningCount}
            known={data.knownCount}
            xp={data.xp}
            gamificationEnabled={data.gamificationEnabled}
            onViewStats={onViewStats}
          />
          {data.gamificationEnabled && <DailyGoalRing goal={data.dailyGoal} />}
        </>
      ) : (
        <>
          <EmptyState onAddText={onAddText} onImportBook={onImportBook} />
          {/* First run only: one collapsed guide, never a blocking tour. */}
          <UserGuide />
        </>
      )}
      </PageLayout>
    </HomeAtmosphere>
  );
}

/**
 * Continue reading — the primary object on the page and the only shadowed
 * surface. 88x120 cover on phones, 220px column on desktop. The saved
 * reading position (chapter or anchor percent) sits on its own line above
 * the Words coverage bar — the two are never blended, and there is no
 * invented page count.
 */
function ContinueReadingCard({ item, onOpen }: { item: HomeContinueReading; onOpen: () => void }) {
  const { t } = useTranslation();
  const { text, progress, langName, reading } = item;
  const label = formatLabel(text.format, t('common.format.text'));
  const readingLabel = formatReadingLabel(reading, text, t, { variant: 'home-continue' });

  return (
    <section
      data-slot="continue-reading"
      aria-labelledby="home-continue-title"
      className="overflow-hidden rounded-xl border border-border bg-card shadow-sm"
    >
      <div className="flex gap-4 p-4 sm:gap-6 sm:p-5">
        <div className="h-[120px] w-[88px] shrink-0 overflow-hidden rounded-lg border border-border bg-muted sm:h-auto sm:w-[220px] sm:self-stretch">
          {text.coverUrl ? (
            <img
              src={text.coverUrl}
              alt={t('library.coverAlt', { title: text.title })}
              data-slot="cover-image"
              className="size-full object-cover"
            />
          ) : (
            <Placeholder className="size-full rounded-none" />
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:gap-3">
          <p className="flex items-center gap-1.5 text-xs leading-4 text-muted-foreground" data-slot="card-metadata">
            <Globe className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{langName} · {label}</span>
          </p>

          {/* UI-direction block, isolated title run: RTL titles keep bidi
              punctuation inside <bdi dir="auto"> but stay anchored next to
              the cover and metadata like every other Home heading. */}
          <h2
            id="home-continue-title"
            className="line-clamp-2 break-words text-start font-heading text-[22px] font-bold leading-[1.2] tracking-tight text-foreground"
          >
            <bdi dir="auto">{text.title}</bdi>
          </h2>

          {text.author && (
            <p data-slot="continue-author" className="truncate text-start text-sm leading-5 text-muted-foreground">
              <bdi dir="auto">{text.author}</bdi>
            </p>
          )}

          <div className="mt-auto space-y-1.5 pt-2">
            {readingLabel && (
              <p className="truncate font-mono text-[13px] tabular-nums text-muted-foreground" data-slot="reading-position">
                {readingLabel}
              </p>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-[13px] font-medium tabular-nums text-muted-foreground" data-slot="vocabulary-coverage-label">
                {t('library.vocabulary')}: {progress}%
              </span>
            </div>
            <Progress value={progress} aria-label={t('library.vocabularyCoverage', { percent: progress })} />
          </div>

          <Button onClick={onOpen} className={cn(actionClass, 'mt-1 w-full sm:w-auto sm:self-start')}>
            <BookOpen className="size-4" />
            {t('home.continueReading')}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** No book in progress: a quiet choice, not a fake progress value. */
function QuietStart({ onBrowse, onAddText }: { onBrowse: () => void; onAddText: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="rounded-xl border border-border bg-card p-5">
      <h2 className="font-heading text-[22px] font-bold leading-tight tracking-tight">
        {t('library.startReading')}
      </h2>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button onClick={onBrowse} className={cn(actionClass, 'w-full sm:w-auto')}>
          <BookOpen className="size-4" />
          {t('home.browseLibrary')}
        </Button>
        <Button variant="outline" onClick={onAddText} className={cn(actionClass, 'w-full sm:w-auto')}>
          <Plus className="size-4" />
          {t('home.addText')}
        </Button>
      </div>
    </section>
  );
}

/** One compact row, only when something is due. No second count. */
function ReviewDueStrip({ dueCount, onStartReview }: { dueCount: number; onStartReview: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 sm:min-h-[76px] sm:flex-row sm:items-center sm:justify-between sm:px-5">
      <div className="flex min-w-0 items-center gap-3">
        <Brain className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <p className="min-w-0 text-sm leading-5 text-foreground">
          {t('home.reviewDueWords', { count: dueCount })}
        </p>
      </div>
      <Button onClick={onStartReview} className={cn(actionClass, 'w-full sm:w-auto')}>
        {t('home.startReview')}
      </Button>
    </section>
  );
}

/**
 * Bookshelf of recently opened books. Up to three covers sit in a static grid;
 * more than three become a horizontal snap row on phones (no gutters bleed).
 */
function Bookshelf({
  recent,
  totalTexts,
  onOpenText,
  onViewAll,
}: {
  recent: HomeRecent[];
  totalTexts: number;
  onOpenText: (id: string) => void;
  onViewAll: () => void;
}) {
  const { t } = useTranslation();
  if (recent.length === 0) return null;
  const scrolls = recent.length > 3;

  return (
    <section className="space-y-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="font-heading text-lg font-bold leading-6 tracking-tight">
          {t('home.recentlyOpened')}
        </h2>
        <Button
          variant="ghost"
          onClick={onViewAll}
          className={cn(actionClass, 'shrink-0 px-2 text-primary-text hover:text-primary-text')}
        >
          {t('home.libraryButton', { count: totalTexts })}
          <ChevronRight className="size-3.5" aria-hidden="true" />
        </Button>
      </div>

      {scrolls ? (
        <>
          <div className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:hidden">
            {recent.map((item) => (
              <BookCard
                key={item.text.id}
                item={item}
                onOpen={() => onOpenText(item.text.id)}
                className="w-[46%] max-w-[176px] shrink-0 snap-start"
              />
            ))}
          </div>
          <div className="hidden sm:flex sm:flex-wrap sm:gap-4">
            {recent.slice(0, 3).map((item) => (
              <BookCard key={item.text.id} item={item} onOpen={() => onOpenText(item.text.id)} className="sm:w-[184px]" />
            ))}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-3 gap-3 sm:flex sm:gap-4">
          {recent.map((item) => (
            <BookCard key={item.text.id} item={item} onOpen={() => onOpenText(item.text.id)} className="sm:w-[184px]" />
          ))}
        </div>
      )}
    </section>
  );
}

function BookCard({ item, onOpen, className }: { item: HomeRecent; onOpen: () => void; className?: string }) {
  const { t } = useTranslation();
  const { text, langName, reading } = item;
  const label = formatLabel(text.format, t('common.format.text'));
  // Shared label helper: tiles never show "Not started" or a generic state;
  // only a real progress percent / chapter indicator (or Completed) appears.
  const readingLabel = formatReadingLabel(reading, text, t, { variant: 'home-tile' });

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${t('library.openBook')}: ${text.title}`}
      className={cn(
        'group min-h-11 overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <div className="aspect-[3/4] w-full overflow-hidden bg-muted">
        {text.coverUrl ? (
          <img
            src={text.coverUrl}
            alt=""
            loading="lazy"
            data-slot="cover-image"
            className="size-full object-cover"
          />
        ) : (
          <Placeholder className="size-full rounded-none" />
        )}
      </div>
      <div className="space-y-0.5 p-3">
        <p data-slot="home-tile-title" className="line-clamp-2 break-words text-start text-sm font-semibold leading-5 tracking-tight">
          <bdi dir="auto">{text.title}</bdi>
        </p>
        <p className="truncate text-xs leading-4 text-muted-foreground" data-slot="card-metadata">
          {langName} · {label}
        </p>
        {readingLabel && (
          <p className="truncate text-xs leading-4 text-muted-foreground" data-slot="reading-position">
            {readingLabel}
          </p>
        )}
      </div>
    </button>
  );
}

/** Streak badge — restored original pill under the greeting (static). */
function StreakBadge({ streak }: { streak: number }) {
  const { t } = useTranslation();
  const label = t('home.streakDays', { count: streak });
  return (
    <span
      className="mt-2 inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/10 px-3 py-1.5"
      aria-label={label}
    >
      <span className="relative flex items-center">
        <Flame className="size-4 text-[var(--status-1-line)]" aria-hidden="true" />
        {streak >= 7 && (
          <span className="absolute -right-1.5 -top-1.5 size-2 rounded-full bg-amber-500" />
        )}
      </span>
      <span className="font-mono text-sm font-bold tabular-nums text-foreground">{streak}</span>
      <span className="font-mono text-[11px] font-bold uppercase tracking-[0.15em] text-foreground">{t('home.streakShort', { count: streak })}</span>
    </span>
  );
}

/** XP/level bar — restored original card; renders only with gamification on. */
function XpProgressCard({ xp }: { xp: HomeData['xp'] }) {
  const { t } = useTranslation();
  const progress = xp.nextLevelXp > 0 ? (xp.currentLevelXp / xp.nextLevelXp) * 100 : 0;
  return (
    <div
      data-slot="home-xp-card"
      className="flex items-center gap-3.5 rounded-2xl border border-hairline bg-card px-5 py-4 ring-1 ring-foreground/10"
    >
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Zap className="size-5" aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={metaClass}>{t('home.level', { level: xp.level })}</p>
        <div className="mt-1.5 flex items-center gap-3">
          <Progress value={progress} className="h-2 flex-1 [&_[data-slot=progress-track]]:h-2" />
          <span className="whitespace-nowrap font-mono text-sm font-bold tabular-nums text-primary-text">
            {xp.currentLevelXp} / {xp.nextLevelXp}
          </span>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">{t('home.totalXp', { total: xp.total })}</p>
      </div>
    </div>
  );
}

/** Daily goal ring — restored original; only with gamification on. */
function DailyGoalRing({ goal }: { goal: HomeData['dailyGoal'] }) {
  const { t } = useTranslation();
  const progress = goal.target > 0 ? goal.current / goal.target : 0;
  const pct = Math.min(100, Math.round(progress * 100));
  const isComplete = goal.completed || progress >= 1;
  const goalLabels: Record<string, string> = {
    review_cards: t('gamification.goals.reviewCards'),
    reading_minutes: t('gamification.goals.readingMinutes'),
    words_learned: t('gamification.goals.wordsLearned'),
    xp_earned: t('gamification.goals.xpEarned'),
  };
  return (
    <section className="space-y-3" aria-labelledby="home-daily-goal-title">
      <h2 id="home-daily-goal-title" className="font-heading text-base font-bold tracking-tight">{t('home.dailyGoal')}</h2>
      <div
        data-slot="home-daily-goal"
        className="flex items-center gap-5 rounded-2xl border border-hairline bg-card px-5 py-4 ring-1 ring-foreground/10"
      >
        <div className="relative size-20 shrink-0">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
            <circle cx="50" cy="50" r="42" className="text-muted" strokeWidth="8" stroke="currentColor" fill="none" />
            <circle
              cx="50" cy="50" r="42"
              className={cn('transition-all duration-500', isComplete ? 'text-green-500' : 'text-primary')}
              strokeWidth="8"
              strokeDasharray={`${pct * 2.639} 263.9`}
              strokeLinecap="round"
              stroke="currentColor"
              fill="none"
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="font-mono text-xl font-bold tabular-nums">{goal.current}</span>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Target className="size-4 text-primary" aria-hidden="true" />
            <p className={metaClass}>{t('home.dailyGoal')}</p>
            {isComplete && <CheckCircle2 className="size-4 text-green-500" aria-hidden="true" />}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {goal.current} / {goal.target} {goalLabels[goal.type] ?? goal.type}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t('stats.resetsAtMidnight')}</p>
        </div>
      </div>
    </section>
  );
}

/**
 * Your progress — restored original colored stat cards (tinted icon chip,
 * mono label/value) on real deriveHomeData metrics, plus the XP card when
 * gamification is enabled. The Statistics jump stays (improved navigation).
 */
function LearningSummary({
  totalWords,
  learning,
  known,
  xp,
  gamificationEnabled,
  onViewStats,
}: {
  totalWords: number;
  learning: number;
  known: number;
  xp: HomeData['xp'];
  gamificationEnabled: boolean;
  onViewStats?: () => void;
}) {
  const { t } = useTranslation();
  const stats = [
    {
      label: t('home.totalWords'),
      value: totalWords,
      icon: Layers,
      chip: 'bg-primary/10 text-primary',
      valueClass: 'text-foreground',
    },
    {
      label: t('home.inLearning'),
      value: learning,
      icon: TrendingUp,
      chip: 'bg-[var(--status-1-bg)] text-[var(--status-1-line)]',
      valueClass: 'text-[var(--status-1-line)]',
    },
    {
      label: t('home.knownWords'),
      value: known,
      icon: CheckCircle2,
      chip: 'bg-[var(--status-known-bg)] text-[var(--status-known-line)]',
      valueClass: 'text-[var(--status-known-line)]',
    },
  ];

  return (
    <section className="space-y-3" aria-labelledby="home-learning-title">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 id="home-learning-title" className="font-heading text-lg font-bold leading-6 tracking-tight">
          {t('home.progressTitle')}
        </h2>
        {onViewStats && (
          <Button
            variant="ghost"
            onClick={onViewStats}
            className={cn(actionClass, 'shrink-0 px-2 text-primary-text hover:text-primary-text')}
          >
            {t('nav.statistics')}
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>
      <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.label}
            data-slot="progress-card"
            className="flex items-center gap-3 rounded-2xl border border-hairline bg-card px-4 py-3 ring-1 ring-foreground/10 sm:gap-3.5 sm:px-5 sm:py-4"
          >
            <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full sm:size-11', stat.chip)}>
              <stat.icon className="size-4 sm:size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className={metaClass}>{stat.label}</p>
              <p className={cn('font-mono text-base font-bold tabular-nums tracking-tight sm:text-2xl', stat.valueClass)}>
                {stat.value}
              </p>
            </div>
          </div>
        ))}
        {gamificationEnabled && <XpProgressCard xp={xp} />}
      </div>
    </section>
  );
}

/** First-run empty state: one sentence, two real ways in. */
function EmptyState({ onAddText, onImportBook }: { onAddText: () => void; onImportBook: () => void }) {
  const { t } = useTranslation();
  return (
    <section className="flex flex-col items-center justify-center space-y-5 py-12 text-center md:py-20">
      <div className="flex size-16 items-center justify-center rounded-full bg-muted">
        <BookOpen className="size-8 text-muted-foreground" aria-hidden="true" />
      </div>
      <div className="space-y-1.5">
        <h2 className="font-heading text-[26px] font-bold leading-tight tracking-tight">
          {t('home.emptyTitle')}
        </h2>
        <p className="mx-auto max-w-sm text-sm leading-5 text-muted-foreground">
          {t('home.emptySubtitle')}
        </p>
      </div>
      <div className="flex w-full max-w-xs flex-col gap-2.5 pt-1 md:w-auto md:max-w-none md:flex-row">
        <Button onClick={onAddText} className={cn(actionClass, 'w-full md:w-auto')}>
          <Plus className="size-4" />
          {t('home.addText')}
        </Button>
        <Button variant="outline" onClick={onImportBook} className={cn(actionClass, 'w-full md:w-auto')}>
          <Upload className="size-4" />
          {t('home.importBook')}
        </Button>
      </div>
    </section>
  );
}

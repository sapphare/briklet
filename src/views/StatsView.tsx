import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { 
  Card, 
  CardContent, 
  CardDescription, 
  CardHeader, 
  CardTitle 
} from '../components/ui/card';
import { 
  PieChart, 
  Pie, 
  Cell, 
  ResponsiveContainer, 
  Tooltip, 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid,
  AreaChart,
  Area,
  ComposedChart,
} from 'recharts';
import { 
  BookOpen,
  CheckCircle2,
  Table,
  TrendingUp,
  BarChart3,
  Globe,
  Flame,
  Trophy,
  Target,
  Lock,
  Sparkles,
  Library,
  Star,
  Zap,
  Brain,
  ChevronDown,
  type LucideIcon,
} from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { format, startOfDay, eachDayOfInterval, subDays, addDays, isSameDay, startOfMonth } from 'date-fns';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';
import { statusChartColors } from '../lib/status';
import { countVocabulary } from '../lib/vocab';
import { safeLanguageFilter } from '../lib/preferences';
import { dateFnsLocale, formatNumber } from '../lib/intlFormat';
import { cn } from '../lib/utils';
import { Button } from '../components/ui/button';
import { ACHIEVEMENTS, currentStreak } from '../lib/gamification';
import type { DailyGoal, GamificationState, LanguageConfig, WeeklyGoal } from '../types';

/** Achievement definitions store their icon as a name (data-driven) — resolve
    it to a component here. */
const ACHIEVEMENT_ICONS: Record<string, LucideIcon> = {
  Sparkles, Flame, Trophy, BookOpen, Library, Brain, Star,
};

/** A flattened achievement row for display (definition + unlock/progress). */
interface AchievementView {
  id: string;
  nameKey: string;
  descriptionKey: string;
  icon: string;
  category: string;
  xpReward?: number;
  unlocked: boolean;
  progress: number;
}

// Briklet orange — the dominant chart color (no more generic blue).
const ORANGE = '#E36F1C';

// Shared understated tooltip: muted date/status label + bold orange value.
interface ChartTooltipProps {
  active?: boolean;
  payload?: Array<{ value?: number | string; name?: string | number }>;
  label?: string | number;
  valueLabel?: string;
}

function ChartTooltip({ active, payload, label, valueLabel }: ChartTooltipProps) {
  const { t } = useTranslation();
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-hairline bg-popover px-3 py-2 text-xs shadow-md">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-semibold text-primary-text">{payload[0].value} {valueLabel ?? t('stats.words')}</div>
    </div>
  );
}

/**
 * The language scope selector — PageHeader actions at every width (44px+ touch
 * target, O14), so it is mounted exactly once.
 */
function LanguageFilter({ value, onChange, languages }: {
  value: string;
  onChange: (value: string) => void;
  languages: LanguageConfig[];
}) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(val) => onChange(val ?? 'all')}>
      <SelectTrigger className="min-h-11 w-full md:min-w-[180px]">
        <Globe className="h-4 w-4" />
        <SelectValue placeholder={t('common.allLanguages')} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t('common.allLanguages')}</SelectItem>
        {languages.map(l => (
          <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function StatsView() {
  const { vocabulary, texts, languages, preferences, updatePreferences, gamification } = useApp();
  const { t, i18n } = useTranslation();
  // Every number on the page describes this selection — "All Languages" by
  // default. Persisted per screen, so Stats keeps its own language filter.
  const langFilter = safeLanguageFilter(preferences.statsLanguage, languages);
  const setLangFilter = (value: string) => updatePreferences({ statsLanguage: value });

  const vocabList = useMemo(() => {
    const all = Object.values(vocabulary);
    return langFilter === 'all' ? all : all.filter(v => v.language === langFilter);
  }, [vocabulary, langFilter]);

  // ONE pass over the in-scope vocabulary supplies the KPIs, the status tallies
  // and the per-day buckets every chart reads. (Each chart used to walk the
  // whole list once per day, i.e. O(days × words) work on every render.)
  // Shared counting (data13 #1): ignored records are excluded from EVERY
  // number on this page — total, tallies, activity buckets and this-month —
  // so Stats agrees with Home/Vocabulary (countVocabulary).
  const stats = useMemo(() => {
    const byDay = new Map<number, number>();
    const monthStart = startOfMonth(new Date()).getTime();
    let createdThisMonth = 0;
    let earliest = Infinity;
    for (const v of vocabList) {
      if (v.status === 'ignore') continue;
      const created = new Date(v.createdAt);
      const day = startOfDay(created).getTime();
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
      if (day < earliest) earliest = day;
      if (created.getTime() >= monthStart) createdThisMonth++;
    }
    const counts = countVocabulary(vocabList);
    return { byDay, known: counts.known, learning: counts.learning, createdThisMonth, earliest, total: counts.total };
  }, [vocabList]);

  // Vocabulary Distribution — learning-status categories only. 'new' words are
  // the not-yet-seen default state (not a category), so like ignored words they
  // stay out of the distribution until they get a real learning status.
  // Percentages are of the CATEGORIZED total so the ring stays full.
  const distribution = useMemo(() => {
    const total = stats.known + stats.learning;
    const pct = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
    return [
      { key: 'known', label: t('stats.known'), count: stats.known, pct: pct(stats.known), color: statusChartColors.known },
      { key: 'learning', label: t('stats.learning'), count: stats.learning, pct: pct(stats.learning), color: statusChartColors['learning-1'] },
    ];
  }, [stats, t]);

  // Donut radius must fit its column: at desktop the distribution card is only
  // ~2/5 of the grid, and the chart's column can be narrower than a fixed 88px
  // radius would need — which clipped the ring. Measure the container and cap
  // the radius to half its width.
  const donutRef = useRef<HTMLDivElement>(null);
  const [donutWidth, setDonutWidth] = useState(0);
  useEffect(() => {
    if (!donutRef.current) return;
    const ro = new ResizeObserver(entries => {
      setDonutWidth(entries[0].contentRect.width);
    });
    ro.observe(donutRef.current);
    return () => ro.disconnect();
  }, []);
  const outerRadius = Math.min(88, Math.max(44, Math.floor(donutWidth / 2) - 8));
  const innerRadius = Math.floor(outerRadius * 0.72);

  // Activity Data (Last 14 days) — zero-activity days stay in the data so the
  // rhythm of the past two weeks stays readable.
  const activityData = useMemo(() => {
    const end = startOfDay(new Date());
    const start = subDays(end, 13);
    return eachDayOfInterval({ start, end }).map(day => ({
      date: format(day, 'MMM d', { locale: dateFnsLocale(i18n.resolvedLanguage) }),
      newWords: stats.byDay.get(day.getTime()) ?? 0,
      isToday: isSameDay(day, end),
    }));
  }, [stats, i18n.resolvedLanguage]);

  const activityTotal = useMemo(
    () => activityData.reduce((sum, d) => sum + d.newWords, 0),
    [activityData],
  );

  // Cumulative Growth Data — the running total for the last 30 days.
  const growthData = useMemo(() => {
    if (stats.total === 0 || !Number.isFinite(stats.earliest)) return [];
    const days = eachDayOfInterval({
      start: new Date(stats.earliest),
      end: startOfDay(new Date()),
    });
    let cumulative = 0;
    return days.map(day => {
      cumulative += stats.byDay.get(day.getTime()) ?? 0;
      return { date: format(day, 'MMM d', { locale: dateFnsLocale(i18n.resolvedLanguage) }), total: cumulative };
    }).slice(-30);
  }, [stats, i18n.resolvedLanguage]);

  // Streak calendar — the last 365 days, padded back to a Monday so each
  // column is a full week. Active days come from the streak history set.
  const heatmapWeeks = useMemo(() => {
    const active = new Set(gamification.streak.history);
    const end = startOfDay(new Date());
    const start = subDays(end, 364);
    const gridStart = subDays(start, (start.getDay() + 6) % 7); // back to Monday
    const weeks: Array<Array<{ date: string; active: boolean; isToday: boolean; inRange: boolean }>> = [];
    let cursor = gridStart;
    while (cursor <= end) {
      const week = [];
      for (let i = 0; i < 7; i++) {
        const ds = format(cursor, 'yyyy-MM-dd');
        week.push({ date: ds, active: active.has(ds), isToday: isSameDay(cursor, end), inRange: cursor >= start });
        cursor = addDays(cursor, 1);
      }
      weeks.push(week);
    }
    return weeks;
  }, [gamification.streak.history]);

  // XP over the last 90 days: daily bars + a cumulative line across the window.
  const xpTimeline = useMemo(() => {
    const dailyXp = new Map<string, number>();
    for (const e of gamification.xp.history) {
      const ds = format(new Date(e.timestamp), 'yyyy-MM-dd');
      dailyXp.set(ds, (dailyXp.get(ds) ?? 0) + e.amount);
    }
    const end = startOfDay(new Date());
    const start = subDays(end, 89);
    let cumulative = 0;
    return eachDayOfInterval({ start, end }).map(day => {
      const daily = dailyXp.get(format(day, 'yyyy-MM-dd')) ?? 0;
      cumulative += daily;
      return {
        date: format(day, 'MMM d', { locale: dateFnsLocale(i18n.resolvedLanguage) }),
        daily,
        cumulative,
        isToday: isSameDay(day, end),
      };
    });
  }, [gamification.xp.history, i18n.resolvedLanguage]);

  const achievementsData = useMemo<AchievementView[]>(() => {
    const appCtx = { vocabulary, texts };
    return ACHIEVEMENTS.map(def => {
      const unlocked = gamification.achievements.unlocked.includes(def.id);
      const rawProgress = 'progress' in def && typeof def.progress === 'function'
        ? def.progress(gamification, appCtx)
        : (unlocked ? 1 : 0);
      return {
        id: def.id,
        nameKey: def.nameKey,
        descriptionKey: def.descriptionKey,
        icon: def.icon,
        category: def.category,
        xpReward: def.xpReward,
        unlocked,
        progress: Math.min(1, Math.max(0, rawProgress)),
      };
    });
  }, [gamification, vocabulary, texts]);

  // KPI cards — restored original informative set: tinted icon chips over
  // real metrics (texts, total words, known, learning).
  const kpis = [
    { label: t('stats.kpiTexts'), value: texts.length, sub: t('stats.kpiTextsSub'), icon: BookOpen, chip: 'bg-primary/10', color: 'text-primary' },
    { label: t('stats.kpiTotalWords'), value: stats.total, sub: t('stats.kpiTotalWordsSub'), icon: Table, chip: 'bg-primary/10', color: 'text-primary' },
    { label: t('stats.kpiKnown'), value: stats.known, sub: t('stats.kpiKnownSub'), icon: CheckCircle2, chip: 'bg-green-500/10', color: 'text-green-500' },
    { label: t('stats.kpiLearning'), value: stats.learning, sub: t('stats.kpiLearningSub'), icon: TrendingUp, chip: 'bg-primary/10', color: 'text-primary' },
  ];

  return (
    <PageLayout>
      <PageHeader
        icon={BarChart3}
        title={t('stats.title')}
        subtitle={t('stats.subtitle')}
        actions={<LanguageFilter value={langFilter} onChange={setLangFilter} languages={languages} />}
      />

      {/* KPI cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
        {kpis.map(k => (
          <Card key={k.label} data-slot="stats-kpi-card" className="min-w-0 border-hairline bg-card">
            <CardContent className="p-4">
              <div className={cn("w-9 h-9 rounded-full flex items-center justify-center", k.chip)}>
                <k.icon className={cn("h-4 w-4", k.color)} aria-hidden="true" />
              </div>
              <div className="mt-3 text-3xl font-semibold tracking-tight-apple">{formatNumber(k.value, i18n.resolvedLanguage)}</div>
              <div className="mt-1 text-sm font-medium">{k.label}</div>
              <p className="mt-0.5 text-xs text-muted-foreground">{k.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Charts — hierarchy: activity, then distribution, then growth.
          Every wrapper is min-w-0 + w-full + overflow-hidden (O11). */}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-5 lg:gap-6">
        {/* Activity over time (explicit 14-day period in the description) */}
        <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-5">
          <CardHeader className="px-6 pt-5">
            <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.recentActivity')}</CardTitle>
            <CardDescription>{t('stats.wordsAdded', { count: activityTotal })}</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 px-6 pb-6">
            <div className="h-56 min-w-0 w-full overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityData} barCategoryGap="25%">
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--muted)', opacity: 0.15 }} />
                  <Bar dataKey="newWords" radius={[4, 4, 0, 0]}>
                    {activityData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={ORANGE} fillOpacity={entry.isToday ? 1 : 0.5} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Vocabulary Distribution */}
        <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-5">
          <CardHeader className="px-6 pt-5">
            <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.distribution')}</CardTitle>
            <CardDescription>{t('stats.byStatus')}</CardDescription>
          </CardHeader>
          <CardContent className="min-w-0 px-6 pb-6">
            <div className="grid min-w-0 grid-cols-1 items-center gap-6 sm:grid-cols-2">
              <div ref={donutRef} className="relative h-56 min-w-0 w-full overflow-hidden">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={distribution}
                      dataKey="count"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={innerRadius}
                      outerRadius={outerRadius}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {distribution.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-semibold tracking-tight-apple">
                    {distribution.reduce((sum, d) => sum + d.count, 0)}
                  </span>
                  <span className="text-xs text-muted-foreground">{t('stats.categorized')}</span>
                </div>
              </div>
              <div className="min-w-0 space-y-3">
                {distribution.map(d => (
                  <div key={d.key} className="flex items-center justify-between gap-3">
                    <span className="flex items-center gap-2 text-sm text-muted-foreground">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: d.color }} />
                      {d.label}
                    </span>
                    <span className="flex items-baseline gap-2">
                      <span className="text-sm font-semibold">{d.count}</span>
                      <span className="text-xs text-muted-foreground">{d.pct}%</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Vocabulary Growth */}
        <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-5">
          <CardHeader className="px-6 pt-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.growth')}</CardTitle>
                <CardDescription>{t('stats.growthSub')}</CardDescription>
              </div>
              <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary-text">
                {t('stats.thisMonth', { count: stats.createdThisMonth })}
              </span>
            </div>
          </CardHeader>
          <CardContent className="min-w-0 px-6 pb-6">
            <div className="h-64 min-w-0 w-full overflow-hidden">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={growthData}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                  <Tooltip content={<ChartTooltip valueLabel={t('stats.totalWordsTooltip')} />} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke={ORANGE}
                    strokeWidth={2}
                    fill={ORANGE}
                    fillOpacity={0.12}
                    name={t('stats.kpiTotalWords')}
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0, fill: ORANGE }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>
      </div>

      {gamification.settings.enabled && (
        <GamificationSection
          gamification={gamification}
          heatmapWeeks={heatmapWeeks}
          xpTimeline={xpTimeline}
          achievements={achievementsData}
        />
      )}
    </PageLayout>
  );
}

type HeatmapDay = { date: string; active: boolean; isToday: boolean; inRange: boolean };

function GamificationSection({
  gamification,
  heatmapWeeks,
  xpTimeline,
  achievements,
}: {
  gamification: GamificationState;
  heatmapWeeks: HeatmapDay[][];
  xpTimeline: Array<{ date: string; daily: number; cumulative: number; isToday: boolean }>;
  achievements: AchievementView[];
}) {
  const { t } = useTranslation();
  const goalLabels: Record<string, string> = {
    review_cards: t('gamification.goals.reviewCards'),
    reading_minutes: t('gamification.goals.readingMinutes'),
    words_learned: t('gamification.goals.wordsLearned'),
    xp_earned: t('gamification.goals.xpEarned'),
  };

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-5 lg:gap-6">
      <StreakHeatmap
        weeks={heatmapWeeks}
        currentStreak={currentStreak(gamification.streak, Date.now(), gamification.settings.streakFreeze)}
        longestStreak={gamification.streak.longest}
      />
      <XpChart data={xpTimeline} />
      <GoalsProgress daily={gamification.goals.daily} weekly={gamification.goals.weekly} goalLabels={goalLabels} />
      <AchievementsGallery achievements={achievements} />
    </div>
  );
}

function StreakHeatmap({ weeks, currentStreak, longestStreak }: {
  weeks: HeatmapDay[][];
  currentStreak: number;
  longestStreak: number;
}) {
  const { t } = useTranslation();
  const dows = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

  return (
    <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-5">
      <CardHeader className="px-6 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.streakCalendar')}</CardTitle>
            <CardDescription>{t('stats.last365Days')}</CardDescription>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <div className="flex items-center gap-1.5" aria-label={`${t('stats.currentStreak')}: ${currentStreak}`}>
              <Flame className="h-4 w-4 text-[var(--status-1-line)]" />
              <span className="font-mono font-bold tabular-nums">{currentStreak}</span>
              <span className="text-muted-foreground">{t('stats.currentStreak')}</span>
            </div>
            <div className="flex items-center gap-1.5" aria-label={`${t('stats.longestStreak')}: ${longestStreak}`}>
              <Trophy className="h-4 w-4 text-amber-500" />
              <span className="font-mono font-bold tabular-nums">{longestStreak}</span>
              <span className="text-muted-foreground">{t('stats.longestStreak')}</span>
            </div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="min-w-0 px-6 pb-6">
        <div className="flex max-w-full min-w-0 gap-2 overflow-x-auto pb-2">
          <div className="flex shrink-0 flex-col gap-1 pt-0">
            {dows.map((d, i) => (
              <span key={d} className="flex h-4 items-center font-mono text-[9px] uppercase text-muted-foreground">
                {i % 2 === 0 ? t(`common.dow.${d}`) : ''}
              </span>
            ))}
          </div>
          <div className="flex gap-1">
            {weeks.map((week, wi) => (
              <div key={wi} className="flex flex-col gap-1">
                {week.map(day => (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.active ? t('stats.active') : t('stats.noActivity')}`}
                    className={cn(
                      'h-4 w-4 rounded-[3px] transition-colors',
                      !day.inRange && 'opacity-0',
                      day.inRange && (day.active ? 'bg-[var(--status-1-line)]' : 'bg-muted'),
                      day.isToday && 'ring-2 ring-primary',
                    )}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-4 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-[3px] bg-muted" />
            <span>{t('stats.noActivity')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-[3px] bg-[var(--status-1-line)]" />
            <span>{t('stats.active')}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="h-3 w-3 rounded-[3px] bg-muted ring-2 ring-primary" />
            <span>{t('stats.today')}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function XpChart({ data }: { data: Array<{ date: string; daily: number; cumulative: number; isToday: boolean }> }) {
  const { t } = useTranslation();
  return (
    <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-3">
      <CardHeader className="px-6 pt-5">
        <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.xpOverTime')}</CardTitle>
        <CardDescription>{t('stats.last90Days')}</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0 px-6 pb-6">
        <div className="h-64 min-w-0 w-full overflow-hidden" role="img" aria-label={`${t('stats.cumulativeXp')}: ${data[data.length - 1]?.cumulative ?? 0}`}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data}>
              <defs>
                <linearGradient id="xpFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={ORANGE} stopOpacity={0.25} />
                  <stop offset="100%" stopColor={ORANGE} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} minTickGap={48} />
              <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} width={32} />
              <Tooltip content={<ChartTooltip valueLabel="XP" />} cursor={{ fill: 'var(--muted)', opacity: 0.15 }} />
              <Area
                type="monotone"
                dataKey="cumulative"
                stroke={ORANGE}
                strokeWidth={2}
                fill="url(#xpFill)"
                name={t('stats.cumulativeXp')}
                dot={false}
                activeDot={{ r: 4, strokeWidth: 0, fill: ORANGE }}
              />
              <Bar dataKey="daily" radius={[3, 3, 0, 0]} name={t('stats.dailyXp')} barSize={8}>
                {data.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={ORANGE} fillOpacity={entry.isToday ? 1 : 0.45} />
                ))}
              </Bar>
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

function GoalRing({ goal, label, period, labels }: {
  goal: DailyGoal | WeeklyGoal;
  label: string;
  period: 'daily' | 'weekly';
  labels: Record<string, string>;
}) {
  const { t } = useTranslation();
  const pct = goal.target > 0 ? Math.min(1, goal.current / goal.target) : 0;
  const isComplete = goal.completed || pct >= 1;
  return (
    <Card className={cn('min-w-0 border-hairline bg-card', isComplete && 'ring-1 ring-green-500/30')}>
      <CardContent className="flex items-center gap-4 p-5">
        <div className="relative size-16 shrink-0">
          <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden="true">
            <circle cx="50" cy="50" r="42" className="text-muted" strokeWidth="10" stroke="currentColor" fill="none" />
            <circle
              cx="50" cy="50" r="42"
              className={cn('transition-all duration-500', isComplete ? 'text-green-500' : 'text-primary')}
              strokeWidth="10" strokeDasharray={`${pct * 263.9} 263.9`} strokeLinecap="round" stroke="currentColor" fill="none"
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center font-mono text-sm font-bold tabular-nums">
            {Math.round(pct * 100)}%
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-primary" />
            <p className="font-medium text-sm">{label}</p>
            {isComplete && <CheckCircle2 className="h-4 w-4 text-green-500" />}
          </div>
          <p className="mt-1 font-mono text-sm tabular-nums">{goal.current} / {goal.target} {labels[goal.type] ?? goal.type}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {period === 'daily' ? t('stats.resetsAtMidnight') : t('stats.resetsOnMonday')}
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function GoalsProgress({ daily, weekly, goalLabels }: {
  daily: DailyGoal;
  weekly: WeeklyGoal;
  goalLabels: Record<string, string>;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-4 lg:col-span-2">
      <GoalRing goal={daily} label={t('stats.dailyGoal')} period="daily" labels={goalLabels} />
      <GoalRing goal={weekly} label={t('stats.weeklyGoal')} period="weekly" labels={goalLabels} />
    </div>
  );
}

function AchievementsGallery({ achievements }: {
  achievements: AchievementView[];
}) {
  const { t } = useTranslation();
  const [collapsed, setCollapsed] = useState(true);
  const categories = ['streak', 'words', 'review', 'level', 'special'];
  const unlockedCount = achievements.filter(a => a.unlocked).length;

  return (
    <Card className="min-w-0 overflow-hidden border-hairline bg-card lg:col-span-5">
      <CardHeader className="px-6 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-xl font-semibold tracking-tight-apple">{t('stats.achievements')}</CardTitle>
            <CardDescription>{t('stats.achievementsDesc')}</CardDescription>
          </div>
          <div className="flex items-center gap-1">
            <span className="flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary-text">
              <Zap className="h-3.5 w-3.5" />
              {unlockedCount} / {achievements.length}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              aria-expanded={!collapsed}
              aria-label={t('stats.achievements')}
              onClick={() => setCollapsed(c => !c)}
            >
              <ChevronDown className={cn('h-4 w-4 transition-transform', !collapsed && 'rotate-180')} />
            </Button>
          </div>
        </div>
      </CardHeader>
      {!collapsed && (
      <CardContent className="min-w-0 px-6 pb-6">
        <div className="space-y-6">
        {categories.map(cat => {
          const items = achievements.filter(a => a.category === cat);
          if (items.length === 0) return null;
          return (
            <div key={cat} className="space-y-3">
              <h4 className="font-mono text-xs uppercase tracking-[0.15em] text-muted-foreground">
                {t(`gamification.categories.${cat}`)}
              </h4>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {items.map(ach => {
                  const Icon = ACHIEVEMENT_ICONS[ach.icon] ?? Sparkles;
                  return (
                    <div
                      key={ach.id}
                      className={cn(
                        'relative rounded-xl border p-4 transition-all',
                        ach.unlocked ? 'border-primary/20 bg-primary/5' : 'border-hairline bg-muted/30 opacity-70',
                      )}
                    >
                      <span className="absolute right-2 top-2">
                        {ach.unlocked
                          ? <CheckCircle2 className="h-5 w-5 text-green-500" />
                          : <Lock className="h-5 w-5 text-muted-foreground" />}
                      </span>
                      <div className="flex items-start gap-3">
                        <span className={cn(
                          'flex size-10 shrink-0 items-center justify-center rounded-xl',
                          ach.unlocked ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground',
                        )}>
                          <Icon className="h-5 w-5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{t(ach.nameKey)}</p>
                          <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{t(ach.descriptionKey)}</p>
                          {!ach.unlocked && ach.progress > 0 && (
                            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
                              <div className="h-full bg-primary transition-all duration-500" style={{ width: `${Math.round(ach.progress * 100)}%` }} />
                            </div>
                          )}
                          {ach.unlocked && ach.xpReward && (
                            <p className="mt-2 font-mono text-xs text-primary-text">+{ach.xpReward} XP</p>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        </div>
      </CardContent>
      )}
    </Card>
  );
}

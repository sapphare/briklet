import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
} from 'recharts';
import { 
  BookOpen, 
  Table, 
  CheckCircle2, 
  TrendingUp, 
  BarChart3,
  Globe,
} from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { format, startOfDay, eachDayOfInterval, subDays, isSameDay, startOfMonth } from 'date-fns';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';
import { statusChartColors } from '../lib/status';
import { safeLanguageFilter } from '../lib/preferences';
import { cn } from '../lib/utils';
import type { LanguageConfig } from '../types';
import MetricSparkline from '../components/MetricSparkline';

// Briklet orange — the dominant chart color (no more generic blue).
const ORANGE = '#E36F1C';

// Shared understated tooltip: muted date/status label + bold orange value.
interface ChartTooltipProps {
  active?: boolean;
  payload?: Array<{ value?: number | string; name?: string | number }>;
  label?: string | number;
  valueLabel?: string;
}

function ChartTooltip({ active, payload, label, valueLabel = 'words' }: ChartTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-hairline bg-popover px-3 py-2 text-xs shadow-md">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-semibold text-primary">{payload[0].value} {valueLabel}</div>
    </div>
  );
}

/**
 * Honest 14-day comparison for a metric card. Returns null when neither period
 * has any recorded activity, so no invented percentage is ever shown.
 */
function periodDelta(current: number, previous: number): { text: string; good: boolean } | null {
  if (current === 0 && previous === 0) return null;
  if (previous === 0) return { text: 'new', good: true };
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { text: '0%', good: true };
  return { text: `${pct > 0 ? '+' : '\u2212'}${Math.abs(pct)}%`, good: pct > 0 };
}

/** Honest placeholder for a chart with no recorded history — never demo data. */
function EmptyChart({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-56 items-center justify-center rounded-lg border border-dashed border-hairline bg-muted/20 px-6 text-center text-sm leading-relaxed text-muted-foreground">
      {children}
    </div>
  );
}

/**
 * The language scope selector. PageHeader renders desktop-only (the mobile top
 * bar carries the page name), so the same control is mounted twice: inside the
 * desktop header actions and in a phone-only row below it.
 */
function LanguageFilter({ value, onChange, languages }: {
  value: string;
  onChange: (value: string) => void;
  languages: LanguageConfig[];
}) {
  return (
    <Select value={value} onValueChange={(val) => onChange(val ?? 'all')}>
      <SelectTrigger className="w-full md:min-w-[180px]">
        <Globe className="h-4 w-4" />
        <SelectValue placeholder="All Languages" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All Languages</SelectItem>
        {languages.map(l => (
          <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export default function StatsView() {
  const { vocabulary, texts, languages, preferences, updatePreferences } = useApp();
  // Every number on the page describes this selection — "All Languages" by
  // default. Persisted per screen, so Stats keeps its own language filter.
  const langFilter = safeLanguageFilter(preferences.statsLanguage, languages);
  const setLangFilter = (value: string) => updatePreferences({ statsLanguage: value });

  const vocabList = useMemo(() => {
    const all = Object.values(vocabulary);
    return langFilter === 'all' ? all : all.filter(v => v.language === langFilter);
  }, [vocabulary, langFilter]);

  // The Texts KPI follows the same language scope as every other number here.
  const scopedTexts = useMemo(
    () => (langFilter === 'all' ? texts : texts.filter(t => t.language === langFilter)),
    [texts, langFilter],
  );

  // ONE pass over the in-scope vocabulary supplies the KPIs, the status tallies
  // and the per-day buckets every chart reads. (Each chart used to walk the
  // whole list once per day, i.e. O(days × words) work on every render.)
  const stats = useMemo(() => {
    const byDay = new Map<number, number>();
    const monthStart = startOfMonth(new Date()).getTime();
    let known = 0;
    let learning = 0;
    let createdThisMonth = 0;
    let earliest = Infinity;
    for (const v of vocabList) {
      const created = new Date(v.createdAt);
      const day = startOfDay(created).getTime();
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
      if (day < earliest) earliest = day;
      if (v.status === 'known') known++;
      else if (v.status.startsWith('learning')) learning++;
      // 'new' and 'ignore' are not categories, so they stay out of the tallies.
      if (created.getTime() >= monthStart) createdThisMonth++;
    }
    return { byDay, known, learning, createdThisMonth, earliest, total: vocabList.length };
  }, [vocabList]);

  // A fixed 14-day window powers the metric-card trends; the activity chart
  // below has its own selectable range.
  const trendDays = 14;
  const trendWindow = useMemo(() => {
    const end = startOfDay(new Date());
    const start = subDays(end, trendDays - 1);
    return { end, start, days: eachDayOfInterval({ start, end }) };
  }, []);

  const textByDay = useMemo(() => {
    const byDay = new Map<number, number>();
    for (const text of scopedTexts) {
      const day = startOfDay(new Date(text.createdAt)).getTime();
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
    return byDay;
  }, [scopedTexts]);

  const wordSpark = useMemo(
    () => trendWindow.days.map(day => stats.byDay.get(day.getTime()) ?? 0),
    [stats, trendWindow],
  );
  const textSpark = useMemo(
    () => trendWindow.days.map(day => textByDay.get(day.getTime()) ?? 0),
    [textByDay, trendWindow],
  );
  // The pill compares the metric's TOTAL today with its total when the window
  // began, not activity inside the window — a cumulative total can only grow,
  // so a red “activity down” percentage can never be misread as words vanishing.
  const wordBaseline = useMemo(
    () => vocabList.filter(v => startOfDay(new Date(v.createdAt)).getTime() < trendWindow.start.getTime()).length,
    [vocabList, trendWindow],
  );
  const textBaseline = useMemo(
    () => scopedTexts.filter(t => startOfDay(new Date(t.createdAt)).getTime() < trendWindow.start.getTime()).length,
    [scopedTexts, trendWindow],
  );
  const wordDelta = periodDelta(stats.total, wordBaseline);
  const textDelta = periodDelta(scopedTexts.length, textBaseline);

  // Vocabulary Distribution — learning-status categories only. 'new' words are
  // the not-yet-seen default state (not a category), so like ignored words they
  // stay out of the distribution until they get a real learning status.
  // Percentages are of the CATEGORIZED total so the ring stays full.
  const distribution = useMemo(() => {
    const total = stats.known + stats.learning;
    const pct = (n: number) => (total === 0 ? 0 : Math.round((n / total) * 100));
    return [
      { key: 'known', label: 'Known', count: stats.known, pct: pct(stats.known), color: statusChartColors.known },
      { key: 'learning', label: 'Learning', count: stats.learning, pct: pct(stats.learning), color: statusChartColors['learning-1'] },
    ];
  }, [stats]);
  const categorizedTotal = stats.known + stats.learning;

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

  // Activity — zero-activity days stay in the data so the rhythm of the range
  // stays readable. The range switcher only changes what is drawn, never the
  // underlying history.
  const [activityRange, setActivityRange] = useState<7 | 14 | 30>(14);
  const activityData = useMemo(() => {
    const end = startOfDay(new Date());
    const start = subDays(end, activityRange - 1);
    return eachDayOfInterval({ start, end }).map(day => ({
      date: format(day, 'MMM d'),
      newWords: stats.byDay.get(day.getTime()) ?? 0,
      isToday: isSameDay(day, end),
    }));
  }, [stats, activityRange]);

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
      return { date: format(day, 'MMM d'), total: cumulative };
    }).slice(-30);
  }, [stats]);

  const knownShare = stats.total === 0 ? 0 : Math.round((stats.known / stats.total) * 100);
  const learningShare = stats.total === 0 ? 0 : Math.round((stats.learning / stats.total) * 100);
  const kpis: Array<{
    label: string;
    value: number;
    sub: string;
    icon: typeof BookOpen;
    color: string;
    spark?: number[];
    delta?: { text: string; good: boolean } | null;
    deltaLabel?: string;
    meter?: { pct: number; className: string };
  }> = [
    {
      label: 'Texts', value: scopedTexts.length, sub: 'Reading materials in scope', icon: BookOpen,
      color: 'text-primary', spark: textSpark, delta: textDelta,
      deltaLabel: 'versus 14 days ago',
    },
    {
      label: 'Total Words', value: stats.total, sub: 'Unique words annotated', icon: Table,
      color: 'text-primary', spark: wordSpark, delta: wordDelta,
      deltaLabel: 'versus 14 days ago',
    },
    {
      label: 'Known', value: stats.known, sub: `${knownShare}% of annotated words`, icon: CheckCircle2,
      color: 'text-green-500', meter: { pct: knownShare, className: 'bg-green-500' },
    },
    {
      label: 'Learning', value: stats.learning, sub: `${learningShare}% of annotated words`, icon: TrendingUp,
      color: 'text-primary', meter: { pct: learningShare, className: 'bg-primary' },
    },
  ];

  return (
    <PageLayout>
      <PageHeader
        icon={BarChart3}
        title="Statistics"
        subtitle="Understand your vocabulary and learning progress."
        actions={<LanguageFilter value={langFilter} onChange={setLangFilter} languages={languages} />}
      />

      {/* Phones get the selector in its own row. */}
      <div className="md:hidden">
        <LanguageFilter value={langFilter} onChange={setLangFilter} languages={languages} />
      </div>

      {/* KPI cards — adapted from ObsidianUI's analytics metric cards, using
          Briklet's own card, type and color tokens. Sparklines appear only for
          metrics with real timestamped history; the two status cards use a
          current-share meter because status changes are not historized. */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {kpis.map(k => (
          <Card key={k.label} className="border-hairline bg-card">
            <CardContent className="flex h-full flex-col p-4">
              <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <k.icon className={cn("h-3.5 w-3.5 shrink-0", k.color)} aria-hidden="true" />
                <span className="truncate">{k.label}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-3xl font-semibold tabular-nums tracking-tight-apple">
                  {k.value.toLocaleString('en-US')}
                </span>
                {k.delta && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums",
                      k.delta.good
                        ? "bg-green-500/10 text-green-700 dark:text-green-400"
                        : "bg-destructive/10 text-destructive",
                    )}
                    title={k.deltaLabel}
                    aria-label={`${k.delta.text} ${k.deltaLabel}`}
                  >
                    {k.delta.text}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{k.sub}</p>
              <div className="mt-auto pt-3">
                {k.spark && k.spark.some(value => value > 0) ? (
                  <MetricSparkline data={k.spark} />
                ) : k.meter ? (
                  <div className="flex h-8 items-center" aria-hidden="true">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className={cn("h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none", k.meter.className)}
                        style={{ width: `${k.meter.pct}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex h-8 items-center" aria-hidden="true">
                    <div className="h-px w-full bg-border" />
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4 lg:gap-6">
        {/* Vocabulary Distribution */}
        <Card className="lg:col-span-2 border-hairline bg-card">
          <CardHeader className="px-6 pt-5">
            <CardTitle className="text-xl font-semibold tracking-tight-apple">Vocabulary Distribution</CardTitle>
            <CardDescription>By learning status</CardDescription>
          </CardHeader>
          <CardContent className="px-6 pb-6">
            {categorizedTotal === 0 ? (
              <EmptyChart>
                No words categorized yet. Mark a word Known or Learning to see the distribution.
              </EmptyChart>
            ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-center">
              <div ref={donutRef} className="relative h-56">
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
                      isAnimationActive={false}
                    >
                      {distribution.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip valueLabel="words" />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-semibold tracking-tight-apple">
                    {distribution.reduce((sum, d) => sum + d.count, 0)}
                  </span>
                  <span className="text-xs text-muted-foreground">Categorized</span>
                </div>
              </div>
              <div className="space-y-3">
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
            )}
          </CardContent>
        </Card>

        {/* Recent Activity */}
        <Card className="lg:col-span-3 border-hairline bg-card">
          <CardHeader className="px-6 pt-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="text-xl font-semibold tracking-tight-apple">Recent Activity</CardTitle>
                <CardDescription>
                  {activityTotal} {activityTotal === 1 ? 'word' : 'words'} added · last {activityRange} days
                </CardDescription>
              </div>
              <div
                role="group"
                aria-label="Activity range"
                className="flex rounded-full border border-hairline bg-muted/40 p-0.5"
              >
                {([7, 14, 30] as const).map(days => (
                  <button
                    key={days}
                    type="button"
                    aria-pressed={activityRange === days}
                    onClick={() => setActivityRange(days)}
                    className={cn(
                      "min-h-9 rounded-full px-2.5 text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                      activityRange === days
                        ? "bg-card text-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {days}d
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="px-6 pb-6">
            {activityTotal === 0 ? (
              <EmptyChart>No words added in the last {activityRange} days.</EmptyChart>
            ) : (
            <div
              className="h-56"
              role="img"
              aria-label={`Words added per day over the last ${activityRange} days. Total ${activityTotal} ${
                activityTotal === 1 ? 'word' : 'words'
              }; busiest day ${Math.max(...activityData.map(d => d.newWords))}.`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={activityData} barCategoryGap="25%" accessibilityLayer>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} minTickGap={20} tickMargin={8} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                  <Tooltip content={<ChartTooltip valueLabel="words" />} cursor={{ fill: 'var(--muted)', opacity: 0.15 }} />
                  <Bar dataKey="newWords" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {activityData.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={ORANGE} fillOpacity={entry.isToday ? 1 : 0.5} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>

        {/* Vocabulary Growth */}
        <Card className="lg:col-span-5 border-hairline bg-card">
          <CardHeader className="px-6 pt-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="text-xl font-semibold tracking-tight-apple">Vocabulary Growth</CardTitle>
                <CardDescription>Cumulative unique words over time</CardDescription>
              </div>
              {stats.createdThisMonth > 0 && (
                <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
                  +{stats.createdThisMonth} this month
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="px-6 pb-6">
            {growthData.length === 0 ? (
              <EmptyChart>
                Vocabulary growth appears after your first annotation.
              </EmptyChart>
            ) : (
            <div
              className="h-64"
              role="img"
              aria-label={`Cumulative unique words over the last ${growthData.length} days, ending at ${growthData[growthData.length - 1].total}.`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={growthData} accessibilityLayer>
                  <defs>
                    <linearGradient id="growthFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={ORANGE} stopOpacity={0.25} />
                      <stop offset="100%" stopColor={ORANGE} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="date" stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={12} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
                  <Tooltip content={<ChartTooltip valueLabel="total words" />} />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke={ORANGE}
                    strokeWidth={2}
                    fill="url(#growthFill)"
                    name="Total Words"
                    dot={false}
                    activeDot={{ r: 4, strokeWidth: 0, fill: ORANGE }}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>
      </div>
    </PageLayout>
  );
}

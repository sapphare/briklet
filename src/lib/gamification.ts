import type {
  GamificationState,
  StreakData,
  XpData,
  XpEvent,
  DailyGoal,
  WeeklyGoal,
  StreakAction,
  WordAnnotation,
  TextContent,
} from '../types';

/**
 * The slice of app state the achievement checks are allowed to read. Keeping
 * it narrow (instead of the whole AppState) means callers can pass a
 * not-yet-committed vocabulary map (e.g. the state right after adding a word)
 * without faking the rest of AppState.
 */
export interface GamificationAppContext {
  vocabulary: Record<string, WordAnnotation>;
  texts: TextContent[];
}

export const STREAK_ACTIONS: StreakAction[] = [
  'review_session',
  'review_card',
  'reading',
  'annotate',
  'add_word',
];

export const GOAL_TYPES: DailyGoal['type'][] = [
  'review_cards',
  'reading_minutes',
  'words_learned',
  'xp_earned',
];

/** Streak lengths that deserve a celebratory toast (see notification diff). */
const STREAK_MILESTONES = [3, 7, 14, 30, 60, 100, 365];

export const ACHIEVEMENTS = [
  {
    id: 'first_word',
    nameKey: 'gamification.achievements.firstWord.name',
    descriptionKey: 'gamification.achievements.firstWord.desc',
    icon: 'Sparkles',
    category: 'words' as const,
    check: (_g: GamificationState, app: GamificationAppContext) => Object.keys(app.vocabulary).length >= 1,
    xpReward: 50,
  },
  {
    id: 'streak_3',
    nameKey: 'gamification.achievements.streak3.name',
    descriptionKey: 'gamification.achievements.streak3.desc',
    icon: 'Flame',
    category: 'streak' as const,
    check: (g: GamificationState) => g.streak.longest >= 3,
    xpReward: 100,
  },
  {
    id: 'streak_7',
    nameKey: 'gamification.achievements.streak7.name',
    descriptionKey: 'gamification.achievements.streak7.desc',
    icon: 'Flame',
    category: 'streak' as const,
    check: (g: GamificationState) => g.streak.longest >= 7,
    xpReward: 250,
  },
  {
    id: 'streak_30',
    nameKey: 'gamification.achievements.streak30.name',
    descriptionKey: 'gamification.achievements.streak30.desc',
    icon: 'Trophy',
    category: 'streak' as const,
    check: (g: GamificationState) => g.streak.longest >= 30,
    xpReward: 1000,
  },
  {
    id: 'words_100',
    nameKey: 'gamification.achievements.words100.name',
    descriptionKey: 'gamification.achievements.words100.desc',
    icon: 'BookOpen',
    category: 'words' as const,
    check: (_g: GamificationState, app: GamificationAppContext) => Object.keys(app.vocabulary).length >= 100,
    progress: (_g: GamificationState, app: GamificationAppContext) => Math.min(1, Object.keys(app.vocabulary).length / 100),
    xpReward: 200,
  },
  {
    id: 'words_1000',
    nameKey: 'gamification.achievements.words1000.name',
    descriptionKey: 'gamification.achievements.words1000.desc',
    icon: 'Library',
    category: 'words' as const,
    check: (_g: GamificationState, app: GamificationAppContext) => Object.keys(app.vocabulary).length >= 1000,
    progress: (_g: GamificationState, app: GamificationAppContext) => Math.min(1, Object.keys(app.vocabulary).length / 1000),
    xpReward: 1000,
  },
  {
    id: 'review_100',
    nameKey: 'gamification.achievements.review100.name',
    descriptionKey: 'gamification.achievements.review100.desc',
    icon: 'Brain',
    category: 'review' as const,
    check: (g: GamificationState) => g.xp.history.filter(e => e.source === 'review').length >= 100,
    progress: (g: GamificationState) => Math.min(1, g.xp.history.filter(e => e.source === 'review').length / 100),
    xpReward: 300,
  },
  {
    id: 'level_10',
    nameKey: 'gamification.achievements.level10.name',
    descriptionKey: 'gamification.achievements.level10.desc',
    icon: 'Star',
    category: 'level' as const,
    check: (g: GamificationState) => g.xp.level >= 10,
    xpReward: 500,
  },
] as const;

export type AchievementDef = typeof ACHIEVEMENTS[number];

export const getLocalDateString = (date = new Date()): string => {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

export const getWeekStart = (date = new Date()): string => {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  return getLocalDateString(d);
};

/**
 * Level from lifetime XP. This is the exact inverse of `getLevelThresholds`:
 * the largest N with 50·N·(N−1) ≤ totalXp, so level 2 starts at exactly 100 XP
 * and `currentLevelXp` can never go negative. (The documented
 * `floor(sqrt(xp/50))+1` shortcut disagreed with the thresholds between 50 and
 * 99 XP.)
 */
export const calculateLevel = (totalXp: number): number => {
  if (totalXp <= 0) return 1;
  return Math.floor((1 + Math.sqrt(1 + 0.08 * totalXp)) / 2 + 1e-9);
};

export const getLevelThresholds = (level: number): { current: number; next: number } => {
  const current = 50 * level * (level - 1);
  const next = 50 * (level + 1) * level;
  return { current, next };
};

export const createDefaultGamification = (): GamificationState => ({
  streak: {
    current: 0,
    longest: 0,
    lastActiveDate: '',
    history: [],
    freezeAvailable: false,
  },
  xp: {
    total: 0,
    level: 1,
    currentLevelXp: 0,
    nextLevelXp: 100,
    history: [],
  },
  achievements: {
    unlocked: [],
    progress: {},
  },
  goals: {
    daily: {
      type: 'review_cards',
      target: 20,
      current: 0,
      date: '',
      completed: false,
    },
    weekly: {
      type: 'review_cards',
      target: 100,
      current: 0,
      weekStart: '',
      completed: false,
    },
  },
  settings: {
    enabled: true,
    streakActions: ['review_session', 'review_card', 'reading', 'annotate'],
    streakFreeze: false,
    dailyGoal: { type: 'review_cards', target: 20 },
    weeklyGoal: { type: 'review_cards', target: 100 },
    notifications: true,
  },
});

const dayOrdinal = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000;
};

/** Display an expired streak as zero without fabricating an activity or spending a freeze. */
export const currentStreak = (streak: StreakData, now = Date.now(), streakFreeze = false): number => {
  if (!streak.lastActiveDate) return 0;
  const gap = dayOrdinal(getLocalDateString(new Date(now))) - dayOrdinal(streak.lastActiveDate);
  return gap <= 1 || (gap === 2 && streakFreeze && streak.freezeAvailable) ? streak.current : 0;
};

export const updateStreak = (streak: StreakData, now = Date.now(), streakFreeze = false): StreakData => {
  const date = new Date(now);
  const today = getLocalDateString(date);
  if (streak.lastActiveDate >= today) return streak;

  // Compare calendar dates as UTC day ordinals, not elapsed local milliseconds.
  // The latter changes across DST, while these date parts do not.
  const gap = streak.lastActiveDate ? dayOrdinal(today) - dayOrdinal(streak.lastActiveDate) : 0;

  if (gap === 1) {
    const newCurrent = streak.current + 1;
    return {
      ...streak,
      current: newCurrent,
      longest: Math.max(streak.longest, newCurrent),
      freezeAvailable: streakFreeze,
      lastActiveDate: today,
      history: [...streak.history, today].slice(-365),
    };
  }

  if (gap === 2 && streakFreeze && streak.freezeAvailable && streak.current > 0) {
    return {
      ...streak,
      current: streak.current + 1,
      longest: Math.max(streak.longest, streak.current + 1),
      freezeAvailable: false,
      lastActiveDate: today,
      history: [...streak.history, today].slice(-365),
    };
  }

  return {
    ...streak,
    current: 1,
    longest: Math.max(streak.longest, 1),
    freezeAvailable: gap === 0 && streak.freezeAvailable,
    lastActiveDate: today,
    history: [...streak.history, today].slice(-365),
  };
};

export const awardXp = (xp: XpData, amount: number, source: XpEvent['source'], description: string, now = Date.now()): XpData => {
  const newTotal = xp.total + amount;
  const newLevel = calculateLevel(newTotal);
  const { current, next } = getLevelThresholds(newLevel);

  const event: XpEvent = {
    timestamp: now,
    amount,
    source,
    description,
  };

  return {
    ...xp,
    total: newTotal,
    level: newLevel,
    currentLevelXp: newTotal - current,
    nextLevelXp: next - current,
    history: [event, ...xp.history].slice(0, 100),
  };
};

export const checkAchievements = (g: GamificationState, app: GamificationAppContext): string[] => {
  const newlyUnlocked: string[] = [];

  for (const ach of ACHIEVEMENTS) {
    if (g.achievements.unlocked.includes(ach.id)) continue;
    if (ach.check(g, app)) {
      newlyUnlocked.push(ach.id);
    }
  }

  return newlyUnlocked;
};

/**
 * Unlock any newly-satisfied achievements and grant their XP rewards. Loops
 * until stable because an achievement's XP can itself level the player up,
 * which may satisfy a level-gated achievement in the same burst.
 */
export const grantAchievements = (g: GamificationState, app: GamificationAppContext, now = Date.now()): GamificationState => {
  let next = g;

  for (let guard = 0; guard < 8; guard++) {
    const unlocked = checkAchievements(next, app);
    if (unlocked.length === 0) break;

    for (const id of unlocked) {
      const ach = ACHIEVEMENTS.find(a => a.id === id);
      if (ach?.xpReward) {
        next = { ...next, xp: awardXp(next.xp, ach.xpReward, 'achievement', ach.nameKey, now) };
      }
    }

    next = {
      ...next,
      achievements: {
        ...next.achievements,
        unlocked: [...next.achievements.unlocked, ...unlocked],
      },
    };
  }

  return next;
};

export const updateDailyGoal = (goal: DailyGoal, type: DailyGoal['type'], target: number, increment: number, now = Date.now()): DailyGoal => {
  const today = getLocalDateString(new Date(now));

  if (goal.date > today) return goal;
  if (goal.date !== today || goal.type !== type || goal.target !== target) {
    return {
      type,
      target,
      current: increment,
      date: today,
      completed: increment >= target,
    };
  }

  const newCurrent = goal.current + increment;
  return {
    ...goal,
    current: newCurrent,
    completed: newCurrent >= target,
  };
};

export const updateWeeklyGoal = (goal: WeeklyGoal, type: WeeklyGoal['type'], target: number, increment: number, now = Date.now()): WeeklyGoal => {
  const weekStart = getWeekStart(new Date(now));

  if (goal.weekStart > weekStart) return goal;
  if (goal.weekStart !== weekStart || goal.type !== type || goal.target !== target) {
    return {
      type,
      target,
      current: increment,
      weekStart,
      completed: increment >= target,
    };
  }

  const newCurrent = goal.current + increment;
  return {
    ...goal,
    current: newCurrent,
    completed: newCurrent >= target,
  };
};

export const resetDailyGoalIfNeeded = (goal: DailyGoal, now = Date.now()): DailyGoal => {
  const today = getLocalDateString(new Date(now));
  if (goal.date >= today) return goal;

  return {
    ...goal,
    current: 0,
    date: today,
    completed: false,
  };
};

export const resetWeeklyGoalIfNeeded = (goal: WeeklyGoal, now = Date.now()): WeeklyGoal => {
  const weekStart = getWeekStart(new Date(now));
  if (goal.weekStart >= weekStart) return goal;

  return {
    ...goal,
    current: 0,
    weekStart,
    completed: false,
  };
};

/**
 * Bump whichever of the daily/weekly goals is configured for `type`. Only the
 * goals whose configured type matches are touched — a review does nothing to a
 * "reading minutes" goal.
 */
export const recordGoalProgress = (g: GamificationState, type: DailyGoal['type'], increment: number, now = Date.now()): GamificationState => {
  let next = g;

  if (type === g.settings.dailyGoal.type) {
    next = {
      ...next,
      goals: {
        ...next.goals,
        daily: updateDailyGoal(next.goals.daily, type, g.settings.dailyGoal.target, increment, now),
      },
    };
  }

  if (type === g.settings.weeklyGoal.type) {
    next = {
      ...next,
      goals: {
        ...next.goals,
        weekly: updateWeeklyGoal(next.goals.weekly, type, g.settings.weeklyGoal.target, increment, now),
      },
    };
  }

  return next;
};

export const resetGoalsIfNeeded = (g: GamificationState, now = Date.now()): GamificationState => ({
  ...g,
  goals: {
    daily: resetDailyGoalIfNeeded(g.goals.daily, now),
    weekly: resetWeeklyGoalIfNeeded(g.goals.weekly, now),
  },
});

/** One user action's worth of gamification progress. */
export interface ActivityInput {
  /** XP to award; omit for streak/goal-only activities (e.g. finishing a session). */
  xp?: { amount: number; source: XpEvent['source']; description: string };
  /** Which daily/weekly goal to advance, and by how much. */
  goal?: { type: DailyGoal['type']; increment: number };
  /** Streak trigger — only counts if the action is enabled in settings. */
  streak?: StreakAction;
  now?: number;
}

/**
 * The single funnel for every gamified action: award XP, advance goals,
 * register the streak, then unlock any achievements (including toasts-worthy
 * state changes). No-op when gamification is disabled.
 */
export const applyActivity = (
  g: GamificationState,
  app: GamificationAppContext,
  input: ActivityInput,
): GamificationState => {
  if (!g.settings.enabled) return g;

  const now = input.now ?? Date.now();
  // A clock rollback must not replay progress into a day before the last
  // recorded one. Same-day actions still earn their own XP and goal credit.
  if ([g.streak.lastActiveDate, g.goals.daily.date, g.goals.weekly.weekStart].some(date => date > getLocalDateString(new Date(now)))) return g;
  let next = g;

  if (input.xp) {
    next = { ...next, xp: awardXp(next.xp, input.xp.amount, input.xp.source, input.xp.description, now) };
    // An "earn XP" goal counts every XP award automatically.
    next = recordGoalProgress(next, 'xp_earned', input.xp.amount, now);
  }

  if (input.goal) {
    next = recordGoalProgress(next, input.goal.type, input.goal.increment, now);
  }

  if (input.streak && next.settings.streakActions.includes(input.streak)) {
    next = { ...next, streak: updateStreak(next.streak, now, next.settings.streakFreeze) };
  }

  return grantAchievements(next, app, now);
};

// ---------------------------------------------------------------------------
// Milestone notifications
//
// AppContext lives ABOVE ToastProvider (it cannot call useToast), so instead of
// importing the toast layer it emits plain descriptors here and a small
// component mounted inside ToastProvider renders them (see App.tsx).
// ---------------------------------------------------------------------------

export interface GamificationNotification {
  /** i18n key under `toasts.*`. */
  key: string;
  params?: Record<string, unknown>;
  type: 'success' | 'info';
}

type GamificationListener = (notification: GamificationNotification) => void;

const gamificationListeners = new Set<GamificationListener>();

export const subscribeGamificationNotifications = (listener: GamificationListener): (() => void) => {
  gamificationListeners.add(listener);
  return () => { gamificationListeners.delete(listener); };
};

export const emitGamificationNotifications = (notifications: GamificationNotification[]): void => {
  for (const notification of notifications) {
    for (const listener of gamificationListeners) listener(notification);
  }
};

/** Compare two gamification snapshots and describe the milestones crossed. */
export const diffGamificationNotifications = (
  prev: GamificationState,
  next: GamificationState,
): GamificationNotification[] => {
  if (!next.settings.notifications || prev === next) return [];

  const notifications: GamificationNotification[] = [];

  // Streak changes
  if (next.streak.current > prev.streak.current) {
    const day = next.streak.current;
    if (STREAK_MILESTONES.includes(day)) {
      notifications.push({ key: 'toasts.streakMilestone', params: { day }, type: 'success' });
    } else if (day > 1) {
      notifications.push({ key: 'toasts.streakContinued', params: { day }, type: 'info' });
    }
  } else if (
    prev.streak.current >= 7 &&
    next.streak.current === 1 &&
    prev.streak.lastActiveDate !== next.streak.lastActiveDate
  ) {
    notifications.push({ key: 'toasts.streakBroken', type: 'info' });
  }

  // Level up
  if (next.xp.level > prev.xp.level) {
    notifications.push({ key: 'toasts.levelUp', params: { level: next.xp.level }, type: 'success' });
  }

  // Newly unlocked achievements
  for (const id of next.achievements.unlocked) {
    if (prev.achievements.unlocked.includes(id)) continue;
    const ach = ACHIEVEMENTS.find(a => a.id === id);
    if (ach) notifications.push({ key: 'toasts.achievementUnlocked', params: { nameKey: ach.nameKey }, type: 'success' });
  }

  // Goal completion
  if (!prev.goals.daily.completed && next.goals.daily.completed) {
    notifications.push({ key: 'toasts.dailyGoalComplete', type: 'success' });
  }
  if (!prev.goals.weekly.completed && next.goals.weekly.completed) {
    notifications.push({ key: 'toasts.weeklyGoalComplete', type: 'success' });
  }

  return notifications;
};

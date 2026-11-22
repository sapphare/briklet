import type { GamificationState, LanguageConfig, ReadingProgress, TextContent, WordAnnotation } from '../types';
import { createDefaultGamification, currentStreak } from './gamification.ts';
import { isDue } from './srs.ts';
import { calculateTextProgress } from './progress.ts';
import { parentWordKeys } from './vocab.ts';

export interface HomeContinueReading {
  text: TextContent;
  /** Reading progress 0–100 — the same number the Library card shows. */
  progress: number;
  /** Display name of the text's language. */
  langName: string;
}

export interface HomeRecent {
  text: TextContent;
  langName: string;
}

/** Time-of-day greeting KEY (translated in the view — lib stays locale-free). */
export type GreetingKey = 'morning' | 'afternoon' | 'evening' | 'night';

export interface HomeData {
  greeting: GreetingKey;
  /** Most recently opened unfinished text, or null when none (no recent
   *  reading, everything finished, or no texts at all). */
  continueReading: HomeContinueReading | null;
  /** Words due for review (same definition as Review's "Due Now": due + not
   *  ignored). */
  dueCount: number;
  /** Recently opened texts, newest first (cap 6 — the desktop row shows the
   *  first 3, the mobile carousel scrolls through all). */
  recent: HomeRecent[];
  totalWords: number;
  learningCount: number;
  knownCount: number;
  /** Whether the library has any texts at all (drives the onboarding empty
   *  state when false). */
  hasTexts: boolean;
  /** Current consecutive active days. */
  streak: number;
  /** All-time best streak. */
  longestStreak: number;
  /** XP/level snapshot for the progress bar. */
  xp: { total: number; level: number; currentLevelXp: number; nextLevelXp: number };
  /** Today's goal progress (indexed by the configured goal type). */
  dailyGoal: { type: string; current: number; target: number; completed: boolean };
  /** Master switch — when false the Home gamification widgets are hidden. */
  gamificationEnabled: boolean;
}

/** Time-of-day greeting key for the Home hero (views translate it). */
export const greetingFor = (now = Date.now()): GreetingKey => {
  const hour = new Date(now).getHours();
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 22) return 'evening';
  return 'night';
};

/**
 * All Home page data in one derivation — shared by the desktop and mobile
 * presentations so they can never disagree. Everything comes from the real
 * app state: readingProgress drives "continue where you left off" + "recently
 * opened", vocabulary drives the review count and the progress strip, and the
 * Library progress calculation is reused for the percent-read bar.
 */
export const deriveHomeData = (args: {
  texts: TextContent[];
  vocabulary: Record<string, WordAnnotation>;
  languages: LanguageConfig[];
  readingProgress: Record<string, ReadingProgress>;
  gamification?: GamificationState;
  now?: number;
  /** Match Review's "hide parent words": exclude lemma entries from dueCount. */
  hideParentWords?: boolean;
}): HomeData => {
  const { texts, vocabulary, languages, readingProgress, gamification = createDefaultGamification(), now = Date.now(), hideParentWords = false } = args;

  const langName = (id: string) => languages.find(l => l.id === id)?.name || id;

  // Texts the user has actually opened, newest first. readingProgress may
  // reference texts that were deleted since — drop those.
  const opened = texts
    .filter(t => readingProgress[t.id])
    .sort((a, b) => (readingProgress[b.id]?.updatedAt ?? 0) - (readingProgress[a.id]?.updatedAt ?? 0));

  // Most recently opened UNFINISHED text — a completed text (100% coverage)
  // is done, so the slot goes to the next one back.
  const unfinished = opened.filter(
    t => calculateTextProgress(t.content, t.language, vocabulary) < 100,
  );
  const first = unfinished[0];
  const continueReading: HomeContinueReading | null = first
    ? {
        text: first,
        progress: calculateTextProgress(first.content, first.language, vocabulary),
        langName: langName(first.language),
      }
    : null;

  const recent: HomeRecent[] = opened.slice(0, 6).map(t => ({
    text: t,
    langName: langName(t.language),
  }));

  const vocabList = Object.values(vocabulary);
  // Same "due" definition as Review (and the sidebar badge): due + not ignored,
  // and lemma entries excluded when "hide parent words" is on.
  const parents = hideParentWords ? parentWordKeys(vocabulary) : null;
  const dueCount = vocabList.filter(w =>
    w.status !== 'ignore' &&
    isDue(w, now) &&
    (!parents || !parents.has(`${w.word.toLowerCase()}_${w.language}`)),
  ).length;

  return {
    greeting: greetingFor(now),
    continueReading,
    dueCount,
    recent,
    totalWords: vocabList.length,
    learningCount: vocabList.filter(w => w.status.startsWith('learning')).length,
    knownCount: vocabList.filter(w => w.status === 'known').length,
    hasTexts: texts.length > 0,
    streak: currentStreak(gamification.streak, now, gamification.settings.streakFreeze),
    longestStreak: gamification.streak.longest,
    xp: {
      total: gamification.xp.total,
      level: gamification.xp.level,
      currentLevelXp: gamification.xp.currentLevelXp,
      nextLevelXp: gamification.xp.nextLevelXp,
    },
    dailyGoal: {
      type: gamification.goals.daily.type,
      current: gamification.goals.daily.current,
      target: gamification.goals.daily.target,
      completed: gamification.goals.daily.completed,
    },
    gamificationEnabled: gamification.settings.enabled,
  };
};

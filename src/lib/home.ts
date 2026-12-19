import type { AppSettings, GamificationState, LanguageConfig, ReadingProgress, TextContent, ViewPreferences, WordAnnotation } from '../types';
import { createDefaultGamification, currentStreak } from './gamification.ts';
import { calculateTextProgress } from './progress.ts';
import { countVocabulary } from './vocab.ts';
import { selectReviewQueue, type ReviewPreferenceFields } from './reviewQueue.ts';
import { deriveReadingState, type ReadingState } from './readingProgress.ts';

export type { ReadingState };

export interface HomeContinueReading {
  text: TextContent;
  /** Vocabulary coverage 0–100 — the same number the Library card shows.
   *  This is word coverage, NOT the reading position (see `reading`). */
  progress: number;
  /** Display name of the text's language. */
  langName: string;
  /** Saved reading position (readingProgress[text.id]) when the book has
   *  been opened — the view derives a chapter/anchor label from it, kept
   *  separate from the coverage above. Absent only defensively: continue
   *  reading is by construction drawn from opened texts. */
  reading?: ReadingProgress;
  /** Derived reading state (status + furthest percent) via
   *  lib/readingProgress.deriveReadingState — the view turns it into a
   *  label with formatReadingLabel. Separate from `progress` (vocabulary
   *  coverage) above. */
  readingState: ReadingState;
}

export interface HomeRecent {
  text: TextContent;
  langName: string;
  /** Saved reading position (readingProgress[text.id]) when present — recent
   *  texts are opened by construction, so this is normally set. */
  reading?: ReadingProgress;
  /** Derived reading state — see HomeContinueReading.readingState. */
  readingState: ReadingState;
}

/** Time-of-day greeting KEY (translated in the view — lib stays locale-free). */
export type GreetingKey = 'morning' | 'afternoon' | 'evening' | 'night';

export interface HomeData {
  greeting: GreetingKey;
  /** Most recently opened text, or null when none (no texts at all, or
   *  none opened yet). Vocabulary coverage never gates this slot (data13
   *  #3): reopening a 100%-covered text puts it here again — Continue
   *  answers "where did I leave off", the coverage % rides along as a
   *  label only. */
  continueReading: HomeContinueReading | null;
  /** Words due for review (same definition as Review's "Due Now": due + not
   *  ignored). */
  dueCount: number;
  /** Recently opened texts, newest first (cap 6 — the desktop row shows the
   *  first 3, the mobile carousel scrolls through all). */
  recent: HomeRecent[];
  /** Counted vocabulary (shared definition: excludes ignored records). */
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
  /** Persisted review settings (per-language policies) for the due count. */
  settings?: Pick<AppSettings, 'reviewPolicyByLanguage'> | null;
  /** Persisted review filters for the due count. Defaults: all/all. */
  preferences?: Partial<ReviewPreferenceFields> | ViewPreferences | null;
}): HomeData => {
  const { texts, vocabulary, languages, readingProgress, gamification = createDefaultGamification(), now = Date.now(), settings, preferences } = args;

  const langName = (id: string) => languages.find(l => l.id === id)?.name || id;

  // Texts the user has actually opened, newest first. readingProgress may
  // reference texts that were deleted since — drop those.
  const opened = texts
    .filter(t => readingProgress[t.id])
    .sort((a, b) => (readingProgress[b.id]?.updatedAt ?? 0) - (readingProgress[a.id]?.updatedAt ?? 0));

  // Continue Reading = the most recently opened text, whatever its
  // vocabulary coverage (data13 #3 — coverage is a label on the card, not
  // a gate; a finished text that was just reopened is where the user is).
  const first = opened[0];
  const continueReading: HomeContinueReading | null = first
    ? {
        text: first,
        progress: calculateTextProgress(first.content, first.language, vocabulary),
        langName: langName(first.language),
        reading: readingProgress[first.id],
        readingState: deriveReadingState(readingProgress[first.id], first),
      }
    : null;

  const recent: HomeRecent[] = opened.slice(0, 6).map(t => ({
    text: t,
    langName: langName(t.language),
    reading: readingProgress[t.id],
    readingState: deriveReadingState(readingProgress[t.id], t),
  }));

  const vocabList = Object.values(vocabulary);
  // The one shared selector (BRK-02): filtered due count under the persisted
  // review language/status/policy — identical to the badge and Review hero.
  const dueCount = selectReviewQueue({
    vocabulary,
    settings: settings ?? undefined,
    preferences: preferences ?? undefined,
    languages,
    now,
  }).counts.due;

  // Shared counts (data13 #1): totals exclude ignored records, same
  // definition as Vocabulary/Stats via countVocabulary.
  const counts = countVocabulary(vocabList);

  return {
    greeting: greetingFor(now),
    continueReading,
    dueCount,
    recent,
    totalWords: counts.total,
    learningCount: counts.learning,
    knownCount: counts.known,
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

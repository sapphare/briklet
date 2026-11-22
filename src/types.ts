export type LearningStatus = 'new' | 'learning-1' | 'learning-2' | 'learning-3' | 'known' | 'ignore';

/**
 * Word-processing status of a text — how much of its vocabulary has been
 * marked/classified. This is NOT reading position: it is driven entirely by
 * annotations (reaching the last page changes nothing, marking every word can
 * finish a text you never reached the end of).
 */
export type BookCompletion = 'not-started' | 'in-progress' | 'finished';

/** Library completion filter — 'all' plus the three word-processing states. */
export type LibraryCompletionFilter = 'all' | BookCompletion;

/**
 * Screen-specific list filter selections, persisted with the app state so each
 * page reopens exactly how the user left it. Library and Vocabulary remember
 * their own language independently. Transient things (search text, dialogs,
 * selected words) are deliberately NOT here.
 */
export interface ViewPreferences {
  libraryLanguage: string;                 // 'all' | language id
  libraryCompletion: LibraryCompletionFilter;
  vocabularyLanguage: string;              // 'all' | language id
  vocabularyStatus: string;                // 'all' | LearningStatus
  reviewLanguage: string;                  // 'all' | language id
  reviewStatus: string;                    // 'all' | LearningStatus
  statsLanguage: string;                   // 'all' | language id
}

/** Action performed when a reader word is double-tapped on a touch screen. */
export type DoubleTapAction =
  | 'ignore'
  | 'learning-1'
  | 'learning-2'
  | 'learning-3'
  | 'known'
  | 'annotate'
  | 'dictionary'
  | 'ai-translate'
  | 'none';

export interface WordAnnotation {
  id: string;
  word: string;
  translation: string;
  definition?: string;
  imageUrl?: string;
  tags: string[];
  status: LearningStatus;
  language: string;
  sourceTextId?: string;
  parentWord?: string; // Link to a base form/lemma
  usageContext?: string; // User-added context about how the word was used
  // Spaced-repetition scheduling (SM-2 style)
  repetitions?: number;    // consecutive correct answers
  interval?: number;       // days until next review
  easeFactor?: number;     // SM-2 easiness factor (default 2.5, floor 1.3)
  dueAt?: number;          // epoch ms when the card is next due (absent = never reviewed = due)
  lastReviewedAt?: number; // epoch ms of the last review answer
  createdAt: number;
  updatedAt: number;
}

export type TextFormat = 'text' | 'epub' | 'fb2';

/** One chapter of an imported book, stored as sanitized-at-render HTML. */
export interface BookChapter {
  id: string;
  title: string;
  html: string; // raw chapter markup from the file; DOMPurify runs at render time
}

export interface TextContent {
  id: string;
  title: string;
  content: string;
  language: string;
  sourceUrl?: string;
  format?: TextFormat; // 'text' (default, copy/paste) | 'epub' | 'fb2' (imported books)
  fileName?: string;   // original uploaded file name
  author?: string;     // book author from metadata
  coverUrl?: string;   // downscaled data URL of the book cover (imported books)
  chapters?: BookChapter[]; // per-chapter HTML for the chapter reader (books only)
  fontCss?: string;    // extracted @font-face rules with data: URLs (EPUB embedded fonts)
  fontFamily?: string; // primary font-family name from the first @font-face (for the reader surface)
  createdAt: number;
  updatedAt: number;
}

/** Where the user left off in a text (for resume-on-open). */
export interface ReadingProgress {
  chapterIndex: number; // -1 = flat/token mode, >= 0 = chapter reader
  scrollTop: number;     // scrolled mode: pixels within the chapter (paged mode: unused, 0)
  pageIndex?: number;    // paged mode: page within the chapter (resume position)
  /**
   * Stable content anchor: the character offset of the first visible word in
   * the chapter's text (chapterIndex >= 0) or the whole text (token mode).
   * Resume prefers this over raw pixels so a font-size / viewport / orientation
   * change no longer destroys the position. Absent on older saved states — the
   * reader falls back to scrollTop / pageIndex.
   */
  anchor?: number;
  updatedAt: number;
}

/**
 * Interface (chrome) locale — the language the app's own UI is shown in.
 * NOT a content language: LanguageConfig / homeLanguage describe the languages
 * the user is learning, and content is never translated. Shipped set lives in
 * src/i18n (SUPPORTED_UI_LOCALES); unsupported codes fall back to English.
 */
export type UiLocale = 'en' | 'ru' | 'es' | 'fr' | 'de' | 'fa' | 'ar' | 'it';

export interface LanguageConfig {
  id: string;
  name: string;
  dictionaryUrlTemplate?: string;
}

export interface AppSettings {
  ai: AiSettings;
  fontSize: number;
  lineHeight: number;
  useBookFont: boolean; // apply the book's embedded font in the chapter reader when one exists
  readerMode: 'paged' | 'scrolled'; // chapter reader layout: fixed-height pages or continuous scroll
  doubleTapAction: DoubleTapAction;
  ankiExportFields: {
    definition: boolean;
    imageUrl: boolean;
    tags: boolean;
    sourceText: boolean;
  };
  /** Desktop: collapse the sidebar to an icons-only rail (persisted). */
  sidebarCollapsed: boolean;
  /** Hide parent/lemma rows from the Vocabulary list and the Review deck —
      the lemma stays in storage (providing the family translation) but is
      not listed/reviewed separately from its inflected forms. */
  hideParentWords: boolean;
  /** Default language for new texts, new vocabulary entries, and new reading
      sessions — set from Settings so it persists and is independent of the
      per-screen list filters. Falls back to the first configured language
      (or 'en') when unset. */
  homeLanguage?: string;
  /** Interface locale (i18next). Unset on a fresh install → the browser
      language is used; migrations stamp existing states with 'en'. */
  uiLocale?: UiLocale;
}

export type StreakAction =
  | 'review_session'
  | 'review_card'
  | 'reading'
  | 'annotate'
  | 'add_word';

export interface StreakData {
  current: number;
  longest: number;
  lastActiveDate: string;
  history: string[];
  freezeAvailable: boolean;
}

export interface XpEvent {
  timestamp: number;
  amount: number;
  source: 'review' | 'reading' | 'annotate' | 'add_word' | 'streak_bonus' | 'achievement';
  description: string;
}

export interface XpData {
  total: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  history: XpEvent[];
}

export interface AchievementData {
  unlocked: string[];
  progress: Record<string, number>;
}

export interface DailyGoal {
  type: 'review_cards' | 'reading_minutes' | 'words_learned' | 'xp_earned';
  target: number;
  current: number;
  date: string;
  completed: boolean;
}

export interface WeeklyGoal {
  type: 'review_cards' | 'reading_minutes' | 'words_learned' | 'xp_earned';
  target: number;
  current: number;
  weekStart: string;
  completed: boolean;
}

export interface GoalsData {
  daily: DailyGoal;
  weekly: WeeklyGoal;
}

export interface GamificationSettings {
  enabled: boolean;
  streakActions: StreakAction[];
  streakFreeze: boolean;
  dailyGoal: { type: DailyGoal['type']; target: number };
  weeklyGoal: { type: WeeklyGoal['type']; target: number };
  notifications: boolean;
}

export interface GamificationState {
  streak: StreakData;
  xp: XpData;
  achievements: AchievementData;
  goals: GoalsData;
  settings: GamificationSettings;
}

export interface AiSettings {
  enabled: boolean;
  mode: 'own-key' | 'managed';
  provider: 'openrouter' | 'anthropic';
  openRouterModel: string;
  anthropicModel: string;
  /** Language id AI translations are produced in (one of the user's configured
      languages). Defaults to homeLanguage, else 'en'. Not the UI locale. */
  translationTarget: string;
  dailyBudget?: number;
}

export interface AppState {
  /** Schema version of this state — see src/lib/migrations.ts. Missing = v1. */
  schemaVersion?: number;
  texts: TextContent[];
  vocabulary: Record<string, WordAnnotation>;
  languages: LanguageConfig[];
  settings: AppSettings;
  /** Persisted per-screen list filters (not transient UI state). */
  preferences: ViewPreferences;
  readingProgress: Record<string, ReadingProgress>;
  gamification: GamificationState;
}

export type LearningStatus = 'new' | 'learning-1' | 'learning-2' | 'learning-3' | 'known' | 'ignore';

/** Canonical per-language review eligibility policy (BRK-04, schema v11).
    Missing/unknown entries resolve to DEFAULT_REVIEW_POLICY. */
export type ReviewPolicy = 'parents-only' | 'forms-only' | 'both';

export const DEFAULT_REVIEW_POLICY: ReviewPolicy = 'both';

/** Persisted Review status filter: the aggregate 'learning' matches
    learning-1/2/3; the single levels remain valid legacy saved values. */
export type ReviewStatusFilter =
  | 'all'
  | 'learning'
  | 'new'
  | 'learning-1'
  | 'learning-2'
  | 'learning-3'
  | 'known';

/** A surface form encountered in text, recorded on its owning entry
    (BRK-04). Metadata only — never a review card of its own. */
export interface EncounteredForm {
  /** Surface form as encountered (display-preserving, e.g. "quieras"). */
  form: string;
  sourceTextId?: string;
  context?: string; // ≤ 300 chars
  addedAt: number;
}

/**
 * Word-processing status of a text — how much of its vocabulary has been
 * marked/classified. This is NOT reading position: it is driven entirely by
 * annotations (reaching the last page changes nothing, marking every word can
 * finish a text you never reached the end of).
 */
export type BookCompletion = 'not-started' | 'in-progress' | 'finished';

/** Library completion filter — 'all' plus the three word-processing states. */
export type LibraryCompletionFilter = 'all' | BookCompletion;

/** Library presentation: bookshelf grid (default) or compact list rows. */
export type LibraryLayout = 'grid' | 'list';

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
  reviewStatus: ReviewStatusFilter;        // aggregate 'learning' + legacy levels
  reviewDueOnly: boolean;                  // only due cards enter the session (default true)
  reviewSessionLimit: number;              // 0 | 10 | 20 | 50 | 100 (0 = all available)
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
  parentWord?: string; // Display/legacy mirror of the parent's word
  /** Authoritative same-language parent link by entry id (BRK-04). */
  parentId?: string;
  /** Encountered surface forms recorded on this entry (BRK-04, max 20). */
  forms?: EncounteredForm[];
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

/**
 * Reading status of a text — how far the user has actually READ. Distinct
 * from BookCompletion above (vocabulary word-classification coverage): a
 * fully skimmed text can be 'completed' here with little vocabulary marked,
 * and vice versa. Opening a text never advances this past 'not-started'.
 */
export type ReadingStatus = 'not-started' | 'in-progress' | 'completed';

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
  /**
   * Monotonic furthest progress (never moves backwards when the user scrolls
   * up): the largest global character offset reached (within the text, or
   * across chapters for chaptered books) and its 0..100 percent. Authored by
   * lib/readingProgress.mergeReadingProgress; absent on older saved states,
   * where deriveReadingState falls back to anchor-derived math.
   */
  furthestAnchor?: number;    // monotonic furthest global character offset reached
  progressPercent?: number;   // monotonic 0..100 furthest meaningful progress reached
  status?: ReadingStatus;     // 'not-started' | 'in-progress' | 'completed'
  completedAt?: number;       // epoch ms when completed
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

/**
 * Homepage "Reading Atmosphere" choice. Decoration only — the reader never
 * reads this. `customImage` is a bounded raster data URL (see
 * lib/atmosphere.ts); remote/SVG values are dropped on load/import.
 * Optional on AppSettings so older saved states compile as-is; migrations
 * and normalization fill the 'match' default (see lib/atmosphere.ts).
 */
export interface AtmosphereSettings {
  mode: 'match' | 'custom' | 'neutral' | 'minimal';
  customImage: string | null;
  intensity: number; // 0-100, background visibility
  darkness: number; // 0-100, overlay darkness over the background
}

export interface AppSettings {
  ai: AiSettings;
  fontSize: number;
  lineHeight: number;
  useBookFont: boolean; // apply the book's embedded font in the chapter reader when one exists
  readerMode: 'paged' | 'scrolled'; // chapter reader layout: fixed-height pages or continuous scroll
  /** Library layout memory ('grid' bookshelf default). Optional in the type
      so older saved states compile as-is; migrations/normalization fill
      'grid' for anything missing or unrecognized (see lib/preferences.ts). */
  libraryLayout?: LibraryLayout;
  doubleTapAction: DoubleTapAction;
  ankiExportFields: {
    definition: boolean;
    imageUrl: boolean;
    tags: boolean;
    sourceText: boolean;
  };
  /** Desktop: collapse the sidebar to an icons-only rail (persisted). */
  sidebarCollapsed: boolean;
  /** Per-language review policy (BRK-04, v11). Missing language resolves to
      DEFAULT_REVIEW_POLICY ('both'). The legacy global `hideParentWords`
      switch is retired here; v10→v11 migration maps it to 'forms-only'. */
  reviewPolicyByLanguage: Record<string, ReviewPolicy>;
  /** Default language for new texts, new vocabulary entries, and new reading
      sessions — set from Settings so it persists and is independent of the
      per-screen list filters. Falls back to the first configured language
      (or 'en') when unset. */
  homeLanguage?: string;
  /** Interface locale (i18next). Unset on a fresh install → the browser
      language is used; migrations stamp existing states with 'en'. */
  uiLocale?: UiLocale;
  /** Homepage atmosphere (see lib/atmosphere.ts). Absent on older saved
      states → the 'match' default with neutral-safe fallbacks. */
  atmosphere?: AtmosphereSettings;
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
  /** Recency stamp (ms) for `settings`: written on every settings change so
      hydration can prefer a newer localStorage mirror whose best-effort
      IndexedDB write was cut off by a fast close. Missing on older states is
      treated as 0 (oldest); see lib/persistMerge.ts. */
  settingsUpdatedAt?: number;
  /** Persisted per-screen list filters (not transient UI state). */
  preferences: ViewPreferences;
  readingProgress: Record<string, ReadingProgress>;
  gamification: GamificationState;
}

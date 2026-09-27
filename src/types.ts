export type LearningStatus = 'new' | 'learning-1' | 'learning-2' | 'learning-3' | 'known' | 'ignore';

/** Action performed when a reader word is double-tapped on a touch screen. */
export type DoubleTapAction =
  | 'ignore'
  | 'learning-1'
  | 'learning-2'
  | 'learning-3'
  | 'known'
  | 'annotate'
  | 'dictionary'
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
  updatedAt: number;
}

export interface LanguageConfig {
  id: string;
  name: string;
  dictionaryUrlTemplate?: string;
}

export interface AppSettings {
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
}

export interface AppState {
  /** Schema version of this state — see src/lib/migrations.ts. Missing = v1. */
  schemaVersion?: number;
  texts: TextContent[];
  vocabulary: Record<string, WordAnnotation>; // key is word.toLowerCase() + language
  languages: LanguageConfig[];
  settings: AppSettings;
  readingProgress: Record<string, ReadingProgress>; // textId → last position
}

import React, { useMemo, useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, Copy, List, MessageCircle, Search, Scissors, Sparkles, TextSelect, X } from 'lucide-react';
import { chatText } from '../locales/chat';
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { ScrollArea } from './ui/scroll-area';
import { cn } from '../lib/utils';
import { sanitizeHtml } from '../lib/sanitize';
import { chapterPlainText, injectChapterTitle, wrapWordsInHtml } from '../lib/chapterHtml';
import { statusColorsReading } from '../lib/status';
import { applyPhraseMarks, isPhrase } from '../lib/phrases';
import { buildRecognitionIndex, resolveRecognizedWord } from '../lib/vocab';
import { foldForLookup } from '../lib/fold';
import { isRtlLanguage } from '../lib/rtl';
import { armTouchHoldGuard, canHover, getAnchorRectAtPoint, getElementFragmentRects, HOLD_JITTER_PX, type TouchHoldGuard } from '../lib/pointer';
import { isNativeAndroid } from '../lib/platform';
import { Slider } from './ui/slider';
import { findMatches, spansFromText, type SearchMatch } from '../lib/search';
import ReaderSearch from './ReaderSearch';
import type {
  AppSettings,
  BookChapter,
  LanguageConfig,
  LearningStatus,
  TextContent,
  WordAnnotation,
} from '../types';
import WordAnnotationDialog from './WordAnnotationDialog';
import AiCardsDialog from './AiCardsDialog';
import type { SelectionPassage } from './AiCardsDialog';
import { useWordTap } from './useWordTap';
import WordStatusArc, { type StatusArcAnchor } from './WordStatusArc';
import WordInfoPopup, { type WordInfoAnchor } from './WordInfoPopup';
import { elementAtTextOffset, firstVisibleWordElement, lastVisibleWordElement, scrollElementToTop, textOffsetOf } from '../lib/readingAnchor';
import { chapterCharOffsets, toGlobalOffset } from '../lib/readingProgress';
import { excerptFromOffset, sentenceAtDomElement } from '../lib/ai/contextBuilder';
import type { ChatContextText } from '../lib/ai/contextBuilder';
import { visibleTextFromRange } from '../lib/selectionText';
import { normalizeExpressionForSave } from '../lib/readerSelection';
import { useReaderSelection, type ReaderSelectionSnapshot } from '../hooks/useReaderSelection';
import { useAiReadiness } from '../lib/ai/useAiReadiness';
import { useToast } from '../App';

interface ChapterReaderProps {
  text: TextContent;
  chapters: BookChapter[];
  vocabulary: Record<string, WordAnnotation>;
  langConfig?: LanguageConfig;
  settings: Pick<AppSettings, 'fontSize' | 'lineHeight' | 'useBookFont' | 'readerMode' | 'doubleTapAction' | 'uiLocale' | 'ai'>;
  initialChapterIndex?: number; // resume position
  initialScrollTop?: number;    // resume position (scrolled mode: pixels within the chapter)
  initialAnchor?: number;       // resume position (scrolled mode: stable character offset)
  initialPageIndex?: number;    // resume position (paged mode: page within the chapter)
  onProgress?: (chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number, meta?: { reachedGlobalOffset?: number; totalChars?: number; userNavigated?: boolean; canAutoComplete?: boolean }) => void;
  /** Copy mode (M10): controlled by ReadingView so its top-bar toggle covers
      chaptered books too. Falls back to internal state when uncontrolled. */
  copyMode?: boolean;
  onCopyModeChange?: (next: boolean) => void;
  /** Shared post-reset save suppression (see ReadingView): while set, only
      saves from real navigation (scroll/page/chapter turns) go through. */
  suppressProgressRef?: { current: boolean };
  /** Incremented by ReadingView on in-reader Reset (P2-2): clears the
      pending 400ms scrolled-save debounce + stale restore snapshot so a
      pre-reset scroll cannot resurrect the just-deleted entry. */
  resetEpoch?: number;
  onSaveWord: (word: string, language: string, annotation: Partial<WordAnnotation>) => void;
  /** Immersive chrome (all platforms): whether the tap-to-toggle overlay
      toolbar is currently shown. */
  chromeOpen?: boolean;
  /** Toggles that toolbar (empty-page taps/clicks call this). */
  onToggleChrome?: () => void;
  /** Exit-capture registration (data13 #3): the parent stores a callback
      here that synchronously reports the current position while the DOM is
      still connected, before navigating away. */
  captureOnExitRef?: { current: (() => void) | null };
  /** Brikky reader-capture registration (§8): the parent stores a getter
      here that returns the visible passage of the current chapter, so
      opening chat attaches this chapter's text, never the book's opening. */
  captureReadingContextRef?: { current: (() => ChatContextText | null) | null };
  /** §9: the parent opens Brikky, optionally with the tapped word's own
      sentence as the excerpt override. */
  onAskBrikky?: (occurrenceExcerpt?: string) => void;
  /** Opens AI settings from the selection card dialog's setup notice. */
  onConfigureAi?: () => void;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

/** Horizontal gap between pages (CSS multicol column-gap, px). */
const PAGE_GAP = 40;

/** Inner margin between the paged page's border and its text (px). */
const PAGE_PADDING = 28;
// Android: zero inner padding — the 24px outer margin (hPad below) IS the
// text margin, per the reader geometry agreement with Khoshbin.
const pagePadding = (w: number) => (isNativeAndroid ? 0 : w > 0 && w < 480 ? 16 : PAGE_PADDING);

/** Inner width of a paged page: card width minus its padding and the two 1px
    borders (box-sizing: border-box) — the multicol column width. Shared by the
    pageCount measurement and the column/transform math so they can't drift.
    Android removes the card border entirely (full-bleed page, CSS border 0),
    so there is no 2px to subtract there: subtracting it made the transform
    stride 2px shorter than the actual column stride on every page turn
    (Persian page 8/8 landed 14px off and clipped every line). */
const pageInnerW = (w: number) =>
  Math.max(1, w - pagePadding(w) * 2 - (isNativeAndroid ? 0 : 2));

export default function ChapterReader({
  text,
  chapters,
  vocabulary,
  langConfig,
  settings,
  initialChapterIndex,
  initialScrollTop,
  initialAnchor,
  initialPageIndex,
  onProgress,
  onSaveWord,
  chromeOpen = false,
  onToggleChrome,
  captureOnExitRef,
  captureReadingContextRef,
  onAskBrikky,
  onConfigureAi,
  copyMode: copyModeProp,
  onCopyModeChange,
  suppressProgressRef,
  resetEpoch,
}: ChapterReaderProps) {
  const { t } = useTranslation();
  const isPaged = settings.readerMode === 'paged';
  // RTL-script languages (Persian, Arabic, …) flow right-to-left; paged mode
  // also flips page advance direction (columns fill right-to-left).
  // Region-tagged ids (fa-IR, ar-EG) opt in on Android only; other
  // platforms keep the exact-match default.
  const isRtl = isRtlLanguage(text.language, isNativeAndroid);
  // Android RTL books only: a ZWNJ-joined Persian/Arabic word is ONE span
  // (see lib/search wordTokenPattern). Every other platform keeps the
  // plain letter-run tokenization, stored text and existing annotation
  // keys untouched.
  const joinZwnj = isNativeAndroid && isRtl;

  const [chapterIndex, setChapterIndex] = useState(() =>
    Math.max(0, Math.min(initialChapterIndex ?? 0, chapters.length - 1)),
  );
  const [hoveredWord, setHoveredWord] = useState<{ word: string; display: string; el: HTMLElement } | null>(null);
  // Hover-intent: the tooltip only appears once the mouse has rested on a word
  // (~120 ms). Sweeping across a line otherwise makes it fade in/out and jump
  // between word centers — the visible "flicker" while reading.
  const [hoverIntent, setHoverIntent] = useState(false);
  const hoverIntentTimerRef = useRef<number | null>(null);
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  // Exact tapped occurrence's sentence (§10, bai13-word contract).
  const [occurrenceContext, setOccurrenceContext] = useState<string | undefined>(undefined);
  const [isAnnotationOpen, setIsAnnotationOpen] = useState(false);
  // Set by the 'ai-translate' double-tap action: the dialog opens already
  // translating, instead of sending the user to a dictionary.
  const [autoTranslateOnOpen, setAutoTranslateOnOpen] = useState(false);
  // BRK-01 expression mode for the shared annotation dialog.
  const [annotationExpressionMode, setAnnotationExpressionMode] = useState(false);
  const [annotationFocus, setAnnotationFocus] = useState<'translation' | 'expression'>('expression');
  const { readiness: aiReadiness } = useAiReadiness();
  const { addToast } = useToast();
  const [quickMenu, setQuickMenu] = useState<{
    word: string;
    display: string;
    anchor: StatusArcAnchor;
    highlightRects?: StatusArcAnchor[];
    pressPoint?: { x: number; y: number };
  } | null>(null);
  // Touch has no hover: tapping an annotated word opens the compact info card
  // the desktop gets on hover; the card is tapped again to open the editor.
  const [mobileInfo, setMobileInfo] = useState<{ word: string; anchor: WordInfoAnchor } | null>(null);
  const lastTapAnchorRef = useRef<WordInfoAnchor | null>(null);

  // Paged-mode state: current page + measured page count + page dimensions.
  const [pageIndex, setPageIndex] = useState(() => Math.max(0, initialPageIndex ?? 0));
  const [pageCount, setPageCount] = useState(0);
  // t = web-only marginTop that moves the centered page box down so the
  // chapter heading clears the top bar (see the paged measure below).
  const [dims, setDims] = useState({ w: 0, h: 0, t: 0 });

  // In-text search (both modes).
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchActive, setSearchActive] = useState(0);

  const contentRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdGuardRef = useRef<TouchHoldGuard | null>(null);
  const suppressClickRef = useRef(false);
  const lastPointerWasTouchRef = useRef(false);
  const swipeRef = useRef<{ startX: number; startY: number; active: boolean } | null>(null);
  const pendingPageRef = useRef<'last' | null>(null);
  const resumeAppliedRef = useRef(false);
  // Drag-select (mouse/pen): drag across a contiguous word range to annotate it
  // as a multi-word phrase. In paged mode a drag that STARTS ON A WORD selects
  // instead of swiping pages (page turns still work from the gutters/tap zones
  // and the bottom pill). Touch keeps the long-press quick-status menu.
  // BRK-01: the shared selection hook (wired below) owns range state,
  // saved-phrase grouping, the action bar, handles and the two-tap
  // "Select passage" session. Only drag-start coords remain local (6px gate).
  const dragStartCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const dragAnchorElRef = useRef<HTMLElement | null>(null);
  // Copy mode (M10): native text selection for chaptered books (scrolled AND
  // paged), controlled by ReadingView's toggle. While on, every custom
  // gesture (word taps, long-press arc, hold guard, swipe page-turns, hover,
  // chrome toggling on prose) is inert and context menus are never
  // prevented — the browser/Android WebView owns selection.
  const [internalCopyMode, setInternalCopyMode] = useState(false);
  const copyMode = copyModeProp ?? internalCopyMode;
  const copyModeRef = useRef(copyMode);
  copyModeRef.current = copyMode;
  const [nativeSelection, setNativeSelection] = useState<{ text: string; rect: DOMRect } | null>(null);
  const clearNativeSelection = () => {
    window.getSelection()?.removeAllRanges();
    setNativeSelection(null);
  };
  const setCopyModeActive = (next: boolean) => {
    if (next) {
      // BRK-01: entering Copy Mode clears any active reading selection.
      selection.clearSelection();
      setQuickMenu(null);
      setMobileInfo(null);
      clearHover();
      cancelLongPress();
      longPressStartRef.current = null;
      holdGuardRef.current?.release();
      holdGuardRef.current = null;
      swipeRef.current = null;
      dragStartCoordsRef.current = null;
    } else {
      clearNativeSelection();
    }
    setInternalCopyMode(next);
    onCopyModeChange?.(next);
  };
  // Controlled copyMode cleanup (P2-3): when ReadingView drives the prop
  // (top-bar toggle), setCopyModeActive above never runs here, so drive
  // entry/exit from the prop itself — on exit drop any native selection
  // (stale action bar), on entry clear touch-select/menus/hover/
  // long-press/hold-guard/swipe/drag state.
  useEffect(() => {
    if (!copyMode) {
      clearNativeSelection();
      return;
    }
    selection.clearSelection();
    setQuickMenu(null);
    setMobileInfo(null);
    clearHover();
    cancelLongPress();
    longPressStartRef.current = null;
    holdGuardRef.current?.release();
    holdGuardRef.current = null;
    swipeRef.current = null;
    dragStartCoordsRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyMode]);
  const [cardsSelection, setCardsSelection] = useState<SelectionPassage | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);
  // A page/chapter turn invalidates any visible reading selection.
  useEffect(() => { selection.clearSelection(); }, [chapterIndex, pageIndex]);
  const aiRequestable = settings.ai.enabled
    && (typeof navigator === 'undefined' || navigator.onLine)
    && aiReadiness.canRequest;
  const openExpressionDialog = (snap: ReaderSelectionSnapshot, focus: 'translation' | 'expression', autoTranslate: boolean) => {
    setOccurrenceContext(snap.sentence);
    setSelectedWord(snap.expression);
    setAnnotationExpressionMode(true);
    setAnnotationFocus(focus);
    setAutoTranslateOnOpen(autoTranslate && aiRequestable);
    setIsAnnotationOpen(true);
  };
  const selection = useReaderSelection({
    enabled: !copyMode,
    suspended: isAnnotationOpen || cardsOpen,
    getSpans: () => {
      const container = contentRef.current ?? sheetRef.current;
      return container ? Array.from(container.querySelectorAll<HTMLElement>('span[data-word]')) : [];
    },
    getContainer: () => contentRef.current ?? sheetRef.current,
    getScroller: () => (settings.readerMode === 'paged' ? viewportRef.current : scrollRef.current),
    selectedClass: 'reader-word-selected',
    language: text.language,
    vocabulary,
    aiExplainVisible: settings.ai.enabled,
    aiExplainMuted: settings.ai.enabled && !aiRequestable,
    onTranslate: (snap) => openExpressionDialog(snap, 'translation', aiRequestable),
    onExplain: (snap) => {
      setOccurrenceContext(snap.sentence);
      onAskBrikky?.(snap.passage.slice(0, 700));
    },
    onSaveExpression: (snap) => openExpressionDialog(snap, 'expression', false),
    onCreateCards: (snap) => {
      setCardsSelection({
        text: snap.passage,
        language: text.language,
        textId: text.id,
        textTitle: text.title,
        chapterIndex: chapterIndexRef.current,
        chapterTitle: chapters[chapterIndexRef.current]?.title,
      });
      setCardsOpen(true);
    },
  });
  // True once the user actually read/navigated — the unmount save is skipped
  // otherwise, so a dev StrictMode double-mount (or open-then-leave) can't
  // clobber a previously saved position with page 0 / scrollTop 0.
  const progressDirtyRef = useRef(false);
  // Page-turn slide animation; disabled on mount/resume and on chapter changes
  // so the sheet snaps instead of sliding across a whole chapter.
  const [animatePages, setAnimatePages] = useState(false);

  // Resume + progress reporting: latest values via refs so debounced/cleanup
  // callbacks never read stale state.
  const chapterIndexRef = useRef(chapterIndex);
  chapterIndexRef.current = chapterIndex;
  const pageIndexRef = useRef(pageIndex);
  pageIndexRef.current = pageIndex;
  const readerModeRef = useRef(settings.readerMode);
  readerModeRef.current = settings.readerMode;
  const onProgressRef = useRef(onProgress);
  onProgressRef.current = onProgress;
  const scrollTimerRef = useRef<number | null>(null);
  const restoredRef = useRef(false);

  // Stable reading anchor: character offset (within the rendered chapter) of the
  // word at the top of the scroll container. Survives font/viewport reflow,
  // unlike raw scrollTop — see lib/readingAnchor.ts.
  const scrollAnchor = (): number | undefined => {
    const scroller = scrollRef.current;
    const container = contentRef.current;
    if (!scroller || !container) return undefined;
    const el = firstVisibleWordElement(scroller, container, 'span[data-word]');
    return el ? textOffsetOf(container, el) : undefined;
  };

  // Furthest-reached tracking (M10): global character offsets across the
  // whole book, so progressPercent is content-based in both modes and
  // monotonic (AppContext merges furthest-only). Offsets table is memoized
  // by the chapters array identity.
  const bookCharOffsets = useMemo(() => chapterCharOffsets(chapters), [chapters]);
  const bookTotalChars = bookCharOffsets.total > 0 ? bookCharOffsets.total : text.content.length;
  const lastAnchorRef = useRef<number | undefined>(undefined);

  /** Local (within-chapter) end offset of the last word visible in the
      scroller viewport. */
  const scrollReachedLocal = (): number | undefined => {
    const scroller = scrollRef.current;
    const container = contentRef.current;
    if (!scroller || !container) return undefined;
    const el = lastVisibleWordElement(scroller, container, 'span[data-word]');
    return el ? textOffsetOf(container, el) + (el.textContent?.length ?? 0) : undefined;
  };

  /**
   * Paged mode: first/last word spans intersecting the page CARD rect (the
   * neighboring columns live outside the card and are clipped, so a
   * viewport-only test would count the next page's words). Returns the
   * within-chapter character offsets for the resume anchor (first visible
   * word) and the furthest-reached end (last visible word).
   */
  const pagedVisibleRange = (): { anchor: number; reachedLocal: number } | null => {
    const sheet = sheetRef.current;
    const card = sheet?.parentElement;
    if (!sheet || !card) return null;
    const cardRect = card.getBoundingClientRect();
    if (cardRect.width === 0) return null;
    let first: HTMLElement | null = null;
    let last: HTMLElement | null = null;
    for (const span of Array.from(sheet.querySelectorAll<HTMLElement>('span[data-word]'))) {
      const r = span.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (r.right > cardRect.left && r.left < cardRect.right && r.bottom > cardRect.top && r.top < cardRect.bottom) {
        if (!first) first = span;
        last = span;
      }
    }
    if (!first || !last) return null;
    return {
      anchor: textOffsetOf(sheet, first),
      reachedLocal: textOffsetOf(sheet, last) + (last.textContent?.length ?? 0),
    };
  };

  /**
   * Which page a within-chapter character offset falls on, measured by
   * probing the sheet at translateX(0) (restored immediately). Used to
   * restore by content anchor in paged mode so font/line-height/viewport
   * changes land on the same passage instead of the same page number.
   */
  const pageForAnchor = (anchor: number): number | null => {
    const sheet = sheetRef.current;
    if (!sheet || dims.w <= 0) return null;
    const el = elementAtTextOffset(sheet, anchor, 'span[data-word]');
    if (!el) return null;
    const stride = pageInnerW(dims.w) + PAGE_GAP;
    if (stride <= 0) return null;
    const prevTransform = sheet.style.transform;
    const prevTransition = sheet.style.transition;
    sheet.style.transition = 'none';
    sheet.style.transform = 'translateX(0px)';
    const sheetRect = sheet.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    sheet.style.transform = prevTransform;
    sheet.style.transition = prevTransition;
    // Column from the word CENTER: edge-based math lands a hair short of
    // the stride boundary for the first word of a page (off-by-one page).
    const centerX = r.left + r.width / 2;
    const col = isRtl
      ? Math.floor((sheetRect.right - centerX) / stride)
      : Math.floor((centerX - sheetRect.left) / stride);
    return clamp(col, 0, Math.max(pageCountRef.current - 1, 0));
  };
  const pageCountRef = useRef(pageCount);
  pageCountRef.current = pageCount;

  /** Post-reset suppression gate: navigation saves pass (and clear the
      flag); bare exit captures after a reset do not resurrect the entry. */
  const progressSaveAllowed = (userNavigated: boolean): boolean => {
    if (!suppressProgressRef?.current) return true;
    if (!userNavigated) return false;
    suppressProgressRef.current = false;
    return true;
  };

  /** Persist the paged position WITH its content anchor + furthest reached
      offset, measured from the words actually inside the page card. */
  const savePagedPosition = (userNavigated: boolean) => {
    const range = pagedVisibleRange();
    const ci = chapterIndexRef.current;
    const pi = pageIndexRef.current;
    if (range) lastAnchorRef.current = range.anchor;
    if (!progressSaveAllowed(userNavigated)) return;
    const isLastCh = ci >= chapters.length - 1;
    const onLastPage = pi >= Math.max(pageCountRef.current - 1, 0);
    onProgressRef.current?.(ci, 0, pi, range?.anchor, {
      reachedGlobalOffset: isLastCh && onLastPage
        ? bookTotalChars
        : range ? toGlobalOffset(text, ci, range.reachedLocal) : undefined,
      totalChars: bookTotalChars,
      userNavigated,
      // Document-level (P2-1): a multi-chapter book required navigation
      // even when its final chapter fits a single page.
      canAutoComplete: chapters.length > 1 || pageCountRef.current > 1,
    });
  };

  // Last position reported by the scroll debounce, used when the unmount save
  // runs after the DOM is gone (refs then report no layout, so measuring would
  // produce a bogus "end of chapter" anchor instead of the real position).
  const lastScrollPosRef = useRef<{ scrollTop: number; anchor?: number; reachedLocal?: number; canAutoComplete?: boolean; atEnd?: boolean } | null>(null);

  // Restored-position snapshot (data13 #3): measured right after restore
  // lands. The restore scroll itself fires onScroll (dirty + debounce), and
  // restore can land a line before the saved anchor — re-saving that
  // measurement on an unchanged open would ratchet the resume point
  // backwards every visit. Saves equal to the snapshot are skipped.
  const restoredPosRef = useRef<{ chapterIndex: number; pageIndex: number; scrollTop: number; anchor?: number } | null>(null);
  const saveScrolledIfMoved = (
    pos: { scrollTop: number; anchor?: number; reachedLocal?: number; canAutoComplete?: boolean; atEnd?: boolean },
    userNavigated = false,
  ) => {
    const snap = restoredPosRef.current;
    if (snap && chapterIndexRef.current === snap.chapterIndex && pos.scrollTop === snap.scrollTop && pos.anchor === snap.anchor) return;
    if (pos.anchor === undefined && snap?.anchor !== undefined && chapterIndexRef.current === snap.chapterIndex) return;
    if (!progressSaveAllowed(userNavigated)) return;
    lastScrollPosRef.current = pos;
    if (pos.anchor !== undefined) lastAnchorRef.current = pos.anchor;
    const ci = chapterIndexRef.current;
    const isLastCh = ci >= chapters.length - 1;
    onProgressRef.current?.(ci, pos.scrollTop, undefined, pos.anchor, {
      // At the very end of the last chapter the reached offset is the whole
      // book, regardless of plain/DOM length drift.
      reachedGlobalOffset: isLastCh && pos.atEnd
        ? bookTotalChars
        : pos.reachedLocal !== undefined ? toGlobalOffset(text, ci, pos.reachedLocal) : undefined,
      totalChars: bookTotalChars,
      userNavigated,
      canAutoComplete: chapters.length > 1 || pos.canAutoComplete,
    });
  };
  const pagedUnchanged = () => {
    const snap = restoredPosRef.current;
    return !!snap && chapterIndexRef.current === snap.chapterIndex && pageIndexRef.current === snap.pageIndex;
  };

  /** The position to persist right now: measured while the reader is attached,
      otherwise the last debounced reading. */
  const scrollPosition = (): { scrollTop: number; anchor?: number; reachedLocal?: number; canAutoComplete?: boolean; atEnd?: boolean } | null => {
    const scroller = scrollRef.current;
    const container = contentRef.current;
    if (!scroller || !container || !scroller.isConnected) return lastScrollPosRef.current;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    return {
      scrollTop: scroller.scrollTop,
      anchor: scrollAnchor(),
      reachedLocal: scrollReachedLocal(),
      // Document-level (P2-1): multi-chapter books auto-complete at the
      // end even when the final chapter fits one viewport.
      canAutoComplete: chapters.length > 1 || maxScroll > 1,
      atEnd: maxScroll <= 1 || scroller.scrollTop >= maxScroll - 1,
    };
  };

  // Reset race (P2-2): ReadingView increments resetEpoch on in-reader
  // Reset. Cancel the pending 400ms scrolled-save debounce, drop the
  // detached-DOM fallback and re-snapshot the restored position at the
  // CURRENT scroll position, so a pre-reset scroll (or a layout-induced
  // scroll right after) cannot resurrect the just-deleted entry.
  const appliedResetEpochRef = useRef(resetEpoch ?? 0);
  useEffect(() => {
    if (!resetEpoch || resetEpoch === appliedResetEpochRef.current) return;
    appliedResetEpochRef.current = resetEpoch;
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    lastScrollPosRef.current = null;
    const pos = scrollPosition();
    restoredPosRef.current = {
      chapterIndex: chapterIndexRef.current,
      pageIndex: pageIndexRef.current,
      scrollTop: pos?.scrollTop ?? 0,
      anchor: pos?.anchor,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetEpoch]);

  // Resolve the annotation word for a word span — a span inside a saved phrase
  // belongs to the phrase (longest-match), otherwise to the single word.
  const wordFromSpan = (span: HTMLElement): string => span.dataset.phrase || span.dataset.word || '';

  // Drop transient interaction state (hover tooltip + its intent timer, and
  // any drag-select) — used wherever the DOM/view is going away: chapter/page
  // changes and scroll.
  const clearHover = () => {
    setHoveredWord(null);
    setHoverIntent(false);
    if (hoverIntentTimerRef.current !== null) {
      window.clearTimeout(hoverIntentTimerRef.current);
      hoverIntentTimerRef.current = null;
    }
    dragStartCoordsRef.current = null;
    // Abandon an in-progress drag only; an active BRK-01 selection survives
    // hover sweeps (scroll/page/chapter callers clear it explicitly).
    selection.endDrag(false);
  };

  const chapter = chapters[Math.min(chapterIndex, chapters.length - 1)];
  const isFirst = chapterIndex === 0;
  const isLast = chapterIndex >= chapters.length - 1;

  const recognitionIndex = useMemo(
    () => buildRecognitionIndex(vocabulary, text.language),
    [vocabulary, text.language],
  );

  // Sanitize (untrusted book HTML) then wrap words — memoized per chapter.
  // Android hides the chapter header row, so a chapter whose HTML lacks a
  // leading heading gets its title injected once in the flow (marked
  // data-injected-heading: unwrapped, and skipped by anchor offsets).
  // Other platforms keep showing the title in their header row exactly as
  // before, so nothing is injected for them.
  const wrappedHtml = useMemo(() => {
    if (!chapter) return '';
    const clean = sanitizeHtml(chapter.html);
    const withTitle = injectChapterTitle(clean, chapter.title);
    return wrapWordsInHtml(withTitle, { joinZwnj });
  }, [chapter, joinZwnj]);

  // The AI context extractor needs the text the word was tapped in. Passing an
  // empty list (or the whole book) would either send no `Context:` line at all
  // or take the sentence from a different chapter — so hand it this chapter's
  // plain text as a single synthetic source.
  const contextTexts = useMemo<TextContent[]>(() => [{
    id: text.id,
    title: text.title,
    content: chapter ? chapterPlainText(chapter.html) : text.content,
    language: text.language,
    createdAt: text.createdAt,
    updatedAt: text.updatedAt,
  }], [text, chapter]);

  // CRITICAL: memoize the dangerouslySetInnerHTML OBJECT. React compares this
  // prop by identity (propKey !== lastProp) and re-applies innerHTML whenever
  // it differs — an inline { __html: ... } literal is a fresh object per
  // render, so ANY re-render (pageCount update, fonts.ready re-measure, …)
  // re-parsed the whole chapter and wiped every DOM mutation (status colors,
  // data-phrase marks). A stable object means innerHTML is untouched between
  // renders and the effect's DOM work persists.
  const sheetHtml = useMemo(() => ({ __html: wrappedHtml }), [wrappedHtml]);

  // Register the book's embedded fonts (@font-face with data: URLs, extracted
  // at import) in the document so the reader surface can use them. Cleaned up
  // on unmount so only the open book's fonts are active.
  useEffect(() => {
    if (!text.fontCss) return;
    const style = document.createElement('style');
    style.id = `briklet-fonts-${text.id}`;
    style.textContent = text.fontCss;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, [text.fontCss, text.id]);

  // Apply learning-status colors after the HTML lands in the DOM. Border
  // color comes from the status utilities (gray when unannotated) so the
  // underline matches the status like the plain-text reader.
  //
  // `dims` is a dep because in paged mode the sheet (and its spans) only
  // renders once the page dimensions are measured — without it the first
  // coloring pass runs against an empty container and every word stays
  // uncolored until a later vocabulary change triggers the diff path.
  //
  // Perf: only the spans whose word's status ACTUALLY changed are re-classed.
  // A full querySelectorAll + className write over a whole big chapter on
  // every single annotation save was a visible jank during heavy tagging.
  const prevVocabRef = useRef(vocabulary);
  // Sentinel (null) so the FIRST effect run always does a full pass — the
  // DOM lands unstyled and must be colored before any diffing matters.
  const prevWrappedRef = useRef<string | null>(null);
  // readerMode swaps the container DOM (sheetRef vs contentRef) without
  // changing wrappedHtml — the fresh spans need a full pass too.
  const prevModeRef = useRef(settings.readerMode);
  useEffect(() => {
    const container = contentRef.current ?? sheetRef.current;
    if (!container) return;
    const applyClass = (span: HTMLElement, ann?: WordAnnotation, isPhraseRun = false) => {
      span.className = cn(
        'reader-word',
        isPhraseRun && 'reader-word-phrase',
        ann
          ? statusColorsReading[ann.status]
          : 'text-gray-500 border-gray-200 dark:text-gray-400 dark:border-gray-800',
      );
    };
    // Color one span by its CURRENT state: inside a saved phrase → the phrase
    // annotation; otherwise its own single-word annotation or attached parent
    // via forms[] (or unannotated).
    const colorSpan = (span: HTMLElement) => {
      const word = wordFromSpan(span);
      const ann = resolveRecognizedWord(vocabulary, word, text.language, recognitionIndex)?.entry;
      applyClass(span, ann, !!span.dataset.phrase);
    };
    const formsSignature = (forms?: WordAnnotation['forms']) =>
      (forms ?? []).map(f => f.form).join('\u0000');
    const domReplaced =
      prevWrappedRef.current !== wrappedHtml ||
      prevModeRef.current !== settings.readerMode;
    prevWrappedRef.current = wrappedHtml;
    prevModeRef.current = settings.readerMode;
    if (domReplaced) {
      // New chapter / first paint / mode switch — mark phrases, then color
      // every word span.
      applyPhraseMarks(container, vocabulary, text.language);
      container.querySelectorAll<HTMLElement>('span[data-word]').forEach(colorSpan);
      prevVocabRef.current = vocabulary;
      return;
    }
    // Vocabulary diff: re-class only the words whose status or forms[] changed
    // (+ any span whose phrase membership changed).
    const prev = prevVocabRef.current;
    prevVocabRef.current = vocabulary;
    const changed = new Set<string>();
    for (const key of Object.keys(vocabulary)) {
      if (
        prev[key]?.status !== vocabulary[key]?.status
        || formsSignature(prev[key]?.forms) !== formsSignature(vocabulary[key]?.forms)
      ) {
        changed.add(key);
      }
    }
    for (const key of Object.keys(prev)) {
      if (!vocabulary[key]) changed.add(key); // word deleted — revert to unannotated
    }
    if (changed.size === 0) return;
    // Phrase membership may have changed (a phrase was added/removed) —
    // re-color exactly the spans affected.
    for (const span of applyPhraseMarks(container, vocabulary, text.language)) colorSpan(span);
    const langSuffix = `_${text.language}`;
    const affectedFolded = new Set<string>();
    const collectEntrySurfaces = (entry?: WordAnnotation) => {
      if (!entry) return;
      if (entry.word) affectedFolded.add(foldForLookup(entry.word, text.language));
      if (Array.isArray(entry.forms)) {
        for (const form of entry.forms) {
          if (form?.form) affectedFolded.add(foldForLookup(form.form, text.language));
        }
      }
    };
    for (const key of changed) {
      // Key format: `${word.toLowerCase()}_${language}` — words are letters
      // only, so the suffix split is unambiguous. CSS.escape defensively in
      // case a custom language id or word ever contains a selector metachar.
      const word = key.slice(0, -langSuffix.length);
      const ann = vocabulary[key];
      const prevAnn = prev[key];
      if (isPhrase(word)) {
        // A phrase annotation changed — re-color every span of the run.
        container.querySelectorAll<HTMLElement>(`span[data-phrase="${CSS.escape(word)}"]`)
          .forEach(span => applyClass(span, ann, true));
      } else {
        collectEntrySurfaces(prevAnn);
        collectEntrySurfaces(ann);
      }
    }
    if (affectedFolded.size > 0) {
      const exactMatchesDone = new Set<string>();
      const localeLowerDiffers = text.language === 'tr' || text.language === 'az';
      if (!localeLowerDiffers) {
        for (const surface of affectedFolded) {
          if (/^[a-z0-9'-]+$/i.test(surface) && surface === surface.toLowerCase()) {
            container.querySelectorAll<HTMLElement>(`span[data-word="${CSS.escape(surface)}"]`)
              .forEach(span => {
                if (span.dataset.phrase) return; // part of a phrase — phrase color wins
                colorSpan(span);
              });
            exactMatchesDone.add(surface);
          }
        }
      }
      if (exactMatchesDone.size < affectedFolded.size) {
        container.querySelectorAll<HTMLElement>('span[data-word]').forEach(span => {
          if (span.dataset.phrase) return;
          const w = span.dataset.word ?? '';
          if (affectedFolded.has(foldForLookup(w, text.language))) colorSpan(span);
        });
      }
    }
  }, [wrappedHtml, vocabulary, recognitionIndex, text.language, settings.readerMode, dims]);

  // The injected DOM is replaced whenever the chapter changes — drop any
  // hover reference to a now-detached node.
  useEffect(() => {
    clearHover();
  }, [wrappedHtml]);

  // Re-enable the page-turn slide animation one frame after mount/chapter
  // change (goToChapter disables it so the jump doesn't animate).
  useEffect(() => {
    const raf = requestAnimationFrame(() => setAnimatePages(true));
    return () => cancelAnimationFrame(raf);
  }, [chapterIndex]);

  // --- Pagination measurement ------------------------------------------------

  // Measure the number of pages the current chapter flows into (CSS multicol:
  // column-fill:auto + column-width + width:max-content → one column per page;
  // pageCount = scrollWidth / (pageWidth + gap)). Verified against a real
  // layout engine (headless Chrome) — Node tests have no layout.
  const measurePages = useCallback(() => {
    if (settings.readerMode !== 'paged') return;
    const sheet = sheetRef.current;
    if (!sheet || dims.w <= 0) return;
    // Columns live inside the card's padding, so they're narrower than the
    // card itself — the count must use the same inner width as columnWidth
    // and the page transform, or the last page would be cut off.
    const innerW = pageInnerW(dims.w);
    const count = Math.max(1, Math.round((sheet.scrollWidth + PAGE_GAP) / (innerW + PAGE_GAP)));
    setPageCount(count);
    pageCountRef.current = count;
    if (!resumeAppliedRef.current) {
      resumeAppliedRef.current = true;
      // Anchor-first restore: the saved content offset wins over the saved
      // page number, so a font/line-height/viewport change made while the
      // book was closed still lands on the same passage.
      const byAnchor = initialAnchor != null ? pageForAnchor(initialAnchor) : null;
      setPageIndex(byAnchor ?? clamp(initialPageIndex ?? 0, 0, count - 1));
      if (initialAnchor != null) lastAnchorRef.current = initialAnchor;
    } else if (lastAnchorRef.current != null) {
      // Mid-session reflow (font size, rotation, resize): keep the same
      // passage on screen by re-deriving the page from the last anchor.
      const byAnchor = pageForAnchor(lastAnchorRef.current);
      if (byAnchor !== null && byAnchor !== pageIndexRef.current) {
        setPageIndex(byAnchor);
      }
    }
    if (pendingPageRef.current === 'last') {
      pendingPageRef.current = null;
      setPageIndex(count - 1);
    }
    setPageIndex(prev => clamp(prev, 0, count - 1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.readerMode, dims, initialPageIndex, initialAnchor]);
  const measurePagesRef = useRef(measurePages);
  measurePagesRef.current = measurePages;

  // Re-measure whenever any layout input changes (font size/line height/book
  // font toggles shift the flow, so pages must be recomputed).
  useLayoutEffect(() => {
    measurePagesRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims, wrappedHtml, settings.fontSize, settings.lineHeight, settings.useBookFont, text.fontFamily]);

  // Re-measure once the book's embedded fonts finish loading (layout shifts).
  useEffect(() => {
    if (settings.readerMode !== 'paged') return;
    let alive = true;
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    (fonts?.ready ?? Promise.resolve()).then(() => {
      if (alive) measurePagesRef.current();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.readerMode]);

  // Viewport size → page dimensions (responsive padding, centering the page).
  useEffect(() => {
    if (settings.readerMode !== 'paged') return;
    const vp = viewportRef.current;
    if (!vp) return;
    const measure = () => {
      const rect = vp.getBoundingClientRect();
      // Android: fixed 24px outer margin (the text margin — see pagePadding).
      const hPad = isNativeAndroid ? 24 : Math.max(16, Math.min(48, Math.floor(rect.width * 0.06)));
      // Web/PC: the paged page is the same 46rem book column as the scrolled
      // prose (.android-reader[data-reader-platform="web"] reader-content) —
      // capped here in the MEASURED dims so pageCount, pageInnerW and the
      // slide stride all use the capped width (a CSS-only cap would desync
      // them). Android keeps its full-bleed measured width untouched.
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const bookMaxW = isNativeAndroid ? Infinity : 46 * rem;
      const w = Math.min(bookMaxW, Math.max(200, Math.floor(rect.width) - hPad * 2));
      let h = Math.max(200, Math.floor(rect.height) - 56);
      let t = 0;
      if (!isNativeAndroid) {
        // Web top inset (same --app-header-h bar + safe + 1rem gap as the scrolled
        // reader-content CSS): the centered page box starts 28px from the
        // top, so its heading sits under the bar. Move the box down so the
        // HEADING (box top + page padding) lands at the inset, and shrink
        // h by the same amount (bottom keeps its 28px reserve) so
        // pagination re-measures at the reduced height. The flex centers
        // the margin box, hence marginTop = boxTop - 28.
        const rawSafe = getComputedStyle(document.documentElement).getPropertyValue('--app-safe-top').trim();
        let safeTop = rawSafe.endsWith('px') ? parseFloat(rawSafe) : Number.NaN;
        if (!Number.isFinite(safeTop)) {
          const probe = document.createElement('div');
          probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-top:var(--app-safe-top)';
          document.body.appendChild(probe);
          safeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
          probe.remove();
        }
        const topInset = 5 * rem + safeTop;
        const boxTop = Math.max(28, Math.floor(topInset - pagePadding(w)));
        h = Math.max(200, Math.floor(rect.height) - 28 - boxTop);
        t = Math.max(0, boxTop - 28);
      }
      setDims({ w, h, t });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.readerMode]);

  // Scrolled mode only: restoring after a mode toggle needs a fresh attempt.
  useEffect(() => {
    restoredRef.current = false;
  }, [settings.readerMode]);

  // Restore the saved position once the first chapter's DOM is in place.
  // useLayoutEffect: runs before paint, so resuming deep in a chapter doesn't
  // flash the top of the chapter first. The character anchor wins (survives
  // reflow); raw scrollTop is the fallback for positions saved before anchors.
  useLayoutEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    const el = scrollRef.current;
    if (!el) return;
    if (initialAnchor != null) {
      const container = contentRef.current;
      const target = container ? elementAtTextOffset(container, initialAnchor, 'span[data-word]') : null;
      if (target) {
        scrollElementToTop(el, target);
        restoredPosRef.current = { chapterIndex: chapterIndexRef.current, pageIndex: pageIndexRef.current, scrollTop: scrollPosition()?.scrollTop ?? 0, anchor: scrollPosition()?.anchor };
        return;
      }
    }
    if (initialScrollTop) el.scrollTop = initialScrollTop;
    restoredPosRef.current = { chapterIndex: chapterIndexRef.current, pageIndex: pageIndexRef.current, scrollTop: scrollPosition()?.scrollTop ?? 0, anchor: scrollPosition()?.anchor };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrappedHtml]);

  // Synchronous exit capture (data13 #3): registered for the parent's exit
  // funnel so a rapid scroll+exit inside the 400ms debounce still saves the
  // exact position while connected. Same dirty-gate as the leave-save below.
  useEffect(() => {
    if (!captureOnExitRef) return;
    const capture = () => {
      if (!progressDirtyRef.current) return;
      // A post-reset exit capture must not resurrect the deleted entry
      // (and must not clear the suppression — only real navigation does).
      if (suppressProgressRef?.current) return;
      if (readerModeRef.current === 'paged') {
        if (!pagedUnchanged()) savePagedPosition(true);
      } else {
        const pos = scrollPosition();
        if (pos) saveScrolledIfMoved(pos, true);
      }
    };
    captureOnExitRef.current = capture;
    return () => {
      if (captureOnExitRef.current === capture) captureOnExitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureOnExitRef]);

  // Brikky reader capture (§8): visible passage of the CURRENT chapter.
  // The getter runs when chat opens, reading live refs, so it always
  // reflects the chapter/page on screen — never a question search or the
  // book's first pages.
  useEffect(() => {
    if (!captureReadingContextRef) return;
    const capture = (): ChatContextText | null => {
      const scroller = scrollRef.current;
      const container = contentRef.current;
      const visible = scroller && container ? firstVisibleWordElement(scroller, container, 'span[data-word]') : null;
      let excerpt = '';
      if (visible) {
        const block = visible.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote')
          ?? visible.parentElement?.closest('div')
          ?? visible.parentElement;
        if (block) {
          try {
            const range = document.createRange();
            range.selectNodeContents(block);
            range.setEnd(visible, 0);
            excerpt = excerptFromOffset(block.textContent ?? '', range.toString().length);
          } catch { /* fall through with no excerpt */ }
        }
      }
      const chapter = chapters[Math.min(chapterIndexRef.current, chapters.length - 1)];
      // No visible block measured (e.g. paged geometry): fall back to the
      // chapter's own text at the saved anchor — still this chapter at this
      // position, never the book's opening (review F2).
      if (!excerpt && chapter) {
        excerpt = excerptFromOffset(chapterPlainText(chapter.html), scrollAnchor() ?? 0);
      }
      return {
        id: text.id,
        title: text.title,
        language: text.language,
        chapterIndex: chapterIndexRef.current,
        chapterTitle: chapter?.title,
        excerpt: excerpt || undefined,
      };
    };
    captureReadingContextRef.current = capture;
    return () => {
      if (captureReadingContextRef.current === capture) captureReadingContextRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [captureReadingContextRef]);

  // Report the final position when leaving (safety net for positions that
  // weren't saved yet — page turns and scrolls save as they happen). Skipped
  // unless the user actually navigated, so opening a book can't overwrite its
  // saved resume position. (Recency on open is stamped by the parent's
  // touchReadingProgress, which never moves the position.)
  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
      if (!progressDirtyRef.current) return;
      if (suppressProgressRef?.current) return;
      if (readerModeRef.current === 'paged') {
        if (!pagedUnchanged()) savePagedPosition(true);
      } else {
        const pos = scrollPosition();
        if (pos) saveScrolledIfMoved(pos, true);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Paged anchor persistence: after a page/chapter turn settles (and on
  // reflow), save the content anchor of the first visible word plus the
  // furthest-reached offset of the last visible word. This is what makes
  // font-size/rotation restores land on the same passage in paged mode.
  useEffect(() => {
    if (!isPaged || pageCount <= 0) return;
    const timer = window.setTimeout(() => {
      if (suppressProgressRef?.current) return;
      savePagedPosition(progressDirtyRef.current);
    }, animatePages ? 400 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPaged, chapterIndex, pageIndex, pageCount, dims, settings.fontSize, settings.lineHeight, settings.useBookFont]);

  // Clean up long-press + hover-intent timers on unmount.
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (hoverIntentTimerRef.current !== null) window.clearTimeout(hoverIntentTimerRef.current);
      holdGuardRef.current?.release();
      holdGuardRef.current = null;
    };
  }, []);

  const goToChapter = (i: number, opts?: { toLast?: boolean }) => {
    const idx = Math.max(0, Math.min(i, chapters.length - 1));
    if (scrollTimerRef.current !== null) {
      window.clearTimeout(scrollTimerRef.current);
      scrollTimerRef.current = null;
    }
    pendingPageRef.current = opts?.toLast ? 'last' : null;
    setAnimatePages(false); // snap to the new chapter, don't slide
    setChapterIndex(idx);
    setPageIndex(0);
    clearHover();
    setQuickMenu(null);
    setMobileInfo(null);
    progressDirtyRef.current = true;
    if (progressSaveAllowed(true)) {
      const chapterStart = bookCharOffsets.offsets[idx] ?? 0;
      if (settings.readerMode === 'paged') {
        onProgressRef.current?.(idx, 0, 0, undefined, {
          reachedGlobalOffset: chapterStart,
          totalChars: bookTotalChars,
          userNavigated: true,
          canAutoComplete: chapters.length > 1 || pageCountRef.current > 1,
        });
      } else {
        const scroller = scrollRef.current;
        const prevMaxScroll = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
        scroller?.scrollTo({ top: 0 });
        onProgressRef.current?.(idx, 0, undefined, 0, {
          reachedGlobalOffset: chapterStart,
          totalChars: bookTotalChars,
          userNavigated: true,
          canAutoComplete: chapters.length > 1 || prevMaxScroll > 1,
        });
      }
    } else if (settings.readerMode !== 'paged') {
      scrollRef.current?.scrollTo({ top: 0 });
    }
  };

  /** Turn one page; crossing the chapter boundary flips to the next/prev chapter. */
  const turnPage = (dir: 1 | -1) => {
    if (settings.readerMode !== 'paged') return;
    const next = pageIndex + dir;
    if (next >= 0 && next < pageCount) {
      setPageIndex(next);
      // The page slides under the (fixed) tooltip/menu — drop them so they
      // don't linger at stale coordinates.
      clearHover();
      setQuickMenu(null);
      setMobileInfo(null);
      progressDirtyRef.current = true;
      // Immediate page save (anchor follows once the slide settles, via the
      // paged anchor effect below); furthest progress never regresses.
      if (progressSaveAllowed(true)) {
        onProgressRef.current?.(chapterIndexRef.current, 0, next, undefined, {
          totalChars: bookTotalChars,
          userNavigated: true,
          canAutoComplete: chapters.length > 1 || pageCountRef.current > 1,
        });
      }
      return;
    }
    if (dir === 1 && !isLast) goToChapter(chapterIndex + 1);
    else if (dir === -1 && !isFirst) goToChapter(chapterIndex - 1, { toLast: true });
  };

  // --- In-text search (both modes) -------------------------------------------

  // The chapter DOM's word spans: every `span[data-word]` becomes one search
  // token, EXCEPT phrase runs (a single span whose text is several words) —
  // those are split per word so queries can match INSIDE a phrase and the
  // range math stays 1 token = 1 word. `spanOf` maps a search token back to
  // its DOM span (phrase words share their run's span).
  const getSearchSpans = useCallback(() => {
    const container = contentRef.current ?? sheetRef.current;
    const spanOf: HTMLElement[] = [];
    const spans: { text: string; index: number; el: HTMLElement }[] = [];
    if (!container) return { spans, spanOf };
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('span[data-word]'))) {
      const text = (el.textContent ?? '').trim();
      if (!text) continue;
      const words = text.split(/\s+/);
      for (const w of words) {
        spans.push({ text: w, index: spans.length, el });
        spanOf.push(el);
      }
    }
    return { spans, spanOf };
  }, []);

  const [searchMatches, setSearchMatches] = useState<(SearchMatch & { chapter: number })[]>([]);
  const searchSpanOfRef = useRef<HTMLElement[]>([]);

  // Cross-chapter search index: tokenize EVERY chapter (not just the mounted
  // one) exactly like the wrapped DOM does (spansFromText = one token per
  // [\p{L}\p{M}]+ run), so ranges computed against un-mounted chapters align
  // with the DOM once that chapter mounts.
  const chapterSearchIndex = useMemo(() => {
    // Android only: index each text node separately (document order, joined
    // with a separator space) exactly like wrapWordsInHtml tokenizes per
    // text node. `body.textContent` instead CONCATENATES adjacent nodes, so
    // <h2>فصل نخست</h2><p>می‌روم خانه</p> indexed as فصل / نخستمی‌روم / خانه and
    // searching می‌روم found 0 hits (same merge for a word after any block
    // or inline boundary). Other platforms keep the textContent index.
    const androidNodeText = (body: Node): string => {
      const parts: string[] = [];
      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          parts.push(node.textContent ?? '');
          return;
        }
        if (node.nodeType === Node.ELEMENT_NODE) {
          const tag = (node as Element).tagName;
          if (tag === 'SCRIPT' || tag === 'STYLE') return;
        }
        for (const child of Array.from(node.childNodes)) walk(child);
      };
      walk(body);
      return parts.join(' ');
    };
    return chapters.map(ch => {
      const doc = new DOMParser().parseFromString(sanitizeHtml(ch.html), 'text/html');
      // Must tokenize exactly like the wrapped DOM (joinZwnj on Android RTL)
      // or search ranges misalign with the mounted spans. The index is built
      // from the ORIGINAL chapter HTML — the injected Android title heading
      // is display-only and never enters it.
      const body = doc.body;
      const text = !body ? '' : isNativeAndroid ? androidNodeText(body) : (body.textContent ?? '');
      return spansFromText(text, joinZwnj);
    });
  }, [chapters, joinZwnj]);

  // Re-run the search when the query changes OR the chapter DOM changes (new
  // chapter, mode switch, page dims re-render). Matches carry their chapter
  // index, so the list spans the whole book — the mounted chapter is the only
  // one with DOM spans to paint.
  useEffect(() => {
    const { spanOf } = getSearchSpans();
    searchSpanOfRef.current = spanOf;
    if (!searchQuery.trim()) {
      setSearchMatches([]);
      return;
    }
    const all: (SearchMatch & { chapter: number })[] = [];
    chapterSearchIndex.forEach((spans, ci) => {
      for (const m of findMatches(searchQuery, spans)) all.push({ ...m, chapter: ci });
    });
    setSearchMatches(all);
  }, [searchQuery, chapterSearchIndex, wrappedHtml, settings.readerMode, dims, getSearchSpans]);

  // Paint the highlights (imperative — the injected DOM has no React
  // reconciliation; the coloring effect owns the word classes, search only
  // toggles its own wrapper classes on top).
  useEffect(() => {
    const container = contentRef.current ?? sheetRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>('[data-search-hit]').forEach(el => {
      el.classList.remove('search-hit', 'search-hit-active');
      delete el.dataset.searchHit;
    });
    if (searchQuery.trim() && searchMatches.length > 0 && searchActive < searchMatches.length) {
      searchMatches.forEach((match, i) => {
        if (match.chapter !== chapterIndex) return; // only the mounted chapter has DOM spans
        for (let s = match.lo; s <= match.hi; s++) {
          const el = searchSpanOfRef.current[s];
          if (!el) continue;
          el.classList.add('search-hit');
          el.classList.toggle('search-hit-active', i === searchActive);
          el.dataset.searchHit = '1';
        }
      });
    }
  }, [searchMatches, searchActive, searchQuery, wrappedHtml, chapterIndex]);

  // Jump to the match: paged mode computes which page the span sits on (the
  // sheet is a single horizontally-scrolled strip of columns, so the page is
  // the span's column) and turns to it directly; both modes then scroll the
  // span into view.
  const jumpToMatch = useCallback(
    (index: number) => {
      const match = searchMatches[index];
      if (!match) return;
      // The match lives in a different chapter — switch to it. The auto-jump
      // effect below re-fires once that chapter's DOM is mounted and lands
      // here again with the span in place.
      if (match.chapter !== chapterIndexRef.current) {
        goToChapter(match.chapter);
        return;
      }
      const el = searchSpanOfRef.current[match.lo];
      if (!el) return;
      if (settings.readerMode === 'paged') {
        // Same column math as the page-slide transform (pageInnerW — see the
        // pageW const below); computed here because jumpToMatch is declared
        // before pageW.
        const innerW = pageInnerW(dims.w);
        if (innerW > 0) {
          const stride = innerW + PAGE_GAP;
          const maxPage = Math.max(pageCount - 1, 0);
          // Locate the span by rect difference against the sheet, normalized
          // back to unscaled layout coordinates. The sheet's own page-slide
          // transform shifts span and sheet together, so it cancels in the
          // difference (subtracting the applied page offset again — the old
          // RTL math — double-counts it and strands the viewport pages away
          // from the hit). The Android chrome scale on the page card
          // (0.84) scales the difference too, so divide it out via the
          // sheet's rendered/logical width ratio. Android only: other
          // platforms keep the baseline offsetLeft math below untouched.
          // LTR: logicalX runs 0, stride, 2*stride… across pages.
          // RTL: columns overflow LEFT of the sheet, so logicalX runs
          // 0, -stride, -2*stride… and ceil() maps each column to its page.
          // The 1px epsilon absorbs sub-pixel scale/rounding at boundaries
          // (the 40px column gap keeps it from crossing into a neighbor).
          const sheet = sheetRef.current;
          let page = 0;
          if (isNativeAndroid && sheet) {
            const sheetRect = sheet.getBoundingClientRect();
            const scale = sheet.offsetWidth > 0 ? sheetRect.width / sheet.offsetWidth : 1;
            const logicalX =
              (el.getBoundingClientRect().left - sheetRect.left) / (scale > 0 ? scale : 1);
            page = isRtl
              ? clamp(logicalX < 0 ? Math.ceil((-logicalX - 1) / stride) : 0, 0, maxPage)
              : clamp(Math.floor((logicalX + 1) / stride), 0, maxPage);
          } else if (!isNativeAndroid) {
            // Baseline (web/iOS, unchanged): column from the span's offsetLeft.
            page = clamp(Math.floor(el.offsetLeft / stride), 0, maxPage);
          }
          setPageIndex(page);
        }
        // After the page lands, bring the match into the page's viewport.
        requestAnimationFrame(() => {
          const rect = el.getBoundingClientRect();
          const vp = viewportRef.current?.getBoundingClientRect();
          if (vp && (rect.top < vp.top || rect.bottom > vp.bottom)) {
            el.scrollIntoView({ block: 'center' });
          }
        });
      } else {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    },
    [searchMatches, settings.readerMode, dims.w, pageCount],
  );

  const stepSearch = (dir: 1 | -1) => {
    if (searchMatches.length === 0) return;
    const next = (searchActive + dir + searchMatches.length) % searchMatches.length;
    setSearchActive(next);
    jumpToMatch(next);
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setSearchQuery('');
    setSearchActive(0);
    setSearchMatches([]);
  };

  // A new query jumps straight to its first match. The matches land via a
  // state update (the query effect above), so this runs one render after the
  // query — and in paged mode it flips to the match's page, which is the
  // whole point (a match on an invisible page is useless). Only the query +
  // its recomputed matches trigger it; Next/Prev change searchActive and
  // stepSearch does its own jump.
  useEffect(() => {
    if (searchQuery.trim() && searchMatches.length > 0) {
      jumpToMatch(searchActive);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, searchMatches]);

  const handleQuickStatus = (word: string, status: LearningStatus) => {
    const resolved = resolveRecognizedWord(vocabulary, word, text.language, recognitionIndex);
    onSaveWord(resolved?.viaForm ? resolved.entry.word : word, text.language, { status });
    setQuickMenu(null);
  };

  const handleWordClick = (word: string, isTouch = false) => {
    setQuickMenu(null);
    // Drop the hover tooltip too — once the annotation dialog covers the word,
    // mouseleave never fires, so it would stay pinned (floating over the dialog).
    clearHover();
    // Touch devices have no hover, so a tap on an annotated word shows the same
    // compact info popup (word, translation, parent, status) instead of jumping
    // straight into the editor. Unannotated/ignored words keep the old behavior.
    const annotation = resolveRecognizedWord(vocabulary, word, text.language, recognitionIndex)?.entry;
    if (isTouch && annotation && annotation.status !== 'ignore' && lastTapAnchorRef.current) {
      setMobileInfo({ word, anchor: lastTapAnchorRef.current });
      return;
    }
    setMobileInfo(null);
    setSelectedWord(word);
    setAnnotationExpressionMode(false);
    setAutoTranslateOnOpen(false);
    setIsAnnotationOpen(true);
  };

  const handleDoubleTap = (word: string) => {
    const action = settings.doubleTapAction;
    if (action === 'none') return;
    if (action === 'annotate') {
      handleWordClick(word);
      return;
    }
    if (action === 'ai-translate') {
      // AI lookup instead of the external dictionary: open the editor and let
      // it translate the word on open (falls back to the manual field).
      setSelectedWord(word);
      setAnnotationExpressionMode(false);
      setAutoTranslateOnOpen(true);
      setIsAnnotationOpen(true);
      return;
    }
    if (action === 'dictionary') {
      const template = langConfig?.dictionaryUrlTemplate;
      if (template) {
        window.open(template.replace('{word}', encodeURIComponent(word.toLowerCase())), '_blank');
      } else {
        handleWordClick(word);
      }
      return;
    }
    handleQuickStatus(word, action);
  };

  const handleWordTap = useWordTap(handleWordClick, handleDoubleTap);

  const wordFromEvent = (e: React.MouseEvent | React.PointerEvent): HTMLElement | null =>
    (e.target as HTMLElement).closest?.('span[data-word]') ?? null;

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // --- BRK-01 unified selection (mouse/pen drag + two-tap + long-press seed) ---
  // Range state, saved-phrase grouping, handles and the action bar all live
  // in useReaderSelection; the handlers below only route pointer events in.

  const toggleTouchSelectMode = () => {
    setQuickMenu(null);
    setMobileInfo(null);
    clearHover();
    selection.toggleTwoTap();
  };

  // Copy mode: observe the NATIVE selection (both modes) and offer the
  // non-blocking action bar for a non-empty selection inside the prose.
  // The browser owns handles/gestures; we never preventDefault anything.
  useEffect(() => {
    if (!copyMode) return;
    const update = () => {
      const container = contentRef.current ?? sheetRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setNativeSelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      // Gate A-G02: visible-prose extraction only — never raw sel.toString().
      const selected = visibleTextFromRange(range, container);
      if (!selected.trim() || !container.contains(range.commonAncestorContainer)) {
        setNativeSelection(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setNativeSelection(null);
        return;
      }
      setNativeSelection({ text: selected, rect });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [copyMode]);

  // Escape in copy mode first drops the native selection only (capture
  // phase beats ReadingView's leave-the-reader handler).
  useEffect(() => {
    if (!copyMode || !nativeSelection) return;
    const handleCaptureEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      e.stopPropagation();
      clearNativeSelection();
    };
    window.addEventListener('keydown', handleCaptureEscape, true);
    return () => window.removeEventListener('keydown', handleCaptureEscape, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyMode, nativeSelection]);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // Copy mode: native selection owns clicks on the prose — no word taps,
    // no chrome toggling, no page tap-zones.
    if (copyModeRef.current) { e.stopPropagation(); return; }
    const span = wordFromEvent(e);
    if (selection.twoTapActive) {
      // BRK-01 two-tap session (Select passage): taps choose the range; they
      // must not open the word editor, the quick-status ring or the chrome.
      e.stopPropagation();
      if (span) {
        setOccurrenceContext(sentenceAtDomElement(span) || undefined);
        selection.handleTwoTapTap(span);
      } else {
        selection.clearSelection();
      }
      return;
    }
    // BRK-01: with a selection active, tapping a word extends it instead of
    // opening the popup/editor.
    if (span && selection.handleTapExtend(span)) {
      e.stopPropagation();
      return;
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      // Consumed here (drag-select / long-press / swipe click): do not let
      // the scroll-surface handler re-judge it as a fresh blank tap.
      e.stopPropagation();
      return;
    }
    if (span) {
      // Stop here: clicks handled on the prose must never also reach the
      // scroll-surface blank toggle below (it would toggle the chrome on a
      // word tap if its own guard were ever bypassed).
      e.stopPropagation();
      // Capture the word's box now (the tap may be deferred for the double-tap
      // window) so the info popup can anchor to it.
      const rect = getAnchorRectAtPoint(
        span,
        { x: e.clientX, y: e.clientY },
        (isPaged ? viewportRef.current : scrollRef.current)?.getBoundingClientRect(),
      );
      lastTapAnchorRef.current = rect;
      setOccurrenceContext(sentenceAtDomElement(span) || undefined);
      handleWordTap(
        wordFromSpan(span),
        lastPointerWasTouchRef.current || window.matchMedia('(pointer: coarse)').matches,
      );
      return;
    }
    // BRK-01: tapping outside any word clears the selection and swallows
    // the tap (paged tap-zone turns stay frozen while a selection exists).
    if (selection.hasSelection) {
      e.stopPropagation();
      selection.clearSelection();
      return;
    }
    // Immersive (all platforms): tapping/clicking empty page/margins toggles
    // the one toolbar instead of the tap-zone page turns below (swipes still
    // turn pages — an armed swipe sets suppressClickRef, handled at the top).
    // Word taps never reach here. stopPropagation so the scrolled-mode
    // scroll-surface handler (gutter/below-content clicks) does not toggle
    // a second time for blank clicks inside the prose column.
    {
      if (!searchOpen && !isAnnotationOpen && !quickMenu && !mobileInfo) {
        e.stopPropagation();
        onToggleChrome?.();
        return;
      }
    }
        // Paged mode: tap zones on the page gutters (Kindle-style page turn).
    // RTL books read right-to-left, so "next" sits on the LEFT gutter.
    if (settings.readerMode === 'paged' && viewportRef.current) {
      const rect = viewportRef.current.getBoundingClientRect();
      if (rect.width > 0) {
        const rel = (e.clientX - rect.left) / rect.width;
        if (isRtl) {
          if (rel < 0.3) turnPage(1);
          else if (rel > 0.7) turnPage(-1);
        } else {
          if (rel > 0.7) turnPage(1);
          else if (rel < 0.3) turnPage(-1);
        }
      }
    }
  };

  // Blank-click toggle on the scrolled-mode scroll surface itself (the
  // viewport-sized div), not only on the centered prose column: clicks in
  // the side gutters beside the 46rem column and below a short chapter land
  // on this surface, never on reader-content. Word clicks never toggle
  // (guarded here, and stopPropagation'd in handleClick above); clicks the
  // prose handler already consumed (word tap, in-column blank toggle,
  // suppressed drag/long-press click) never reach here.
  const handleScrollSurfaceClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (copyModeRef.current) return;
    if (selection.twoTapActive || selection.hasSelection) {
      selection.clearSelection();
      return;
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (searchOpen || isAnnotationOpen || quickMenu || mobileInfo) return;
    if (wordFromEvent(e)) return;
    onToggleChrome?.();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerWasTouchRef.current = e.pointerType === 'touch';
    const span = wordFromEvent(e);
    // Reset the suppression flag at the start of any fresh interaction (even
    // blank-area taps in scrolled mode) so a dragged long-press never swallows
    // the user's next tap.
    suppressClickRef.current = false;
    if (selection.twoTapActive) {
      // BRK-01 two-tap session owns taps: no scroll/page swipe start, no
      // long-press quick status. Drags still scroll normally through CSS
      // touch-action, but this pointer gesture is not a page turn.
      swipeRef.current = null;
      dragStartCoordsRef.current = null;
      cancelLongPress();
      longPressStartRef.current = null;
      holdGuardRef.current?.release();
      holdGuardRef.current = null;
      return;
    }
    if (copyModeRef.current) {
      // Native selection owns the gesture: no swipe page-turn start, no
      // phrase drag, no long-press status arc, no hold guard.
      swipeRef.current = null;
      dragStartCoordsRef.current = null;
      cancelLongPress();
      longPressStartRef.current = null;
      holdGuardRef.current?.release();
      holdGuardRef.current = null;
      return;
    }
    // Mouse/pen drags that START ON A WORD select a phrase range; page swipes
    // (paged mode) remain for drags starting on the page background — and for
    // touch (which keeps the long-press quick-status menu).
    const isSelecting = !!span && (e.pointerType === 'mouse' || e.pointerType === 'pen');
    // Paged mode: horizontal page turns stay frozen while a selection is
    // active (clear it first, or use the bottom chrome arrows).
    swipeRef.current = settings.readerMode === 'paged' && !isSelecting && !selection.hasSelection
      ? { startX: e.clientX, startY: e.clientY, active: false }
      : null;
    if (settings.readerMode !== 'paged' && !span) return;
    cancelLongPress();
    const startPoint = { x: e.clientX, y: e.clientY };
    longPressStartRef.current = startPoint;
    if (isSelecting && span) {
      dragStartCoordsRef.current = { x: e.clientX, y: e.clientY };
      dragAnchorElRef.current = span;
      // beginDrag deferred to the first ≥6px move: a plain click must not
      // clobber an active selection before tap-to-extend sees it.
    }
    if (!span) return;
    const word = wordFromSpan(span);
    // Show the phrase (saved case) or the word in its original display case.
    const display = span.dataset.phrase ? word : (span.dataset.display || word);
    // Android WebView locks touch-action at touchstart: arm the hold guard NOW
    // (not when the ring mounts 450ms later) so jitter during the hold cannot
    // start a scroll/page-swipe takeover. Escaping the jitter radius cancels
    // the long-press and hands the gesture back to normal scroll/swipe.
    holdGuardRef.current?.release();
    holdGuardRef.current =
      isNativeAndroid && e.pointerType === 'touch'
        ? armTouchHoldGuard(startPoint, () => {
            cancelLongPress();
            longPressStartRef.current = null;
          })
        : null;
    longPressTimerRef.current = window.setTimeout(() => {
      swipeRef.current = null;
      holdGuardRef.current?.engage();
      const clipRect = (isPaged ? viewportRef.current : scrollRef.current)?.getBoundingClientRect();
      const anchor = getAnchorRectAtPoint(span, startPoint, clipRect);
      const highlightRects = getElementFragmentRects(span, clipRect);
      setMobileInfo(null);
      // BRK-01 seed alongside the status ring (grading discards it, a plain
      // release keeps it as the active selection — see arc onClose below).
      selection.beginSeed(span);
      setQuickMenu({
        word,
        display,
        anchor,
        highlightRects,
        pressPoint: startPoint,
      });
      suppressClickRef.current = true;
    }, 450);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // A real mouse move (touch compat events do not produce pointermove)
    // re-enables hover on hybrid touch+mouse devices.
    if (e.pointerType !== 'touch') lastPointerWasTouchRef.current = false;
    if (copyModeRef.current) return;
    // While the status ring is open the SAME finger owns the gesture: it drags
    // toward a status chip, so no page turn and no phrase selection may fire.
    if (quickMenu) return;
    const start = longPressStartRef.current;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_JITTER_PX) {
      longPressStartRef.current = null;
      cancelLongPress();
    }
    // BRK-01 drag-select tracking (mouse/pen) via the shared hook.
    if (dragStartCoordsRef.current && Math.hypot(e.clientX - dragStartCoordsRef.current.x, e.clientY - dragStartCoordsRef.current.y) >= 6) {
      const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const el = under?.closest?.('span[data-word]') as HTMLElement | null;
      if (el) {
        if (!selection.isDragging && dragAnchorElRef.current) selection.beginDrag(dragAnchorElRef.current);
        selection.dragTo(el);
      }
    }
    const sw = swipeRef.current;
    if (sw && !sw.active) {
      const dx = e.clientX - sw.startX;
      const dy = e.clientY - sw.startY;
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy)) {
        sw.active = true;
        suppressClickRef.current = true;
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (copyModeRef.current) {
      cancelLongPress();
      longPressStartRef.current = null;
      swipeRef.current = null;
      return;
    }
    cancelLongPress();
    longPressStartRef.current = null;
    // Finger is leaving: the hold guard must release even when the ring owns
    // the release (its window listeners grade/dismiss independently).
    holdGuardRef.current?.release();
    holdGuardRef.current = null;
    // The ring handles its own release (WordStatusArc listens on the window).
    if (quickMenu) return;
    // BRK-01 drag-select activation (no-op for a plain tap — range cleared).
    if (selection.isDragging) {
      const start = dragStartCoordsRef.current;
      const moved = !!start && Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 6;
      if (moved) suppressClickRef.current = true;
      dragStartCoordsRef.current = null;
      dragAnchorElRef.current = null;
      selection.endDrag(moved);
    }
    const sw = swipeRef.current;
    swipeRef.current = null;
    if (sw?.active) {
      const dx = e.clientX - sw.startX;
      if (Math.abs(dx) >= 48) {
        // RTL books flip the swipe direction: swiping right goes to the next page.
        turnPage(isRtl ? (dx < 0 ? -1 : 1) : (dx < 0 ? 1 : -1));
      } else {
        // Armed but not committed — let the click through so a small drag on
        // a word still opens the annotation dialog.
        suppressClickRef.current = false;
      }
    }
  };

  // Hover: update tooltip state (delegated — the injected DOM has no React
  // handlers). The tooltip itself is delayed by the hover-intent timer so
  // sweeping across a line doesn't flicker it word-to-word.
  const handleMouseOver = (e: React.MouseEvent<HTMLDivElement>) => {
    if (copyModeRef.current) return;
    // Touch devices get the tap info card: a tap fires synthesized
    // mouseover/mouseenter events, and the desktop hover tooltip must not open
    // alongside the card. A real mouse move clears the flag again.
    if (lastPointerWasTouchRef.current || !canHover()) return;
    // Hover tooltip suppressed while a BRK-01 selection is active.
    if (selection.hasSelection) return;
    const span = wordFromEvent(e);
    if (span) {
      const word = wordFromSpan(span);
      const display = span.dataset.phrase ? word : (span.dataset.display || word);
      setHoveredWord(prev =>
        prev?.el === span ? prev : { word, display, el: span },
      );
      setHoverIntent(false);
      if (hoverIntentTimerRef.current !== null) {
        window.clearTimeout(hoverIntentTimerRef.current);
      }
      hoverIntentTimerRef.current = window.setTimeout(() => setHoverIntent(true), 120);
    } else if (!selection.isDragging) {
      // Do not clear during an active phrase drag: sweeping over the spaces
      // between words fires mouseover with a non-word target, which used to
      // reset the selected range mid-gesture.
      clearHover();
    }
  };

  // Keyboard: paged mode turns pages (←/→/Space/PageUp/PageDown, crossing
  // chapter boundaries); scrolled mode flips chapters. 1/2/3/k/i set the
  // hovered word's status in both modes.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAnnotationOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // Copy mode (P2-4): native selection owns the keyboard — Shift+Arrow
      // must extend the selection instead of turning pages/chapters.
      // Escape handling lives in separate capture effects and stays intact.
      if (copyModeRef.current) return;

      if (settings.readerMode === 'paged') {
        let dir: 1 | -1 | null = null;
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) dir = 1;
        else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) dir = -1;
        if (dir) {
          e.preventDefault();
          if (!e.repeat) turnPage(dir);
          return;
        }
      } else {
        if (e.key === 'ArrowRight') { goToChapter(chapterIndex + 1); return; }
        if (e.key === 'ArrowLeft') { goToChapter(chapterIndex - 1); return; }
      }

      if (!hoveredWord) return;
      const key = e.key.toLowerCase();
      let newStatus: LearningStatus | null = null;
      if (key === '1') newStatus = 'learning-1';
      else if (key === '2') newStatus = 'learning-2';
      else if (key === '3') newStatus = 'learning-3';
      else if (key === '4' || key === 'k') newStatus = 'known';
      else if (key === 'i') newStatus = 'ignore';

      if (newStatus) handleQuickStatus(hoveredWord.word, newStatus);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoveredWord, isAnnotationOpen, chapterIndex, chapters.length, settings.readerMode, pageCount, pageIndex]);

  if (!chapter) return null;

  const hoveredResolved = hoveredWord
    ? resolveRecognizedWord(vocabulary, hoveredWord.word, text.language, recognitionIndex)
    : undefined;
  const hoveredAnn = hoveredResolved?.entry;
  // Ignored words are opted out of learning — no hover tooltip for them.
  const hoverShown = hoveredAnn && hoveredAnn.status !== 'ignore'
    ? hoveredAnn
    : undefined;
  const mobileResolved = mobileInfo
    ? resolveRecognizedWord(vocabulary, mobileInfo.word, text.language, recognitionIndex)
    : undefined;
  const mobileAnnotation = mobileResolved?.entry;
  // Only read layout when the tooltip will actually render — a rect read on a
  // huge multicol sheet forces a full layout pass of the whole chapter, which
  // made hovering over unannotated words (the common case in a fresh book)
  // crawl. Same guard as the plain-text reader. Memoized + gated on the hover
  // intent so page turns / vocabulary saves / word-to-word sweeps don't re-read
  // it (each read is a full multicol layout pass in paged mode).
  const hoverRect = useMemo(() => {
    return hoveredWord && hoverIntent && hoverShown
      ? hoveredWord.el.getBoundingClientRect()
      : undefined;
  }, [hoveredWord, hoverIntent, hoverShown]);

  // Paged-mode geometry: the multicol columns sit inside the card's padding,
  // so their width (and the page-slide step) is the card width minus the inner
  // margin and the two 1px borders. Shared helper — must match measurePages.
  const pageW = isPaged ? pageInnerW(dims.w) : 0;

  const proseStyle = {
    fontSize: `${settings.fontSize}px`,
    lineHeight: settings.lineHeight,
    // text.fontFamily is already sanitized at extraction (quotes +
    // backslashes stripped) — safe to embed in the style string.
    fontFamily:
      settings.useBookFont && text.fontFamily
        ? `"${text.fontFamily}", serif`
        : 'serif',
  } as const;

  const contentHandlers = {
    onClick: handleClick,
    onPointerDown: handlePointerDown,
    onTouchStart: () => { lastPointerWasTouchRef.current = true; },
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerUp,
    onPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'touch') handlePointerUp(e);
    },
    onMouseOver: handleMouseOver,
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
      // Copy mode: never preventDefault — the native/Android context menu
      // owns right-click/long-press while selecting.
      if (copyModeRef.current) return;
      if (lastPointerWasTouchRef.current || (e.nativeEvent as PointerEvent).pointerType === 'touch') {
        e.preventDefault();
        return;
      }
      const span = wordFromEvent(e);
      if (span) {
        e.preventDefault();
        handleQuickStatus(wordFromSpan(span), 'known');
      }
    },
  };

  const positionLabel = isPaged
    ? t('reading.pageIndicator', {
        page: pageIndex + 1,
        total: Math.max(pageCount, 1),
        chapter: chapterIndex + 1,
        chapters: chapters.length,
      })
    : t('reading.chapterIndicator', { chapter: chapterIndex + 1, total: chapters.length });

  // Chapter contents (TOC) — rendered in the header on other platforms and
  // in the Android bottom navigation, so the chapter heading itself only
  // appears once, inside the prose at the chapter start.
  const tocPopover = (
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="gap-2 shrink-0">
              <List className="h-4 w-4" />
              <span className="hidden sm:inline">{t('reading.chapters')}</span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 p-1 overflow-hidden">
            {/* The viewport is the scroll container — it needs the max-height
                itself, otherwise its height stays content-driven (100% of an
                auto-height parent) and the lower list items paint past the
                popup's solid background (the "transparent" nav bug). Solid bg
                + clipping on the root as belt-and-suspenders. */}
            <ScrollArea className="max-h-[50vh] overflow-hidden bg-popover [&_[data-slot=scroll-area-viewport]]:max-h-[50vh]">
              <div className="p-1">
                {chapters.map((c, i) => (
                  <button
                    key={c.id}
                    className={cn(
                      "w-full flex items-center gap-2 text-left px-3 py-2 rounded-xl text-sm transition-colors",
                      i === chapterIndex
                        ? "bg-primary/10 text-primary-text font-medium"
                        : "hover:bg-muted",
                    )}
                    onClick={() => goToChapter(i)}
                  >
                    <span className="text-[10px] font-mono text-muted-foreground w-6 shrink-0">
                      {i + 1}
                    </span>
                    <span className="truncate" dir={isNativeAndroid && isRtl ? 'auto' : undefined}>{c.title}</span>
                  </button>
                ))}
              </div>
            </ScrollArea>
          </PopoverContent>
        </Popover>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* No chapter header row on any platform: the heading lives in the
          prose at the chapter start (once, injected above), and TOC/Search
          live in the tap-to-toggle bottom navigation below. */}

      {isPaged ? (
        /* Paged mode: the chapter flows into fixed-height columns (one per
           page); navigating translates the sheet horizontally. */
        <div
          ref={viewportRef}
          className="flex-1 min-h-0 overflow-hidden relative"
          // Copy mode: let the browser own the gesture (native selection);
          // never 'none'. Normal mode keeps pan-y for page swipes.
          style={{ touchAction: copyMode ? 'auto' : 'pan-y' }}
          {...contentHandlers}
        >
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            {dims.w > 0 && dims.h > 0 && (
              <div
                data-slot="reader-page"
                // No card on any platform — the page is the screen; TS padding
                // (inline style) still drives the measurement exactly.
                className="relative overflow-hidden"
                style={{ width: dims.w, height: dims.h, padding: pagePadding(dims.w), marginTop: dims.t ? dims.t : undefined }}
              >
                <div
                  ref={sheetRef}
                  dir={isRtl ? 'rtl' : undefined}
                  lang={text.language}
                  className={cn('reader-prose android-reader-prose', copyMode && 'copy-mode-selectable')}
                  // Only the sheet's OWN transition (the page-slide transform)
                  // clears the hover — transitionend BUBBLES from every
                  // descendant, and the word spans' 0.15s hover background
                  // transition would otherwise wipe the tooltip ~150ms after
                  // hovering a word (target = the span, not the sheet).
                  onTransitionEnd={(e) => {
                    if (e.target === e.currentTarget) setHoveredWord(null);
                  }}
                  style={{
                    ...proseStyle,
                    // Definite width (NOT max-content): with width:max-content
                    // the multicol sizes columns from the content's intrinsic
                    // (max-content) width — a wide image or a long sentence
                    // makes EVERY column wider than pageW, so page turns
                    // (which step by pageW + PAGE_GAP) drift right with each
                    // turn. A definite width pins columns to exactly pageW;
                    // overflow is clipped by the card.
                    width: '100%',
                    height: '100%',
                    columnWidth: `${pageW}px`,
                    columnGap: `${PAGE_GAP}px`,
                    columnFill: 'auto',
                    // RTL multicol fills columns right-to-left, so the sheet
                    // advances in the OPPOSITE translate direction.
                    transform: `translateX(${(isRtl ? pageIndex : -pageIndex) * (pageW + PAGE_GAP)}px)`,
                    transition: animatePages
                      ? 'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1)'
                      : 'none',
                    willChange: 'transform',
                    // Column width, exposed so `.reader-prose img` can clamp to
                    // it (see index.css) — keeps wide images inside their
                    // column instead of bleeding over the next page's text.
                    '--briklet-col-w': `${pageW}px`,
                  } as React.CSSProperties}
                  dangerouslySetInnerHTML={sheetHtml}
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Scrolled mode (original reader) */
        <div
          ref={scrollRef}
          data-slot="reader-scroll"
          className="flex-1 overflow-auto px-0 pb-32"
          onClick={handleScrollSurfaceClick}
          onPointerDownCapture={() => {
            // Fresh interaction on the surface (incl. gutters, where the
            // prose pointer handler never fires): clear any stale click
            // suppression so this tap is judged on its own (as the flat
            // reader's scroll surface does).
            suppressClickRef.current = false;
          }}
          onTouchStart={() => { lastPointerWasTouchRef.current = true; }}
          onScroll={() => {
            setQuickMenu(null);
            setMobileInfo(null);
            clearHover();
            // Scrolled reader: scrolling clears the BRK-01 selection.
            selection.clearForScroll();
            progressDirtyRef.current = true;
            // Fresh scrollTop for the detached-DOM fallback (anchor catches
            // up on the debounce); see ReadingView's flat onScroll.
            if (scrollRef.current) {
              lastScrollPosRef.current = { scrollTop: scrollRef.current.scrollTop, anchor: lastScrollPosRef.current?.anchor };
            }
            if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
            scrollTimerRef.current = window.setTimeout(() => {
              const pos = scrollPosition();
              if (!pos) return;
              saveScrolledIfMoved(pos, true);
            }, 400);
          }}
        >
          <div
            ref={contentRef}
            data-slot="reader-content"
            dir={isRtl ? 'rtl' : undefined}
            lang={text.language}
            className={cn('max-w-3xl mx-auto reader-prose android-reader-prose', copyMode && 'copy-mode-selectable')}
            style={proseStyle}
            {...contentHandlers}
            dangerouslySetInnerHTML={sheetHtml}
          />
        </div>
      )}

      {/* Info card — desktop hover tooltip and the same card on touch taps.
          Stable key: moving between adjacent words updates the card in place
          instead of re-running the enter/exit fade for every word. */}
      <AnimatePresence>
        {hoveredWord && hoverIntent && hoverShown && hoverRect && (
          <WordInfoPopup
            key="chapter-reader-tooltip"
            annotation={hoverShown}
            vocabulary={vocabulary}
            anchor={hoverRect}
            encounteredWord={hoveredResolved?.viaForm ? hoveredWord.word : undefined}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {mobileInfo && mobileAnnotation && (
          <WordInfoPopup
            key="chapter-reader-info"
            interactive
            annotation={mobileAnnotation}
            vocabulary={vocabulary}
            anchor={mobileInfo.anchor}
            encounteredWord={mobileResolved?.viaForm ? mobileInfo.word : undefined}
            onActivate={() => {
              const word = mobileInfo.word;
              setMobileInfo(null);
              setSelectedWord(word);
              setAnnotationExpressionMode(false);
              setAutoTranslateOnOpen(false);
              setIsAnnotationOpen(true);
            }}
            onAskBrikky={onAskBrikky ? () => {
              const excerpt = occurrenceContext;
              setMobileInfo(null);
              onAskBrikky(excerpt || undefined);
            } : undefined}
            onDismiss={() => setMobileInfo(null)}
          />
        )}
      </AnimatePresence>

      <WordStatusArc
        anchor={quickMenu?.anchor ?? null}
        highlightRects={quickMenu?.highlightRects}
        pressPoint={quickMenu?.pressPoint}
        word={quickMenu?.display ?? ''}
        currentStatus={quickMenu
          ? resolveRecognizedWord(vocabulary, quickMenu.word, text.language, recognitionIndex)?.entry.status
          : undefined}
        onSelect={(status) => {
          if (!quickMenu) return;
          handleQuickStatus(quickMenu.word, status);
          setQuickMenu(null);
          // Hold-drag grading discards the selection seed (D1).
          selection.clearSelection();
        }}
        onClose={(reason) => {
          setQuickMenu(null);
          // Release without a chip keeps the seed as the active selection;
          // backdrop/Escape dismiss clears it.
          if (reason === 'release') selection.activateSeed();
          else selection.clearSelection();
        }}
      />

      {/* Bottom navigation (all platforms): a quiet position indicator while
          reading; with the toolbar on it gains prev/next, contents, search
          and a position seek (pages in paged mode, chapters in scrolled
          mode). */}
      {chromeOpen ? (
        <div data-slot="reader-chrome-bottom" dir={isRtl ? 'rtl' : undefined} className="reader-bottom-safe fixed inset-x-0 z-30 rounded-control border border-hairline bg-background px-3 py-2 brick-shadow">
          {selection.twoTapActive && (
            <div
              data-slot="reader-touch-select-hint"
              role="status"
              aria-live="polite"
              className="mb-2 flex items-center gap-2 rounded-control bg-muted/60 px-2 py-1.5"
            >
              <TextSelect className="h-4 w-4 shrink-0 text-primary-text" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-xs font-medium leading-tight">
                {t(selection.twoTapStage === 'end' ? 'reading.selectPassageEnd' : 'reading.selectPassageStart')}
              </span>
              <Button variant="ghost" size="sm" className="min-h-9 shrink-0" onClick={selection.clearSelection}>
                {t('common.cancel')}
              </Button>
            </div>
          )}
          {searchOpen ? (
            <ReaderSearch
              query={searchQuery}
              onQueryChange={(q) => {
                setSearchQuery(q);
                setSearchActive(0);
              }}
              matchCount={searchMatches.length}
              activeIndex={searchActive + 1}
              onPrev={() => stepSearch(-1)}
              onNext={() => stepSearch(1)}
              onClose={closeSearch}
            />
          ) : (
            <>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isPaged ? isFirst && pageIndex <= 0 : isFirst}
                  onClick={() => (isPaged ? turnPage(-1) : goToChapter(chapterIndex - 1))}
                  className="gap-1"
                  aria-label={t('common.prev')}
                >
                  {isRtl ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
                </Button>
                <span className="min-w-0 flex-1 text-center text-xs font-medium leading-tight text-muted-foreground">
                  <bdi>{positionLabel}</bdi>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={isPaged ? isLast && pageIndex >= Math.max(pageCount - 1, 0) : isLast}
                  onClick={() => (isPaged ? turnPage(1) : goToChapter(chapterIndex + 1))}
                  className="gap-1"
                  aria-label={t('common.next')}
                >
                  {isRtl ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                </Button>
                {tocPopover}
                <Button
                  variant={selection.twoTapActive ? 'default' : 'ghost'}
                  size="icon"
                  onClick={toggleTouchSelectMode}
                  aria-label={t('reading.selectPassageAria')}
                  aria-pressed={selection.twoTapActive}
                >
                  <TextSelect className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => setSearchOpen(true)}
                  aria-label={t('reading.searchInTextAria')}
                >
                  <Search className="h-4 w-4" />
                </Button>
              </div>
              <Slider
                // RTL (Android): the container's dir=rtl above mirrors the
                // whole bar, and the slider primitive lays its axis out in
                // that direction itself (verified in Chromium: value 0 puts
                // the thumb at the right end), so values stay logical —
                // inverting them here would double-flip the thumb.
                value={[isPaged ? pageIndex : chapterIndex]}
                min={0}
                max={isPaged ? Math.max(pageCount - 1, 0) : Math.max(chapters.length - 1, 0)}
                step={1}
                aria-label={t('reading.positionAria')}
                onValueChange={(val) => {
                  const v = Array.isArray(val) ? val[0] : val;
                  if (isPaged) {
                    const next = clamp(v, 0, Math.max(pageCount - 1, 0));
                    setPageIndex(next);
                    clearHover();
                    setQuickMenu(null);
                    setMobileInfo(null);
                    progressDirtyRef.current = true;
                    if (progressSaveAllowed(true)) {
                      onProgressRef.current?.(chapterIndexRef.current, 0, next, undefined, {
                        totalChars: bookTotalChars,
                        userNavigated: true,
                        canAutoComplete: chapters.length > 1 || pageCountRef.current > 1,
                      });
                    }
                  } else {
                    goToChapter(v);
                  }
                }}
              />
            </>
          )}
        </div>
      ) : (
        <div data-slot="reader-position" className="reader-bottom-safe pointer-events-none fixed inset-x-0 z-30 rounded-full bg-background/50 px-2.5 py-1 text-center text-[11px] font-medium text-muted-foreground whitespace-nowrap">
          <bdi>{positionLabel}</bdi>
        </div>
      )}

      {/* BRK-01 selection handles + action bar (chaptered surface) */}
      {selection.selectionUI}

      {/* Annotation dialog */}
      <WordAnnotationDialog
        open={isAnnotationOpen}
        onOpenChange={(open) => {
          setIsAnnotationOpen(open);
          if (!open) setAutoTranslateOnOpen(false);
        }}
        word={selectedWord}
        langConfig={langConfig}
        vocabulary={vocabulary}
        language={text.language}
        contextLabel={t('reading.fromCurrentText')}
        sourceTextId={text.id}
        occurrenceContext={occurrenceContext}
        texts={contextTexts}
        autoTranslateOnOpen={autoTranslateOnOpen}
        expressionMode={annotationExpressionMode}
        focusField={annotationFocus}
        onSaved={({ updated }) => {
          addToast(t(updated ? 'toasts.expressionUpdated' : 'toasts.expressionSaved'));
          selection.clearSelection();
        }}
        onSave={(word, annotation) => onSaveWord(word, text.language, annotation)}
      />

      {/* Native-selection action bar (copy mode): Copy / Annotate / Create
          cards / Ask Brikky for the current native selection. Non-blocking:
          it floats beside the selection and never prevents the browser's
          own handles or context menu. */}
      {copyMode && nativeSelection && (
        <div
          role="toolbar"
          aria-label={t('reading.selectionActionsAria')}
          data-slot="reader-native-selection-actions"
          className="fixed z-[100] flex items-center gap-1 rounded-lg border border-hairline bg-background p-1 shadow-xl"
          style={{
            left: Math.max(8, Math.min(nativeSelection.rect.left, window.innerWidth - 280)),
            top: Math.max(8, nativeSelection.rect.top - 56),
          }}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8"
            aria-label={t('reading.copySelectedAria')}
            onClick={() => {
              void navigator.clipboard?.writeText(nativeSelection.text).catch(() => undefined);
              clearNativeSelection();
            }}
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            className="h-8 w-8"
            aria-label={t('reading.annotateSelectedAria')}
            onClick={() => {
              // BRK-01: multi-word Copy Mode passages open expression mode;
              // a single word keeps the single-word dialog (mirrors flat).
              const normalizedCopy = normalizeExpressionForSave(nativeSelection.text);
              const multiWord = normalizedCopy.includes(' ');
              setCopyModeActive(false);
              setOccurrenceContext(undefined);
              setSelectedWord(multiWord ? normalizedCopy : nativeSelection.text.trim());
              setAnnotationExpressionMode(multiWord);
              setAnnotationFocus('expression');
              setAutoTranslateOnOpen(false);
              setIsAnnotationOpen(true);
            }}
          >
            <Scissors className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8"
            aria-label={t('reading.createCardsAria')}
            onClick={() => {
              setCardsSelection({
                text: nativeSelection.text,
                language: text.language,
                textId: text.id,
                textTitle: text.title,
                chapterIndex: chapterIndexRef.current,
                chapterTitle: chapters[chapterIndexRef.current]?.title,
              });
              setCopyModeActive(false);
              setCardsOpen(true);
            }}
          >
            <Sparkles className="h-4 w-4" />
          </Button>
          {onAskBrikky && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-8 w-8"
              aria-label={`${chatText(settings.uiLocale, 'askAboutReading')}: ${text.title}`}
              onClick={() => {
                const selected = nativeSelection.text.slice(0, 700);
                setCopyModeActive(false);
                onAskBrikky(selected);
              }}
            >
              <MessageCircle className="h-4 w-4" />
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-8 w-8"
            aria-label={t('reading.dismissAria')}
            onClick={clearNativeSelection}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      <AiCardsDialog
        open={cardsOpen}
        onOpenChange={setCardsOpen}
        onConfigureAi={onConfigureAi}
        selection={cardsSelection}
      />
    </div>
  );
}

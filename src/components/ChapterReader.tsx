import React, { useMemo, useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'motion/react';
import { ChevronLeft, ChevronRight, List, Search } from 'lucide-react';
import { Button } from './ui/button';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { ScrollArea } from './ui/scroll-area';
import { cn } from '../lib/utils';
import { sanitizeHtml } from '../lib/sanitize';
import { chapterPlainText, wrapWordsInHtml } from '../lib/chapterHtml';
import { statusColorsReading } from '../lib/status';
import { applyPhraseMarks, isPhrase } from '../lib/phrases';
import { isRtlLanguage } from '../lib/rtl';
import { canHover } from '../lib/pointer';
import { findMatches, spansFromText, type SearchMatch } from '../lib/search';
import ReaderSearch from './ReaderSearch';
import ChatButton from './ChatButton';
import type {
  AppSettings,
  BookChapter,
  LanguageConfig,
  LearningStatus,
  TextContent,
  WordAnnotation,
} from '../types';
import WordAnnotationDialog from './WordAnnotationDialog';
import { useWordTap } from './useWordTap';
import WordStatusArc, { type StatusArcAnchor } from './WordStatusArc';
import WordInfoPopup, { type WordInfoAnchor } from './WordInfoPopup';
import { elementAtTextOffset, firstVisibleWordElement, scrollElementToTop, textOffsetOf } from '../lib/readingAnchor';

interface ChapterReaderProps {
  text: TextContent;
  chapters: BookChapter[];
  vocabulary: Record<string, WordAnnotation>;
  langConfig?: LanguageConfig;
  settings: Pick<AppSettings, 'fontSize' | 'lineHeight' | 'useBookFont' | 'readerMode' | 'doubleTapAction'>;
  initialChapterIndex?: number; // resume position
  initialScrollTop?: number;    // resume position (scrolled mode: pixels within the chapter)
  initialAnchor?: number;       // resume position (scrolled mode: stable character offset)
  initialPageIndex?: number;    // resume position (paged mode: page within the chapter)
  onProgress?: (chapterIndex: number, scrollTop: number, pageIndex?: number, anchor?: number) => void;
  onSaveWord: (word: string, language: string, annotation: Partial<WordAnnotation>) => void;
  /** Opens AI settings; wired by the same prop ReadingView already receives. */
  onConfigureAi?: () => void;
}

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

/** Horizontal gap between pages (CSS multicol column-gap, px). */
const PAGE_GAP = 40;

/** Inner margin between the paged page's border and its text (px). */
const PAGE_PADDING = 28;
const pagePadding = (w: number) => w > 0 && w < 480 ? 16 : PAGE_PADDING;

/** Inner width of a paged page: card width minus its padding and the two 1px
    borders (box-sizing: border-box) — the multicol column width. Shared by the
    pageCount measurement and the column/transform math so they can't drift. */
const pageInnerW = (w: number) => Math.max(1, w - pagePadding(w) * 2 - 2);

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
  onConfigureAi,
}: ChapterReaderProps) {
  const { t } = useTranslation();
  const isPaged = settings.readerMode === 'paged';
  // RTL-script languages (Persian, Arabic, …) flow right-to-left; paged mode
  // also flips page advance direction (columns fill right-to-left).
  const isRtl = isRtlLanguage(text.language);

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
  const [isAnnotationOpen, setIsAnnotationOpen] = useState(false);
  // Set by the 'ai-translate' double-tap action: the dialog opens already
  // translating, instead of sending the user to a dictionary.
  const [autoTranslateOnOpen, setAutoTranslateOnOpen] = useState(false);
  const [quickMenu, setQuickMenu] = useState<{ word: string; display: string; anchor: StatusArcAnchor } | null>(null);
  // Touch has no hover: tapping an annotated word opens the compact info card
  // the desktop gets on hover; the card is tapped again to open the editor.
  const [mobileInfo, setMobileInfo] = useState<{ word: string; anchor: WordInfoAnchor } | null>(null);
  const lastTapAnchorRef = useRef<WordInfoAnchor | null>(null);

  // Paged-mode state: current page + measured page count + page dimensions.
  const [pageIndex, setPageIndex] = useState(() => Math.max(0, initialPageIndex ?? 0));
  const [pageCount, setPageCount] = useState(0);
  const [dims, setDims] = useState({ w: 0, h: 0 });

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
  const suppressClickRef = useRef(false);
  const lastPointerWasTouchRef = useRef(false);
  const swipeRef = useRef<{ startX: number; startY: number; active: boolean } | null>(null);
  const pendingPageRef = useRef<'last' | null>(null);
  const resumeAppliedRef = useRef(false);
  // Drag-select (mouse/pen): drag across a contiguous word range to annotate it
  // as a multi-word phrase. In paged mode a drag that STARTS ON A WORD selects
  // instead of swiping pages (page turns still work from the gutters/tap zones
  // and the bottom pill). Touch keeps the long-press quick-status menu.
  const domSpansRef = useRef<HTMLElement[]>([]);
  const spanOrdinalRef = useRef<Map<HTMLElement, number> | null>(null);
  const dragAnchorOrdinalRef = useRef<number | null>(null);
  const dragStartCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const selectionRangeRef = useRef<{ lo: number; hi: number } | null>(null);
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

  // Last position reported by the scroll debounce, used when the unmount save
  // runs after the DOM is gone (refs then report no layout, so measuring would
  // produce a bogus "end of chapter" anchor instead of the real position).
  const lastScrollPosRef = useRef<{ scrollTop: number; anchor?: number } | null>(null);

  /** The position to persist right now: measured while the reader is attached,
      otherwise the last debounced reading. */
  const scrollPosition = (): { scrollTop: number; anchor?: number } | null => {
    const scroller = scrollRef.current;
    const container = contentRef.current;
    if (!scroller || !container || !scroller.isConnected) return lastScrollPosRef.current;
    return { scrollTop: scroller.scrollTop, anchor: scrollAnchor() };
  };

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
    dragAnchorOrdinalRef.current = null;
    dragStartCoordsRef.current = null;
    spanOrdinalRef.current = null;
    domSpansRef.current = [];
    applySelection(0, null);
  };

  const chapter = chapters[Math.min(chapterIndex, chapters.length - 1)];
  const isFirst = chapterIndex === 0;
  const isLast = chapterIndex >= chapters.length - 1;

  // Sanitize (untrusted book HTML) then wrap words — memoized per chapter.
  const wrappedHtml = useMemo(() => {
    if (!chapter) return '';
    return wrapWordsInHtml(sanitizeHtml(chapter.html));
  }, [chapter]);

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
    // annotation; otherwise its own single-word annotation (or unannotated).
    const colorSpan = (span: HTMLElement) => {
      const word = wordFromSpan(span);
      applyClass(span, vocabulary[`${word}_${text.language}`], !!span.dataset.phrase);
    };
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
    // Vocabulary diff: re-class only the words whose status changed (+ any
    // span whose phrase membership changed).
    const prev = prevVocabRef.current;
    prevVocabRef.current = vocabulary;
    const changed = new Set<string>();
    for (const key of Object.keys(vocabulary)) {
      if (prev[key]?.status !== vocabulary[key]?.status) changed.add(key);
    }
    for (const key of Object.keys(prev)) {
      if (!vocabulary[key]) changed.add(key); // word deleted — revert to unannotated
    }
    if (changed.size === 0) return;
    // Phrase membership may have changed (a phrase was added/removed) —
    // re-color exactly the spans affected.
    for (const span of applyPhraseMarks(container, vocabulary, text.language)) colorSpan(span);
    const langSuffix = `_${text.language}`;
    for (const key of changed) {
      // Key format: `${word.toLowerCase()}_${language}` — words are letters
      // only, so the suffix split is unambiguous. CSS.escape defensively in
      // case a custom language id or word ever contains a selector metachar.
      const word = key.slice(0, -langSuffix.length);
      const ann = vocabulary[key];
      if (isPhrase(word)) {
        // A phrase annotation changed — re-color every span of the run.
        container.querySelectorAll<HTMLElement>(`span[data-phrase="${CSS.escape(word)}"]`)
          .forEach(span => applyClass(span, ann, true));
      } else {
        container.querySelectorAll<HTMLElement>(`span[data-word="${CSS.escape(word)}"]`)
          .forEach(span => {
            if (span.dataset.phrase) return; // part of a phrase — phrase color wins
            applyClass(span, ann, false);
          });
      }
    }
  }, [wrappedHtml, vocabulary, text.language, settings.readerMode, dims]);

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
    if (!resumeAppliedRef.current) {
      resumeAppliedRef.current = true;
      setPageIndex(clamp(initialPageIndex ?? 0, 0, count - 1));
    }
    if (pendingPageRef.current === 'last') {
      pendingPageRef.current = null;
      setPageIndex(count - 1);
    }
    setPageIndex(prev => clamp(prev, 0, count - 1));
  }, [settings.readerMode, dims, initialPageIndex]);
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
      const hPad = Math.max(16, Math.min(48, Math.floor(rect.width * 0.06)));
      setDims({
        w: Math.max(200, Math.floor(rect.width) - hPad * 2),
        h: Math.max(200, Math.floor(rect.height) - 56),
      });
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
        return;
      }
    }
    if (initialScrollTop) el.scrollTop = initialScrollTop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wrappedHtml]);

  // Report the final position when leaving (safety net for positions that
  // weren't saved yet — page turns and scrolls save as they happen). Skipped
  // unless the user actually navigated, so opening a book can't overwrite its
  // saved resume position.
  useEffect(() => {
    return () => {
      if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
      if (!progressDirtyRef.current) return;
      if (readerModeRef.current === 'paged') {
        onProgressRef.current?.(chapterIndexRef.current, 0, pageIndexRef.current);
      } else {
        const pos = scrollPosition();
        if (pos) onProgressRef.current?.(chapterIndexRef.current, pos.scrollTop, undefined, pos.anchor);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Clean up long-press + hover-intent timers on unmount.
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (hoverIntentTimerRef.current !== null) window.clearTimeout(hoverIntentTimerRef.current);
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
    if (settings.readerMode === 'paged') {
      onProgressRef.current?.(idx, 0, 0);
    } else {
      scrollRef.current?.scrollTo({ top: 0 });
      onProgressRef.current?.(idx, 0);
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
      onProgressRef.current?.(chapterIndexRef.current, 0, next);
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
    return chapters.map(ch => {
      const doc = new DOMParser().parseFromString(sanitizeHtml(ch.html), 'text/html');
      return spansFromText(doc.body?.textContent ?? '');
    });
  }, [chapters]);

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
          const page = clamp(Math.floor(el.offsetLeft / (innerW + PAGE_GAP)), 0, Math.max(pageCount - 1, 0));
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
    onSaveWord(word, text.language, { status });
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
    const annotation = vocabulary[`${word}_${text.language}`];
    if (isTouch && annotation && annotation.status !== 'ignore' && lastTapAnchorRef.current) {
      setMobileInfo({ word, anchor: lastTapAnchorRef.current });
      return;
    }
    setMobileInfo(null);
    setSelectedWord(word);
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

  // --- Drag-select → phrase (mouse/pen; the injected DOM spans carry data-word) ---

  const getSpans = (): HTMLElement[] => {
    const container = contentRef.current ?? sheetRef.current;
    return container ? Array.from(container.querySelectorAll<HTMLElement>('span[data-word]')) : [];
  };

  // Highlight the span range [lo..hi] (imperative class toggles — the injected
  // DOM has no React reconciliation). Only touches the union of the old and
  // new ranges.
  const applySelection = (lo: number, hi: number | null) => {
    const prev = selectionRangeRef.current;
    selectionRangeRef.current = hi === null ? null : { lo, hi };
    const spans = getSpans();
    const from = hi === null ? (prev?.lo ?? 0) : Math.min(lo, prev?.lo ?? lo);
    const to = hi === null ? (prev?.hi ?? -1) : Math.max(hi, prev?.hi ?? hi);
    for (let i = Math.max(0, from); i <= to && i < spans.length; i++) {
      spans[i].classList.toggle('reader-word-selected', hi !== null && i >= lo && i <= hi);
    }
  };

  const commitSelection = () => {
    const range = selectionRangeRef.current;
    dragAnchorOrdinalRef.current = null;
    dragStartCoordsRef.current = null;
    spanOrdinalRef.current = null;
    domSpansRef.current = [];
    applySelection(0, null);
    if (!range) return;
    const spans = getSpans();
    const words: string[] = [];
    for (let i = range.lo; i <= range.hi; i++) {
      const text = spans[i]?.textContent?.trim();
      if (text) words.push(text);
    }
    if (words.length >= 2) {
      suppressClickRef.current = true; // swallow the click that follows the drag
      handleWordClick(words.join(' '));
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const span = wordFromEvent(e);
    if (span) {
      // Capture the word's box now (the tap may be deferred for the double-tap
      // window) so the info popup can anchor to it.
      const rect = span.getBoundingClientRect();
      lastTapAnchorRef.current = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      handleWordTap(
        wordFromSpan(span),
        lastPointerWasTouchRef.current || window.matchMedia('(pointer: coarse)').matches,
      );
      return;
    }        // Paged mode: tap zones on the page gutters (Kindle-style page turn).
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerWasTouchRef.current = e.pointerType === 'touch';
    const span = wordFromEvent(e);
    // Mouse/pen drags that START ON A WORD select a phrase range; page swipes
    // (paged mode) remain for drags starting on the page background — and for
    // touch (which keeps the long-press quick-status menu).
    const isSelecting = !!span && (e.pointerType === 'mouse' || e.pointerType === 'pen');
    swipeRef.current = settings.readerMode === 'paged' && !isSelecting
      ? { startX: e.clientX, startY: e.clientY, active: false }
      : null;
    if (settings.readerMode !== 'paged' && !span) return;
    cancelLongPress();
    // Reset the suppression flag at the start of a fresh interaction so a
    // swipe/long-press/drag-select can't swallow the user's next tap.
    suppressClickRef.current = false;
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    if (isSelecting) {
      domSpansRef.current = getSpans();
      spanOrdinalRef.current = new Map(domSpansRef.current.map((s, i) => [s, i]));
      const ordinal = spanOrdinalRef.current.get(span);
      if (ordinal !== undefined) {
        dragAnchorOrdinalRef.current = ordinal;
        dragStartCoordsRef.current = { x: e.clientX, y: e.clientY };
      }
    }
    if (!span) return;
    const word = wordFromSpan(span);
    // Show the phrase (saved case) or the word in its original display case.
    const display = span.dataset.phrase ? word : (span.dataset.display || word);
    longPressTimerRef.current = window.setTimeout(() => {
      const rect = span.getBoundingClientRect();
      setMobileInfo(null);
      setQuickMenu({
        word,
        display,
        anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      });
      suppressClickRef.current = true;
    }, 450);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // A real mouse move (touch compat events do not produce pointermove)
    // re-enables hover on hybrid touch+mouse devices.
    if (e.pointerType !== 'touch') lastPointerWasTouchRef.current = false;
    // While the status ring is open the SAME finger owns the gesture: it drags
    // toward a status chip, so no page turn and no phrase selection may fire.
    if (quickMenu) return;
    const start = longPressStartRef.current;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      longPressStartRef.current = null;
      cancelLongPress();
    }
    // Phrase drag-select tracking (mouse/pen).
    if (dragAnchorOrdinalRef.current !== null && dragStartCoordsRef.current) {
      if (Math.hypot(e.clientX - dragStartCoordsRef.current.x, e.clientY - dragStartCoordsRef.current.y) >= 6) {
        const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const el = under?.closest?.('span[data-word]') as HTMLElement | null;
        const ordinal = el ? (spanOrdinalRef.current?.get(el) ?? null) : null;
        if (ordinal !== null) {
          const anchor = dragAnchorOrdinalRef.current;
          applySelection(Math.min(anchor, ordinal), Math.max(anchor, ordinal));
        }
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
    cancelLongPress();
    longPressStartRef.current = null;
    // The ring handles its own release (WordStatusArc listens on the window).
    if (quickMenu) return;
    // Phrase drag-select commit (no-op for a plain tap — no range formed).
    if (dragAnchorOrdinalRef.current !== null) commitSelection();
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
    // Touch devices get the tap info card: a tap fires synthesized
    // mouseover/mouseenter events, and the desktop hover tooltip must not open
    // alongside the card. A real mouse move clears the flag again.
    if (lastPointerWasTouchRef.current || !canHover()) return;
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
    } else {
      clearHover();
    }
  };

  // Keyboard: paged mode turns pages (←/→/Space/PageUp/PageDown, crossing
  // chapter boundaries); scrolled mode flips chapters. 1/2/3/k/i set the
  // hovered word's status in both modes.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAnnotationOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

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

  const hoveredAnn = hoveredWord
    ? vocabulary[`${hoveredWord.word}_${text.language}`]
    : undefined;
  // Ignored words are opted out of learning — no hover tooltip for them.
  const hoverShown = hoveredAnn && hoveredAnn.status !== 'ignore'
    ? hoveredAnn
    : undefined;
  const mobileAnnotation = mobileInfo
    ? vocabulary[`${mobileInfo.word}_${text.language}`]
    : undefined;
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
    onPointerLeave: handlePointerUp,
    onMouseOver: handleMouseOver,
    onContextMenu: (e: React.MouseEvent<HTMLDivElement>) => {
      const span = wordFromEvent(e);
      if (span) {
        e.preventDefault();
        handleQuickStatus(wordFromSpan(span), 'known');
      }
    },
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Chapter header: title + TOC */}
      <div className="shrink-0 px-3 sm:px-6 md:px-12 lg:px-16 pt-4 sm:pt-8 pb-3 flex items-center justify-between gap-2 sm:gap-4">
        <h4 className="min-w-0 truncate text-base font-semibold tracking-tight-apple sm:text-xl md:text-2xl">
          {chapter.title}
        </h4>
        <div className="flex items-center gap-2 shrink-0">
          <ChatButton inline currentTextId={text.id} onConfigure={onConfigureAi} />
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
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSearchOpen(true)}
              aria-label={t('reading.searchInTextAria')}
            >
              <Search className="h-4 w-4" />
            </Button>
          )}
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
                        ? "bg-primary/10 text-primary font-medium"
                        : "hover:bg-muted",
                    )}
                    onClick={() => goToChapter(i)}
                  >
                    <span className="text-[10px] font-mono text-muted-foreground w-6 shrink-0">
                      {i + 1}
                    </span>
                    <span className="truncate">{c.title}</span>
                  </button>
                ))}
              </div>
            </ScrollArea>
          </PopoverContent>
        </Popover>
        </div>
      </div>

      {isPaged ? (
        /* Paged mode: the chapter flows into fixed-height columns (one per
           page); navigating translates the sheet horizontally. */
        <div
          ref={viewportRef}
          className="flex-1 min-h-0 overflow-hidden relative"
          style={{ touchAction: 'pan-y' }}
          {...contentHandlers}
        >
          <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
            {dims.w > 0 && dims.h > 0 && (
              <div
                className="relative overflow-hidden bg-card rounded-2xl sm:rounded-3xl border border-hairline shadow-sm"
                style={{ width: dims.w, height: dims.h, padding: pagePadding(dims.w) }}
              >
                <div
                  ref={sheetRef}
                  dir={isRtl ? 'rtl' : undefined}
                  className="reader-prose"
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
          className="flex-1 overflow-auto px-3 sm:px-6 md:px-12 lg:px-16 pb-32"
          onScroll={() => {
            setQuickMenu(null);
            setMobileInfo(null);
            clearHover();
            progressDirtyRef.current = true;
            if (scrollTimerRef.current !== null) window.clearTimeout(scrollTimerRef.current);
            scrollTimerRef.current = window.setTimeout(() => {
              const pos = scrollPosition();
              if (!pos) return;
              lastScrollPosRef.current = pos;
              onProgressRef.current?.(chapterIndexRef.current, pos.scrollTop, undefined, pos.anchor);
            }, 400);
          }}
        >
          <div
            ref={contentRef}
            data-slot="reader-content"
            dir={isRtl ? 'rtl' : undefined}
            className="max-w-3xl mx-auto bg-card p-5 sm:p-8 md:p-12 rounded-2xl sm:rounded-3xl border border-hairline shadow-sm reader-prose"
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
            onActivate={() => {
              const word = mobileInfo.word;
              setMobileInfo(null);
              setSelectedWord(word);
              setIsAnnotationOpen(true);
            }}
            onDismiss={() => setMobileInfo(null)}
          />
        )}
      </AnimatePresence>

      <WordStatusArc
        anchor={quickMenu?.anchor ?? null}
        word={quickMenu?.display ?? ''}
        currentStatus={quickMenu
          ? vocabulary[`${quickMenu.word.toLowerCase()}_${text.language}`]?.status
          : undefined}
        onSelect={(status) => {
          if (!quickMenu) return;
          handleQuickStatus(quickMenu.word, status);
          setQuickMenu(null);
        }}
        onClose={() => setQuickMenu(null)}
      />

      {/* Prev / Next nav (pages in paged mode, chapters in scrolled mode) */}
      <div className="reader-bottom-safe fixed left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 bg-background border border-hairline rounded-control px-2 py-1.5 brick-shadow">
        <Button
          variant="ghost"
          size="sm"
          disabled={isPaged ? isFirst && pageIndex <= 0 : isFirst}
          onClick={() => (isPaged ? turnPage(-1) : goToChapter(chapterIndex - 1))}
          className="gap-1"
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">{t('common.prev')}</span>
        </Button>
        <span className="text-xs font-medium text-muted-foreground px-2 whitespace-nowrap">
          {isPaged
            ? t('reading.pageIndicator', {
                page: pageIndex + 1,
                total: Math.max(pageCount, 1),
                chapter: chapterIndex + 1,
                chapters: chapters.length,
              })
            : t('reading.chapterIndicator', { chapter: chapterIndex + 1, total: chapters.length })}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={isPaged ? isLast && pageIndex >= Math.max(pageCount - 1, 0) : isLast}
          onClick={() => (isPaged ? turnPage(1) : goToChapter(chapterIndex + 1))}
          className="gap-1"
        >
          <span className="hidden sm:inline">{t('common.next')}</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {/* Annotation dialog */}
      <WordAnnotationDialog
        open={isAnnotationOpen}
        onOpenChange={setIsAnnotationOpen}
        word={selectedWord}
        langConfig={langConfig}
        vocabulary={vocabulary}
        language={text.language}
        contextLabel={t('reading.fromCurrentText')}
        sourceTextId={text.id}
        texts={contextTexts}
        autoTranslateOnOpen={autoTranslateOnOpen}
        onSave={(word, annotation) => onSaveWord(word, text.language, annotation)}
      />
    </div>
  );
}

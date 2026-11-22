import { useGamification } from '../hooks/useGamification';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { Button } from '../components/ui/button';
import { AnimatePresence } from 'motion/react';
import { 
  ChevronLeft, 
  Settings2, 
  Type, 
  AlignLeft, 
  Search,
  Copy,
  Scissors,
  X,
} from 'lucide-react';
import { 
  Popover, 
  PopoverContent, 
  PopoverTrigger 
} from '../components/ui/popover';
import { Slider } from '../components/ui/slider';
import { Switch } from '../components/ui/switch';
import { Label } from '../components/ui/label';
import { cn } from '../lib/utils';
import { LearningStatus } from '../types';
import { statusColorsReading } from '../lib/status';
import { findPhraseMatches } from '../lib/phrases';
import { isRtlLanguage } from '../lib/rtl';
import { canHover } from '../lib/pointer';
import { findMatches } from '../lib/search';
import WordAnnotationDialog from '../components/WordAnnotationDialog';
import ChapterReader from '../components/ChapterReader';
import ChatButton from '../components/ChatButton';
import ReaderSearch from '../components/ReaderSearch';
import { useWordTap } from '../components/useWordTap';
import WordStatusArc, { type StatusArcAnchor } from '../components/WordStatusArc';
import WordInfoPopup, { type WordInfoAnchor } from '../components/WordInfoPopup';
import { elementAtTextOffset, firstVisibleWordElement, scrollElementToTop, textOffsetOf } from '../lib/readingAnchor';

interface ReadingViewProps {
  textId: string;
  onBack: () => void;
  onConfigureAi?: () => void;
}

/** Character offset of the word at the top of the scroll container — the
    stable anchor saved with the reading position (see lib/readingAnchor.ts). */
const tokenAnchor = (scroller: HTMLElement | null, container: HTMLElement | null): number | undefined => {
  if (!scroller || !container) return undefined;
  const el = firstVisibleWordElement(scroller, container, 'span[data-start]');
  return el ? textOffsetOf(container, el) : undefined;
};

export default function ReadingView({ textId, onBack, onConfigureAi }: ReadingViewProps) {
  const { texts, vocabulary, saveWord, languages, settings, updateSettings, readingProgress, saveReadingProgress } = useApp();
  const { t } = useTranslation();
  const text = texts.find(item => item.id === textId);
  const { recordReading } = useGamification();
  const recordReadingRef = useRef(recordReading);
  recordReadingRef.current = recordReading;
  useEffect(() => {
    if (!text) return;
    let elapsed = 0;
    let previous = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      // Suspension/background time and open dialogs do not count as reading.
      if (!document.hidden && !document.querySelector('[role="dialog"]')) {
        elapsed += Math.min(now - previous, 1000);
        if (elapsed >= 60_000) {
          recordReadingRef.current(1);
          elapsed -= 60_000;
        }
      }
      previous = now;
    }, 1000);
    return () => window.clearInterval(timer);
  }, [textId, !!text]);

  // RTL-script languages (Persian, Arabic, …) flow right-to-left in the reader.
  const isRtl = text ? isRtlLanguage(text.language) : false;
  
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [hoveredWord, setHoveredWord] = useState<{ word: string; index: number; el: HTMLElement } | null>(null);
  // Hover-intent: the tooltip only appears once the mouse has rested on a word
  // (~120 ms). Sweeping across a line otherwise makes it fade in/out and jump
  // between word centers — the visible "flicker" while reading.
  const [hoverIntent, setHoverIntent] = useState(false);
  const hoverIntentTimerRef = useRef<number | null>(null);
  const [isAnnotationOpen, setIsAnnotationOpen] = useState(false);
  // Set by the 'ai-translate' double-tap action: the dialog opens already
  // translating, instead of sending the user to a dictionary.
  const [autoTranslateOnOpen, setAutoTranslateOnOpen] = useState(false);
  // Touch has no hover: tapping an annotated word opens the compact info card
  // the desktop gets on hover; the card is tapped again to open the editor.
  const [mobileInfo, setMobileInfo] = useState<{ word: string; anchor: WordInfoAnchor } | null>(null);
  const lastTapAnchorRef = useRef<WordInfoAnchor | null>(null);

  // Long-press quick-status menu (touch-friendly)
  const [quickMenu, setQuickMenu] = useState<{ word: string; anchor: StatusArcAnchor } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const lastPointerWasTouchRef = useRef(false);

  // Drag-select (mouse/pen): drag across a contiguous word range to annotate it
  // as a multi-word phrase ("vor allem", phrasal verbs, …). Touch keeps the
  // long-press quick-status menu instead. Highlighting is applied imperatively
  // (class toggles) so the memoized token stream never re-renders mid-drag.
  const tokenContentRef = useRef<HTMLDivElement>(null);
  const dragAnchorRef = useRef<{ runStart: number; runEnd: number } | null>(null);
  const dragStartCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const selectionRangeRef = useRef<{ lo: number; hi: number } | null>(null);

  // In-text search (token mode)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchActive, setSearchActive] = useState(0);

  // Copy mode (mobile): enables drag-selection of text for copy/annotate
  const [copyMode, setCopyMode] = useState(false);
  const [copySelection, setCopySelection] = useState<{ text: string; rect: DOMRect } | null>(null);
  const copyDragAnchorRef = useRef<{ runStart: number; runEnd: number } | null>(null);
  const copyDragStartRef = useRef<{ x: number; y: number } | null>(null);

  // Resume position (token mode): restore + report scroll with a light debounce.
  const tokenScrollRef = useRef<HTMLDivElement>(null);
  const tokenScrollTimerRef = useRef<number | null>(null);
  // Last position reported by the scroll debounce. The unmount save falls back
  // to it when the DOM is already detached (at which point the refs give no
  // layout, so measuring would save a bogus "end of text" anchor and clobber
  // the position the user actually stopped at).
  const lastTokenPosRef = useRef<{ scrollTop: number; anchor?: number } | null>(null);
  const progress = readingProgress[textId];

  /** The position to persist right now: measured while the reader is still
      attached, otherwise the last debounced reading. */
  const tokenPosition = (): { scrollTop: number; anchor?: number } | null => {
    const scroller = tokenScrollRef.current;
    const container = tokenContentRef.current;
    if (!scroller || !container || !scroller.isConnected) return lastTokenPosRef.current;
    return { scrollTop: scroller.scrollTop, anchor: tokenAnchor(scroller, container) };
  };

  useEffect(() => {
    if (!text) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't trigger if typing in an input or if the dialog is open
      if (isAnnotationOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!hoveredWord) return;

      const key = e.key.toLowerCase();
      let newStatus: LearningStatus | null = null;

      if (key === '1') newStatus = 'learning-1';
      else if (key === '2') newStatus = 'learning-2';
      else if (key === '3') newStatus = 'learning-3';
      else if (key === '4' || key === 'k') newStatus = 'known';
      else if (key === 'i') newStatus = 'ignore';

      if (newStatus) {
        handleQuickStatus(hoveredWord.word, newStatus);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hoveredWord, isAnnotationOpen, text?.id, text?.language]);

  // Escape leaves the reader and goes back to the Library. Guards: skip while
  // typing (the command palette's search input is focused then — its own Escape
  // closes the palette), and skip while an overlay is open (the annotation
  // dialog, display settings, or the long-press status arc) — those own the
  // first Escape; the next one goes back. onBack is kept in a ref so the
  // listener isn't re-created on every App re-render (the prop is an inline
  // arrow).
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (document.querySelector('[data-slot="word-status-arc"]')) return;
      onBackRef.current();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, []);

  // Clean up long-press + hover-intent timers on unmount
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (hoverIntentTimerRef.current !== null) window.clearTimeout(hoverIntentTimerRef.current);
    };
  }, []);

  if (!text) return <div>{t('reading.textNotFound')}</div>;

  const langConfig = languages.find(l => l.id === text.language);

  // Chapter mode renders <ChapterReader>; the flat token view (and its cost)
  // is only needed for plain pasted texts.
  const hasChapters = !!text.chapters?.length;

  // Token mode: restore the saved position once the token view is mounted.
  // The character anchor wins (survives font/viewport changes); raw scrollTop
  // is the fallback for positions saved before anchors existed.
  useEffect(() => {
    if (hasChapters) return;
    const scroller = tokenScrollRef.current;
    const container = tokenContentRef.current;
    if (!scroller || !container || progress?.chapterIndex !== -1) return;
    if (progress.anchor != null) {
      // The anchor is the first visible word — i.e. the START of the line the
      // user stopped on. Bringing that word to the top of the viewport restores
      // the line; after a reflow the line may begin a few words earlier, so the
      // reader can land a little BEFORE the anchor but never past it.
      const el = elementAtTextOffset(container, progress.anchor, 'span[data-start]');
      if (el) {
        scrollElementToTop(scroller, el);
        return;
      }
    }
    if (progress.scrollTop) scroller.scrollTo({ top: progress.scrollTop });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChapters]);

  // Token mode: report position on leave (and clear the debounce timer).
  useEffect(() => {
    return () => {
      if (tokenScrollTimerRef.current !== null) window.clearTimeout(tokenScrollTimerRef.current);
      if (!hasChapters) {
        const pos = tokenPosition();
        if (pos) saveReadingProgress(text.id, -1, pos.scrollTop, undefined, pos.anchor);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChapters]);

  // Split text into tokens (words and non-words)
  const tokens = useMemo(() => {
    if (hasChapters) return [];
    // Regex to match words (including unicode characters) and everything else
    const regex = /([\p{L}\p{M}]+)|([^\p{L}\p{M}]+)/gu;
    const matches = Array.from(text.content.matchAll(regex));
    return matches.map(match => ({
      text: match[0],
      isWord: !!match[1],
    }));
  }, [text.content, hasChapters]);

  // Saved multi-word phrases located in the token stream (fuzzy word match,
  // longest wins). Drives phrase run grouping + unit highlighting below.
  const phraseMatches = useMemo(
    () => findPhraseMatches(tokens, vocabulary, text.language),
    [tokens, vocabulary, text.language],
  );

  // Group the token stream into renderable runs: plain text, single words, and
  // whole-phrase runs (a phrase is ONE interactive unit, not its words).
  const runs = useMemo(() => {
    const out: {
      type: 'text' | 'word' | 'phrase';
      start: number;
      end: number;
      word?: string;
    }[] = [];
    let i = 0;
    while (i < tokens.length) {
      const m = phraseMatches.get(i);
      if (m && m.start === i) {
        out.push({ type: 'phrase', start: m.start, end: m.end, word: m.word });
        i = m.end + 1;
      } else if (!tokens[i].isWord) {
        out.push({ type: 'text', start: i, end: i });
        i++;
      } else {
        out.push({ type: 'word', start: i, end: i, word: tokens[i].text });
        i++;
      }
    }
    return out;
  }, [tokens, phraseMatches]);

  // --- In-text search (token mode) -------------------------------------------

  // Word-only span list for the shared search engine (non-word tokens are the
  // implied separators the engine joins with a space). Indices are FULL TOKEN
  // positions — they must match the spans' data-start/data-end attributes or
  // highlights/jumps land on the wrong words (the word runs are keyed by
  // token index, not by position in the filtered word list).
  const searchSpans = useMemo(() => {
    const spans: { text: string; index: number }[] = [];
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].isWord) spans.push({ text: tokens[i].text, index: i });
    }
    return spans;
  }, [tokens]);

  const searchMatches = useMemo(
    () => findMatches(searchQuery, searchSpans),
    [searchQuery, searchSpans],
  );

  // Apply/refresh the search highlights imperatively (the token stream is
  // memoized; class toggles never re-render it). Token index → word span: a
  // phrase run is ONE span covering several tokens (data-start..data-end), so
  // every token inside maps to its run — a match inside a phrase highlights
  // the whole run (the phrase IS the unit).
  useEffect(() => {
    const container = tokenContentRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>('[data-search-hit]').forEach(el => {
      el.classList.remove('search-hit', 'search-hit-active');
      delete el.dataset.searchHit;
    });
    if (searchQuery.trim() && searchMatches.length > 0 && searchActive < searchMatches.length) {
      const spanByToken = new Map<number, HTMLElement>();
      container.querySelectorAll<HTMLElement>('span[data-start]').forEach(el => {
        const start = Number(el.dataset.start);
        const end = Number(el.dataset.end);
        for (let i = start; i <= end; i++) spanByToken.set(i, el);
      });
      searchMatches.forEach((match, i) => {
        for (let s = match.lo; s <= match.hi; s++) {
          const el = spanByToken.get(s);
          if (!el) continue;
          el.classList.add('search-hit');
          el.classList.toggle('search-hit-active', i === searchActive);
          el.dataset.searchHit = '1';
        }
      });
    }
  }, [searchMatches, searchActive, searchQuery]);

  // Scroll the active match into view and (re)apply highlight emphasis.
  const jumpToMatch = (index: number) => {
    const match = searchMatches[index];
    if (!match) return;
    const container = tokenContentRef.current;
    if (!container) return;
    let el: HTMLElement | null = null;
    for (const span of Array.from(container.querySelectorAll<HTMLElement>('span[data-start]'))) {
      if (match.lo >= Number(span.dataset.start) && match.lo <= Number(span.dataset.end)) {
        el = span;
        break;
      }
    }
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  // A new query jumps straight to its first match — typing lands you on the
  // first hit (like browser find). Only the query triggers it: Next/Prev
  // change searchActive, and stepSearch does its own jump.
  useEffect(() => {
    if (searchQuery.trim() && searchMatches.length > 0) {
      jumpToMatch(searchActive);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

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
  };

  const handleWordClick = (word: string, isTouch = false) => {
    setQuickMenu(null);
    // Drop the hover tooltip too — once the annotation dialog covers the word,
    // mouseleave never fires, so it would stay pinned (floating over the dialog).
    setHoveredWord(null);
    setHoverIntent(false);
    if (hoverIntentTimerRef.current !== null) {
      window.clearTimeout(hoverIntentTimerRef.current);
      hoverIntentTimerRef.current = null;
    }
    // Touch devices have no hover, so a tap on an annotated word shows the same
    // compact info popup (word, translation, parent, status) instead of jumping
    // straight into the editor. Unannotated/ignored words keep the old behavior.
    const annotation = vocabulary[`${word.toLowerCase()}_${text.language}`];
    if (isTouch && annotation && annotation.status !== 'ignore' && lastTapAnchorRef.current) {
      setMobileInfo({ word, anchor: lastTapAnchorRef.current });
      return;
    }
    setMobileInfo(null);
    setSelectedWord(word);
    setAutoTranslateOnOpen(false);
    setIsAnnotationOpen(true);
  };

  const handleQuickStatus = (word: string, status: LearningStatus) => {
    saveWord(word, text.language, { status, sourceTextId: text.id });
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

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleWordPointerDown = (e: React.PointerEvent<HTMLSpanElement>, word: string) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerWasTouchRef.current = e.pointerType === 'touch';
    // React nulls `currentTarget` after the handler returns, so capture it now
    // for use inside the long-press timer.
    const target = e.currentTarget;
    cancelLongPress();
    // Reset the suppression flag at the start of a fresh interaction so a
    // long-press can't swallow the user's next tap.
    suppressClickRef.current = false;
    longPressStartRef.current = { x: e.clientX, y: e.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      const rect = target.getBoundingClientRect();
      setMobileInfo(null);
      setQuickMenu({
        word,
        anchor: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom },
      });
      suppressClickRef.current = true;
    }, 450);
  };

  const handleWordPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const start = longPressStartRef.current;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
      longPressStartRef.current = null;
      cancelLongPress();
    }
  };

  const handleWordPointerUp = () => {
    cancelLongPress();
    longPressStartRef.current = null;
    // If a long-press opened the menu, suppressClickRef stays true so the
    // click that follows this pointerup is swallowed; the next pointerdown
    // resets it for the fresh interaction.
  };

  // --- Drag-select → phrase ------------------------------------------------

  // Highlight every word/phrase run whose token range overlaps [lo..hi]
  // (or clear all when hi is null). Imperative — no token-stream re-render.
  const applySelection = (lo: number, hi: number | null) => {
    const container = tokenContentRef.current;
    selectionRangeRef.current = hi === null ? null : { lo, hi };
    if (!container) return;
    container.querySelectorAll<HTMLElement>('span[data-start]').forEach(el => {
      const s = Number(el.dataset.start);
      const e = Number(el.dataset.end);
      el.classList.toggle('token-selected', hi !== null && s <= hi && e >= lo);
    });
  };

  const commitSelection = () => {
    const range = selectionRangeRef.current;
    dragAnchorRef.current = null;
    dragStartCoordsRef.current = null;
    applySelection(0, null);
    if (!range) return;
    // Build the phrase from the WORD tokens in the range (ignore separators).
    const words: string[] = [];
    for (let i = range.lo; i <= range.hi; i++) {
      if (tokens[i]?.isWord) words.push(tokens[i].text);
    }
    if (words.length >= 2) {
      suppressClickRef.current = true; // swallow the click that follows the drag
      handleWordClick(words.join(' '));
    }
  };

  const handleContentPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (e.button !== 0) return;
    const el = e.target instanceof Element
      ? e.target.closest('span[data-start]') as HTMLElement | null
      : null;
    if (!el) return;
    dragAnchorRef.current = { runStart: Number(el.dataset.start), runEnd: Number(el.dataset.end) };
    dragStartCoordsRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleContentPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // A REAL mouse move (synthesized compatibility events after a tap do not
    // produce pointermove) re-enables hover on hybrid touch+mouse devices.
    if (e.pointerType !== 'touch') lastPointerWasTouchRef.current = false;
    if (!dragAnchorRef.current || !dragStartCoordsRef.current) return;
    if (Math.hypot(e.clientX - dragStartCoordsRef.current.x, e.clientY - dragStartCoordsRef.current.y) < 6) return;
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const el = under?.closest?.('span[data-start]') as HTMLElement | null;
    if (!el) return;
    const anchor = dragAnchorRef.current;
    applySelection(Math.min(anchor.runStart, Number(el.dataset.start)), Math.max(anchor.runEnd, Number(el.dataset.end)));
  };

  const handleContentPointerUp = () => commitSelection();

  const handleContentPointerCancel = () => {
    dragAnchorRef.current = null;
    dragStartCoordsRef.current = null;
    applySelection(0, null);
  };

  // --- Copy mode touch selection -------------------------------------------

  const applyCopySelection = (lo: number, hi: number | null) => {
    const container = tokenContentRef.current;
    if (!container) return;
    container.querySelectorAll<HTMLElement>('span[data-start]').forEach(el => {
      const s = Number(el.dataset.start);
      const e = Number(el.dataset.end);
      el.classList.toggle('token-copy-selected', hi !== null && s <= hi && e >= lo);
    });
  };

  const handleCopyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!copyMode || e.pointerType !== 'touch') return;
    const el = e.target instanceof Element
      ? e.target.closest('span[data-start]') as HTMLElement | null
      : null;
    if (!el) return;
    copyDragAnchorRef.current = { runStart: Number(el.dataset.start), runEnd: Number(el.dataset.end) };
    copyDragStartRef.current = { x: e.clientX, y: e.clientY };
    // Prevent the normal word tap handler from firing
    suppressClickRef.current = true;
  };

  const handleCopyPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!copyMode || !copyDragAnchorRef.current || !copyDragStartRef.current) return;
    if (Math.hypot(e.clientX - copyDragStartRef.current.x, e.clientY - copyDragStartRef.current.y) < 6) return;
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const el = under?.closest?.('span[data-start]') as HTMLElement | null;
    if (!el) return;
    const anchor = copyDragAnchorRef.current;
    applyCopySelection(Math.min(anchor.runStart, Number(el.dataset.start)), Math.max(anchor.runEnd, Number(el.dataset.end)));
  };

  const handleCopyPointerUp = () => {
    if (!copyMode) return;
    const container = tokenContentRef.current;
    if (!container) return;
    // Find selected spans and build the text
    const selectedSpans = container.querySelectorAll<HTMLElement>('span.token-copy-selected');
    if (selectedSpans.length > 0) {
      let text = '';
      let firstRect: DOMRect | null = null;
      let lastRect: DOMRect | null = null;
      selectedSpans.forEach((span, i) => {
        text += span.textContent || '';
        const rect = span.getBoundingClientRect() as DOMRect;
        if (i === 0) firstRect = rect;
        lastRect = rect;
      });
      if (firstRect && lastRect) {
        const { left: l, top: t, right: r, height: h } = firstRect;
        const { height: h2 } = lastRect;
        const combinedRect = new DOMRect(l, t, r - l, Math.max(h, h2));
        setCopySelection({ text: text.trim(), rect: combinedRect });
      }
    }
    applyCopySelection(0, null);
    copyDragAnchorRef.current = null;
    copyDragStartRef.current = null;
  };

  const handleCopyPointerCancel = () => {
    copyDragAnchorRef.current = null;
    copyDragStartRef.current = null;
    applyCopySelection(0, null);
  };

  // Rendered token stream, memoized so hover state changes DON'T re-render the
  // whole text (the perf killer for long pasted texts). Rebuilt only when the
  // content, vocabulary statuses, or language change. Handlers captured here
  // only touch setters/refs/context actions, so the stale-closure risk is nil.
  const tokenNodes = useMemo(() => {
    return runs.map(run => {
      // Non-word text (spaces, punctuation, line breaks) — plain span.
      if (run.type === 'text') {
        return <span key={run.start} className="whitespace-pre-wrap">{tokens[run.start].text}</span>;
      }

      const word = run.word as string;
      const annotation = vocabulary[`${word.toLowerCase()}_${text.language}`];
      const status = annotation?.status;

      return (
        <span key={run.start} className="relative inline">
          <span
            data-start={run.start}
            data-end={run.end}
            onClick={(e) => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              // Capture the word's box now (the tap may be deferred for the
              // double-tap window) so the info popup can anchor to it.
              const rect = e.currentTarget.getBoundingClientRect();
              lastTapAnchorRef.current = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
              handleWordTap(
                word,
                lastPointerWasTouchRef.current || window.matchMedia('(pointer: coarse)').matches,
              );
            }}
            onPointerDown={(e) => handleWordPointerDown(e, word)}
            onTouchStart={() => { lastPointerWasTouchRef.current = true; }}
            onPointerMove={handleWordPointerMove}
            onPointerUp={handleWordPointerUp}
            onPointerCancel={handleWordPointerUp}
            onPointerLeave={handleWordPointerUp}
            onMouseEnter={(e) => {
              // Touch devices get the tap info card instead: a tap makes the
              // browser fire a synthesized mouseenter, which would otherwise
              // open the desktop hover tooltip on top of it.
              if (lastPointerWasTouchRef.current || !canHover()) return;
              setHoveredWord({ word, index: run.start, el: e.currentTarget });
              setHoverIntent(false);
              if (hoverIntentTimerRef.current !== null) {
                window.clearTimeout(hoverIntentTimerRef.current);
              }
              hoverIntentTimerRef.current = window.setTimeout(() => setHoverIntent(true), 120);
            }}
            onMouseLeave={() => {
              setHoveredWord(null);
              setHoverIntent(false);
              if (hoverIntentTimerRef.current !== null) {
                window.clearTimeout(hoverIntentTimerRef.current);
                hoverIntentTimerRef.current = null;
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              handleQuickStatus(word, 'known');
            }}
            className={cn(
              "cursor-pointer rounded-sm px-0.5 transition-all border-b-2 select-none token-word",
              // Phrase runs read as one unit: dotted underline + cloned line
              // boxes so the border runs through wrapped lines.
              run.type === 'phrase' && "token-phrase",
              !annotation && "text-gray-500 border-gray-200 hover:bg-gray-100 dark:text-gray-400 dark:border-gray-800 dark:hover:bg-gray-800",
              status && statusColorsReading[status],
            )}
          >
            {run.type === 'phrase'
              ? tokens.slice(run.start, run.end + 1).map(t => t.text).join('')
              : word}
          </span>
        </span>
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runs, tokens, vocabulary, text.id, text.language]);

  const hoveredAnnotation = hoveredWord
    ? vocabulary[`${hoveredWord.word.toLowerCase()}_${text.language}`]
    : undefined;
  // Ignored words are opted out of learning — no hover tooltip for them.
  const hoverShown = hoveredAnnotation && hoveredAnnotation.status !== 'ignore'
    ? hoveredAnnotation
    : undefined;
  const mobileAnnotation = mobileInfo
    ? vocabulary[`${mobileInfo.word.toLowerCase()}_${text.language}`]
    : undefined;
  // Only read layout when the tooltip will actually render — a rect read on a
  // huge DOM forces a full layout pass, so skip it for unannotated words
  // (the common case in a fresh book). Memoized + gated on the hover intent so
  // unrelated re-renders and word-to-word sweeps don't re-read it.
  const hoverRect = useMemo(() => {
    return hoveredWord && hoverIntent && hoverShown
      ? hoveredWord.el.getBoundingClientRect()
      : undefined;
  }, [hoveredWord, hoverIntent, hoverShown]);

  return (
    <div className="flex flex-col h-full bg-background">
      {/* Reading Header */}
      <div className="app-top-bar border-b border-hairline bg-background px-2 sm:px-6 flex items-center justify-between gap-1 sticky top-0 z-20">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-4">
          <Button variant="ghost" onClick={onBack} className="h-11 shrink-0 gap-2 px-2 sm:px-4" aria-label={t('reading.backToLibraryAria')}>
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">{t('common.back')}</span>
          </Button>
          <h3 className="min-w-0 truncate text-sm font-semibold tracking-tight-apple sm:text-lg md:max-w-md">{text.title}</h3>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <ChatButton inline currentTextId={textId} onConfigure={onConfigureAi} />
          {/* In-text search lives in the reader that owns the content: the
              flat token view here, the chapter reader's own header for
              chaptered books (its DOM spans are invisible to this view). */}
          {!hasChapters && (searchOpen ? (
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
          ))}
          {/* Copy mode toggle (mobile only) */}
          {!hasChapters && (
            <Button
              variant={copyMode ? 'default' : 'ghost'}
              size="icon"
              onClick={() => {
                setCopyMode(v => !v);
                if (!copyMode) {
                  setCopySelection(null);
                  applySelection(0, null);
                }
              }}
              aria-label={copyMode ? t('reading.exitCopyMode') : t('reading.enterCopyMode')}
              className="md:hidden"
            >
              <Copy className="h-4 w-4" />
            </Button>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t('reading.displaySettingsAria')}>
                <Settings2 className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80">
              <div className="space-y-4">
                <h4 className="font-semibold text-lg tracking-tight-apple">{t('reading.displaySettingsTitle')}</h4>
                <div className="space-y-3">
                  <div className="flex justify-between">
                    <Label className="flex items-center gap-2 text-base font-medium">
                      <Type className="h-4 w-4" />
                      {t('reading.fontSize')}
                    </Label>
                    <span className="text-sm text-muted-foreground">{settings.fontSize}px</span>
                  </div>
                  <Slider 
                    value={[settings.fontSize]} 
                    min={12} 
                    max={32} 
                    step={1} 
                    onValueChange={(val) => {
                      const v = Array.isArray(val) ? val[0] : val;
                      updateSettings({ fontSize: v });
                    }}
                  />
                </div>
                <div className="space-y-3">
                  <div className="flex justify-between">
                    <Label className="flex items-center gap-2 text-base font-medium">
                      <AlignLeft className="h-4 w-4" />
                      {t('reading.lineHeight')}
                    </Label>
                    <span className="text-sm text-muted-foreground">{settings.lineHeight}</span>
                  </div>
                  <Slider 
                    value={[settings.lineHeight]} 
                    min={1} 
                    max={2.5} 
                    step={0.1} 
                    onValueChange={(val) => {
                      const v = Array.isArray(val) ? val[0] : val;
                      updateSettings({ lineHeight: v });
                    }}
                  />
                </div>
                {text.fontCss && (
                  <div className="flex items-center justify-between">
                    <Label className="flex items-center gap-2 text-base font-medium">
                      <Type className="h-4 w-4" />
                      {t('reading.bookFont')}
                    </Label>
                    <Switch
                      checked={settings.useBookFont}
                      onCheckedChange={(val) => updateSettings({ useBookFont: val })}
                    />
                  </div>
                )}
                {text.chapters && text.chapters.length > 0 && (
                  <div className="space-y-3">
                    <Label className="flex items-center gap-2 text-base font-medium">
                      <AlignLeft className="h-4 w-4" />
                      {t('reading.readingMode')}
                    </Label>
                    <div className="flex rounded-full border border-hairline bg-muted/50 p-0.5 gap-0.5">
                      {(['paged', 'scrolled'] as const).map(mode => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateSettings({ readerMode: mode })}
                          className={cn(
                            "flex-1 rounded-full px-3 py-1.5 text-sm font-medium transition-colors",
                            settings.readerMode === mode
                              ? "bg-primary text-primary-foreground shadow-sm"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {mode === 'paged' ? t('reading.pages') : t('reading.scroll')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Reading Content */}
      {text.chapters && text.chapters.length > 0 ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <ChapterReader
            key={text.id}
            text={text}
            chapters={text.chapters}
            vocabulary={vocabulary}
            langConfig={langConfig}
            settings={settings}
            initialChapterIndex={progress?.chapterIndex ?? 0}
            initialScrollTop={progress?.scrollTop}
            initialAnchor={progress?.anchor}
            initialPageIndex={progress?.pageIndex}
            onProgress={(chapterIndex, scrollTop, pageIndex, anchor) =>
              saveReadingProgress(text.id, chapterIndex, scrollTop, pageIndex, anchor)
            }
            onConfigureAi={onConfigureAi}
            onSaveWord={(word, language, annotation) =>
              saveWord(word, language, { ...annotation, sourceTextId: text.id })
            }
          />
        </div>
      ) : (
      <div
        ref={tokenScrollRef}
        data-slot="reader-scroll"
        className="flex-1 overflow-auto p-3 sm:p-8 md:p-12 lg:p-16"
        onScroll={() => {
          setQuickMenu(null);
          setMobileInfo(null);
          setHoveredWord(null);
          dragAnchorRef.current = null;
          dragStartCoordsRef.current = null;
          applySelection(0, null);
          if (tokenScrollTimerRef.current !== null) window.clearTimeout(tokenScrollTimerRef.current);
          tokenScrollTimerRef.current = window.setTimeout(() => {
            const pos = tokenPosition();
            if (!pos) return;
            lastTokenPosRef.current = pos;
            saveReadingProgress(text.id, -1, pos.scrollTop, undefined, pos.anchor);
          }, 400);
        }}
      >
        <div
          ref={tokenContentRef}
          data-slot="reader-content"
          dir={isRtl ? 'rtl' : undefined}
          className="max-w-3xl mx-auto bg-card p-5 sm:p-8 md:p-12 rounded-2xl sm:rounded-3xl border border-hairline shadow-sm select-none"
          style={{ 
            fontSize: `${settings.fontSize}px`, 
            lineHeight: settings.lineHeight,
            fontFamily: 'serif'
          }}
          onPointerDown={copyMode ? handleCopyPointerDown : handleContentPointerDown}
          onPointerMove={copyMode ? handleCopyPointerMove : handleContentPointerMove}
          onPointerUp={copyMode ? handleCopyPointerUp : handleContentPointerUp}
          onPointerCancel={copyMode ? handleCopyPointerCancel : handleContentPointerCancel}
          onPointerLeave={copyMode ? handleCopyPointerCancel : handleContentPointerUp}
        >
          {tokenNodes}
        </div>
      </div>
      )}

      {/* Info card — desktop hover tooltip and the same card on touch taps.
          Rendered once, outside the token stream, so hovering never re-renders
          the whole text. Stable key: moving between adjacent words updates the
          card in place instead of re-running the enter/exit fade per word. */}
      <AnimatePresence>
        {hoveredWord && hoverIntent && hoverShown && hoverRect && (
          <WordInfoPopup
            key="token-reader-tooltip"
            annotation={hoverShown}
            vocabulary={vocabulary}
            anchor={hoverRect}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {mobileInfo && mobileAnnotation && (
          <WordInfoPopup
            key="token-reader-info"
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
        word={quickMenu?.word ?? ''}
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

      {/* Copy selection toolbar (mobile copy mode) */}
      {copySelection && (
        <div
          className="fixed z-[100] flex items-center gap-1 bg-background border border-hairline rounded-lg shadow-xl p-1.5 pointer-events-auto"
          style={{
            left: Math.max(8, Math.min(copySelection.rect.left, window.innerWidth - 280)),
            top: Math.max(8, copySelection.rect.top - 56),
          }}
        >
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              navigator.clipboard.writeText(copySelection.text);
              setCopySelection(null);
              setCopyMode(false);
            }}
            aria-label={t('reading.copySelectedAria')}
            className="h-8 w-8"
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Button
            variant="default"
            size="icon-sm"
            onClick={() => {
              setSelectedWord(copySelection.text);
              setIsAnnotationOpen(true);
              setCopySelection(null);
              setCopyMode(false);
            }}
            aria-label={t('reading.annotateSelectedAria')}
            className="h-8 w-8"
          >
            <Scissors className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setCopySelection(null);
              setCopyMode(false);
            }}
            aria-label={t('reading.dismissAria')}
            className="h-8 w-8"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Annotation Dialog (shared with the chapter reader) */}
      <WordAnnotationDialog
        open={isAnnotationOpen}
        onOpenChange={setIsAnnotationOpen}
        word={selectedWord}
        langConfig={langConfig}
        vocabulary={vocabulary}
        language={text.language}
        contextLabel={t('reading.fromCurrentText')}
        sourceTextId={text.id}
        texts={texts}
        autoTranslateOnOpen={autoTranslateOnOpen}
        onSave={(word, annotation) => {
          saveWord(word, text.language, { ...annotation, sourceTextId: text.id });
        }}
      />
    </div>
  );
}

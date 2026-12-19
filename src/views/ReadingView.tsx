import { useGamification } from '../hooks/useGamification';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { Button } from '../components/ui/button';
import { AnimatePresence } from 'motion/react';
import { 
  ChevronLeft, 
  ChevronRight,
  Settings2, 
  Type, 
  AlignLeft, 
  Search,
  Copy,
  Scissors,
  X,
  MessageCircle,
  Sparkles,
  Check,
  RotateCcw,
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
import { buildRecognitionIndex, resolveRecognizedWord } from '../lib/vocab';
import { isRtlLanguage } from '../lib/rtl';
import { armTouchHoldGuard, canHover, getAnchorRectAtPoint, getElementFragmentRects, HOLD_JITTER_PX, type TouchHoldGuard } from '../lib/pointer';
import { isNativeAndroid } from '../lib/platform';
import { findMatches, wordTokenPattern } from '../lib/search';
import WordAnnotationDialog from '../components/WordAnnotationDialog';
import ChapterReader from '../components/ChapterReader';
import BrikkyChatDialog from '../components/BrikkyChatDialog';
import AiCardsDialog from '../components/AiCardsDialog';
import type { SelectionPassage } from '../components/AiCardsDialog';
import { chatText } from '../locales/chat';
import ReaderSearch from '../components/ReaderSearch';
import { useWordTap } from '../components/useWordTap';
import WordStatusArc, { type StatusArcAnchor } from '../components/WordStatusArc';
import WordInfoPopup, { type WordInfoAnchor } from '../components/WordInfoPopup';
import { elementAtTextOffset, firstVisibleWordElement, lastVisibleWordElement, scrollElementToTop, textOffsetOf } from '../lib/readingAnchor';
import { deriveReadingState } from '../lib/readingProgress';
import { useToast } from '../App';
import { excerptFromOffset, sentenceAtDomElement } from '../lib/ai/contextBuilder';
import { useReaderSelection, type ReaderSelectionSnapshot } from '../hooks/useReaderSelection';
import { visibleTextFromRange } from '../lib/selectionText';
import { normalizeExpressionForSave } from '../lib/readerSelection';
import { useAiReadiness } from '../lib/ai/useAiReadiness';
import type { ChatContextText } from '../lib/ai/contextBuilder';

interface ReadingViewProps {
  textId: string;
  onBack: () => void;
  onConfigureAi?: () => void;
  // App-level exit-capture registration (data13 #3 follow-up): while this
  // reader is mounted, App invokes the registered callback before any
  // back navigation (hardware/browser) detaches the reader DOM.
  captureOnExitRef?: { current: (() => void) | null };
}

/** Character offset of the word at the top of the scroll container — the
    stable anchor saved with the reading position (see lib/readingAnchor.ts). */
const tokenAnchor = (scroller: HTMLElement | null, container: HTMLElement | null): number | undefined => {
  if (!scroller || !container) return undefined;
  const el = firstVisibleWordElement(scroller, container, 'span[data-start]');
  return el ? textOffsetOf(container, el) : undefined;
};

/** Character offset just past the last word visible in the viewport — the
    furthest point actually seen, used as the monotonic reached offset. The
    rendered token text concatenates back to the original content, so this
    is a true offset within `text.content`. */
const tokenReachedAnchor = (scroller: HTMLElement | null, container: HTMLElement | null): number | undefined => {
  if (!scroller || !container) return undefined;
  const el = lastVisibleWordElement(scroller, container, 'span[data-start]');
  return el ? textOffsetOf(container, el) + (el.textContent?.length ?? 0) : undefined;
};

export default function ReadingView({ textId, onBack, onConfigureAi, captureOnExitRef }: ReadingViewProps) {
  const { texts, vocabulary, saveWord, languages, settings, updateSettings, readingProgress, saveReadingProgress, touchReadingProgress, markTextAsRead, resetReadingProgress } = useApp();
  const { t } = useTranslation();
  const { addToast } = useToast();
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
  // Region-tagged ids (fa-IR, ar-EG) opt in on Android only; other platforms
  // keep the exact-match default.
  const isRtl = text ? isRtlLanguage(text.language, isNativeAndroid) : false;
  
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  // Exact tapped occurrence's sentence (§10, bai13-word contract): captured
  // at tap time so repeated words translate from their own context.
  const [occurrenceContext, setOccurrenceContext] = useState<string | undefined>(undefined);
  // Reader capture for Brikky (§8): bounded excerpt at the actual reading
  // position, snapshot when the chat opens from this reader.
  const [chatReadingContext, setChatReadingContext] = useState<ChatContextText | null>(null);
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
  // BRK-01 expression mode for the shared annotation dialog (selection
  // Translate / Save expression / Copy Mode Annotate on multi-word text).
  const [annotationExpressionMode, setAnnotationExpressionMode] = useState(false);
  const [annotationFocus, setAnnotationFocus] = useState<'translation' | 'expression'>('expression');
  const { readiness: aiReadiness } = useAiReadiness();
  // Touch has no hover: tapping an annotated word opens the compact info card
  // the desktop gets on hover; the card is tapped again to open the editor.
  const [mobileInfo, setMobileInfo] = useState<{ word: string; anchor: WordInfoAnchor } | null>(null);
  const lastTapAnchorRef = useRef<WordInfoAnchor | null>(null);

  // Long-press quick-status menu (touch-friendly)
  const [quickMenu, setQuickMenu] = useState<{
    word: string;
    anchor: StatusArcAnchor;
    highlightRects?: StatusArcAnchor[];
    pressPoint?: { x: number; y: number };
  } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdGuardRef = useRef<TouchHoldGuard | null>(null);
  const suppressClickRef = useRef(false);
  const lastPointerWasTouchRef = useRef(false);

  // BRK-01: the shared selection hook (useReaderSelection, wired below after
  // the token stream) owns range state/highlighting for drag-select, long-press
  // seed, tap-to-extend and handles. Only the drag-start coordinates remain
  // here (for the 6px mouse-drag threshold).
  const tokenContentRef = useRef<HTMLDivElement>(null);
  const dragStartCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const dragAnchorElRef = useRef<HTMLElement | null>(null);

  // In-text search (token mode)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchActive, setSearchActive] = useState(0);

  // Copy mode: native text selection (system handles + context menu) in
  // BOTH readers — flat here, chaptered via the copyMode prop below. Word
  // taps/long-press/hover are inert while it is on (guarded via
  // copyModeRef, which the memoized token handlers can read), scrolling
  // stays normal, and entering/exiting never touches the saved position.
  const [copyMode, setCopyMode] = useState(false);
  const copyModeRef = useRef(false);
  const [copySelection, setCopySelection] = useState<{ text: string; rect: DOMRect } | null>(null);
  const clearNativeSelection = () => {
    window.getSelection()?.removeAllRanges();
    setCopySelection(null);
  };
  const setCopyModeActive = (next: boolean) => {
    if (!next) clearNativeSelection();
    copyModeRef.current = next;
    setCopyMode(next);
  };
  // §23 explicit selection → editable AI card preview; nothing is sent until
  // the dialog's own Generate tap.
  const [cardsSelection, setCardsSelection] = useState<SelectionPassage | null>(null);
  const [cardsOpen, setCardsOpen] = useState(false);

  // Immersive reader chrome (all platforms): hidden while reading (only a
  // quiet position indicator shows); tapping/clicking empty page/margins
  // toggles the one overlay toolbar. Word taps, long-press, selection drags
  // and scrolls never toggle it. Android-only mechanics (touch hold guard,
  // search-jump math, bare-code RTL contract) stay gated separately below.
  const [chromeOpen, setChromeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Android Brikky dialog state lives at the reader root (not inside the
  // popovers or ChapterReader): one instance shared by both reader surfaces.
  const [androidBrikkyOpen, setAndroidBrikkyOpen] = useState(false);
  // Bottom-bar percent starts from the stored furthest progress (never a
  // bogus 0% for a half-read text, never 100% for a just-opened short one).
  const [flatPercent, setFlatPercent] = useState(() =>
    text ? deriveReadingState(readingProgress[textId], text).progressPercent : 0,
  );
  const toggleChrome = () => {
    if (isAnnotationOpen || copySelection || quickMenu || mobileInfo) return;
    setChromeOpen(v => !v);
  };

  // Resume position (token mode): restore + report scroll with a light debounce.
  const tokenScrollRef = useRef<HTMLDivElement>(null);
  const tokenScrollTimerRef = useRef<number | null>(null);
  // Last position reported by the scroll debounce. The unmount save falls back
  // to it when the DOM is already detached (at which point the refs give no
  // layout, so measuring would save a bogus "end of text" anchor and clobber
  // the position the user actually stopped at).
  const lastTokenPosRef = useRef<{ scrollTop: number; anchor?: number; reachedAnchor?: number; canAutoComplete?: boolean } | null>(null);
  const progress = readingProgress[textId];
  // Set by the in-reader "Reset reading progress" action: exit captures
  // must not resurrect the deleted entry. Real navigation after the reset
  // (a debounced scroll save) clears the flag and resumes saving from the
  // new position. Shared with ChapterReader via a prop.
  const resetSuppressedRef = useRef(false);
  // Incremented on in-reader Reset so ChapterReader can cancel its
  // pending 400ms scrolled-save debounce (P2-2 reset race).
  const [resetEpoch, setResetEpoch] = useState(0);

  /** The position to persist right now: measured while the reader is still
      attached, otherwise the last debounced reading. */
  const tokenPosition = (): { scrollTop: number; anchor?: number; reachedAnchor?: number; canAutoComplete?: boolean } | null => {
    const scroller = tokenScrollRef.current;
    const container = tokenContentRef.current;
    if (!scroller || !container || !scroller.isConnected) return lastTokenPosRef.current;
    const maxScroll = scroller.scrollHeight - scroller.clientHeight;
    const reached = tokenReachedAnchor(scroller, container);
    return {
      scrollTop: scroller.scrollTop,
      anchor: tokenAnchor(scroller, container),
      // At the very bottom of a scrollable text the reached offset is the
      // whole content (the last WORD's end can sit a punctuation char short
      // of the content length, which would strand progress at 99.x%).
      reachedAnchor: maxScroll > 1 && scroller.scrollTop >= maxScroll - 1 && text
        ? text.content.length
        : reached,
      // Only a text taller than the viewport may auto-complete by being
      // scrolled to its end; a 1-viewport text completes via "Mark as read".
      canAutoComplete: maxScroll > 1,
    };
  };

  // Restored-position snapshot (data13 #3): measured right after restore
  // lands. Restore can land a line BEFORE the saved anchor (see restore
  // comment), so an unchanged open+exit must not re-save that drifted
  // measurement over the stored anchor — each reopen would ratchet the
  // resume point backwards. Saves whose position still equals the
  // snapshot are skipped; any real navigation differs and saves normally.
  const restoredTokenPosRef = useRef<{ scrollTop: number; anchor?: number } | null>(null);
  const saveFlatPosition = (
    pos: { scrollTop: number; anchor?: number; reachedAnchor?: number; canAutoComplete?: boolean },
    userNavigated = false,
  ) => {
    if (!text) return;
    const snap = restoredTokenPosRef.current;
    // An exit capture whose measured position actually moved is navigation
    // even when the caller could not say so; an unchanged open+exit is not.
    const moved = !!snap && (pos.scrollTop !== snap.scrollTop || pos.anchor !== snap.anchor);
    const navigated = userNavigated || moved;
    // Post-reset exit captures are suppressed; post-reset navigation is not.
    if (resetSuppressedRef.current) {
      if (!navigated) return;
      resetSuppressedRef.current = false;
    }
    if (snap && pos.scrollTop === snap.scrollTop && pos.anchor === snap.anchor) return;
    // Anchor-less measurements (detached-DOM fallback) must never clobber a
    // snapshot anchor — they carry only a scrollTop copied from onScroll.
    if (pos.anchor === undefined && snap?.anchor !== undefined) return;
    lastTokenPosRef.current = pos;
    saveReadingProgress(text.id, -1, pos.scrollTop, undefined, pos.anchor, {
      reachedGlobalOffset: pos.reachedAnchor,
      totalChars: text.content.length,
      userNavigated: navigated,
      canAutoComplete: pos.canAutoComplete,
    });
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

  // Keyboard access to the hidden chrome and exit: the first Escape reveals
  // the overlay controls, the next one leaves the reader for the Library.
  // Guards: skip while typing (search inputs own their Escape), while a
  // dialog/popover/status arc is open (those own the first Escape), and while
  // the display-settings popover is up. onBack is kept in a ref so the
  // listener isn't re-created on every App re-render (the prop is an inline
  // arrow).
  const exitWithSaveRef = useRef<() => void>(() => {});
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The chaptered reader owns Escape while its two-tap selection mode is
      // active; it cancels the mode and prevents the default. Do not treat
      // that same event as "leave the reader".
      if (e.defaultPrevented) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // A dialog owns Escape only while it is OPEN. A dialog that is already
      // closing (Base UI keeps it mounted with data-closed during the 150ms
      // exit animation) must not swallow the key: pressing Escape right after
      // closing a word card has to reveal the reader controls, not do nothing.
      if (document.querySelector('[role="dialog"]:not([data-closed])')) return;
      if (document.querySelector('[data-slot="word-status-arc"]')) return;
      if (settingsOpen) return;
      // Copy mode: the first Escape just drops the native selection; the
      // next reveals the chrome (so the mode can be exited from the toggle).
      if (copyMode) {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim()) {
          sel.removeAllRanges();
          return;
        }
      }
      if (!chromeOpen) {
        if (!isAnnotationOpen && !quickMenu && !mobileInfo) setChromeOpen(true);
        return;
      }
      exitWithSaveRef.current();
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [chromeOpen, settingsOpen, isAnnotationOpen, copyMode, quickMenu, mobileInfo]);

  // Flat-token keyboard paging (chaptered books page in ChapterReader):
  // ArrowRight/PageDown/Space turn forward, ArrowLeft/PageUp/Shift+Space
  // back — with the chrome hidden or shown. Same typing/dialog guards as
  // the chaptered handler.
  useEffect(() => {
    if (text?.chapters?.length) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isAnnotationOpen || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      // Copy mode (P2-4): native selection owns the keyboard — Shift+Arrow
      // must extend the selection instead of paging. Escape is handled by
      // the separate chrome/exit effect and stays intact.
      if (copyModeRef.current) return;
      let dir: 1 | -1 | null = null;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) dir = 1;
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) dir = -1;
      if (!dir) return;
      e.preventDefault();
      const el = tokenScrollRef.current;
      if (el && !e.repeat) el.scrollBy({ top: dir * el.clientHeight * 0.9, behavior: 'smooth' });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAnnotationOpen, text?.id, text?.chapters?.length]);

  // Clean up long-press + hover-intent timers on unmount
  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) window.clearTimeout(longPressTimerRef.current);
      if (hoverIntentTimerRef.current !== null) window.clearTimeout(hoverIntentTimerRef.current);
      holdGuardRef.current?.release();
      holdGuardRef.current = null;
    };
  }, []);

  if (!text) return <div>{t('reading.textNotFound')}</div>;

  const langConfig = languages.find(l => l.id === text.language);

  // Chapter mode renders <ChapterReader>; the flat token view (and its cost)
  // is only needed for plain pasted texts.
  const hasChapters = !!text.chapters?.length;

  // Synchronous exit capture (data13 #3): the 400ms scroll debounce and the
  // passive unmount cleanup both run too late on a rapid scroll+exit (the
  // DOM is already detached when the cleanup measures). Capture the exact
  // position HERE, while connected, then leave. Chaptered books register
  // their capture into chapterCaptureRef. The passive cleanup below stays
  // as the safety net for any exit that bypasses every funnel; Android
  // hardware Back and browser-History Back now capture through
  // captureOnExitRef (registered just below) before navigating away.
  const chapterCaptureRef = useRef<(() => void) | null>(null);
  // ChapterReader registers its visible-passage capture here (§8); the flat
  // capture below reads the token anchor directly. Both snapshot at the
  // moment Brikky opens, so the attachment is the passage being read.
  const chapterContextRef = useRef<(() => ChatContextText | null) | null>(null);
  const captureFlatReadingContext = (): ChatContextText => ({
    id: text.id,
    title: text.title,
    language: text.language,
    excerpt: excerptFromOffset(text.content, tokenPosition()?.anchor ?? 0),
  });
  // Capture-only, no navigation: the flat/chaptered exact-position save
  // App's back paths invoke while this reader is still connected (see
  // captureOnExitRef). exitWithSave below is the reader's own funnel
  // (Escape / Back button); a second capture via App's goBack is a
  // write-free no-op (saveReadingProgress dedupes unchanged positions).
  const captureExitPosition = () => {
    if (hasChapters) {
      chapterCaptureRef.current?.();
    } else {
      const pos = tokenPosition();
      if (pos) saveFlatPosition(pos);
    }
  };
  // Register for App-level back paths (same pattern as ChapterReader's
  // captureOnExitRef above); cleared on unmount so a stale capture can
  // never fire into a detached reader.
  useEffect(() => {
    if (!captureOnExitRef) return;
    captureOnExitRef.current = captureExitPosition;
    return () => {
      if (captureOnExitRef.current === captureExitPosition) captureOnExitRef.current = null;
    };
  });
  const exitWithSave = () => {
    captureExitPosition();
    onBack();
  };
  exitWithSaveRef.current = exitWithSave;

  // "Mark as read" / "Reset reading progress" (Display settings popover):
  // the manual completion + reset paths for short texts. Reset also arms
  // the exit-save suppression shared with ChapterReader so leaving right
  // after a reset cannot resurrect the deleted entry.
  const handleMarkAsRead = () => {
    markTextAsRead(text.id);
    addToast(t('toasts.markedAsRead'));
    setSettingsOpen(false);
  };
  const handleResetProgress = () => {
    resetSuppressedRef.current = true;
    // Cancel the pending flat debounce too (P2-2): a pre-reset scroll
    // must not resurrect the entry within the 400ms window.
    if (tokenScrollTimerRef.current !== null) {
      window.clearTimeout(tokenScrollTimerRef.current);
      tokenScrollTimerRef.current = null;
    }
    setResetEpoch(epoch => epoch + 1);
    resetReadingProgress(text.id);
    setFlatPercent(0);
    lastTokenPosRef.current = null;
    const pos = tokenPosition();
    if (pos) restoredTokenPosRef.current = pos;
    addToast(t('toasts.readingProgressReset'));
    setSettingsOpen(false);
  };

  // Open-recency (data13 #3): stamp this text as opened the moment the
  // reader mounts — before any scroll-save can be deduped away (flat) or
  // dirty-gated (chaptered leave-save). Position is untouched when an
  // entry exists; a first-ever open creates a zero entry, so opening even
  // unchanged at 0% puts the text first on Home immediately.
  useEffect(() => {
    touchReadingProgress(text.id, hasChapters ? (progress?.chapterIndex ?? 0) : -1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text.id, hasChapters]);

  // Token mode: restore the saved position once the token view is mounted.
  // The character anchor wins (survives font/viewport changes); raw scrollTop
  // is the fallback for positions saved before anchors existed.
  useEffect(() => {
    if (hasChapters) return;
    const scroller = tokenScrollRef.current;
    const container = tokenContentRef.current;
    const finishRestore = () => {
      restoredTokenPosRef.current = tokenPosition();
      // Bottom-bar percent follows the restored viewport's visible end —
      // but only for scrollable texts; a 1-viewport text keeps its stored
      // (not-started 0%) display until the user acts.
      if (scroller && container && scroller.scrollHeight > scroller.clientHeight + 1 && text.content.length > 0) {
        const reached = tokenReachedAnchor(scroller, container);
        if (reached !== undefined) {
          setFlatPercent(Math.min(100, Math.round((reached / text.content.length) * 100)));
        }
      }
    };
    if (!scroller || !container || progress?.chapterIndex !== -1) {
      restoredTokenPosRef.current = tokenPosition();
      return;
    }
    if (progress.anchor != null) {
      // The anchor is the first visible word — i.e. the START of the line the
      // user stopped on. Bringing that word to the top of the viewport restores
      // the line; after a reflow the line may begin a few words earlier, so the
      // reader can land a little BEFORE the anchor but never past it.
      const el = elementAtTextOffset(container, progress.anchor, 'span[data-start]');
      if (el) {
        scrollElementToTop(scroller, el);
        finishRestore();
        return;
      }
    }
    if (progress.scrollTop) scroller.scrollTo({ top: progress.scrollTop });
    finishRestore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChapters]);

  // Token mode: report position on leave (and clear the debounce timer).
  // Safety net only (data13 #3): passive cleanups run after DOM detach, so
  // tokenPosition() falls back to lastTokenPosRef — kept fresh on scroll
  // below. The exact capture happens synchronously in exitWithSave.
  useEffect(() => {
    return () => {
      if (tokenScrollTimerRef.current !== null) window.clearTimeout(tokenScrollTimerRef.current);
      if (!hasChapters) {
        const pos = tokenPosition();
        if (pos) saveFlatPosition(pos);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasChapters]);

  // Split text into tokens (words and non-words)
  const tokens = useMemo(() => {
    if (hasChapters) return [];
    // Regex to match words (including unicode characters) and everything else.
    // Android RTL only: a ZWNJ-joined Persian/Arabic word is one token (see
    // lib/search wordTokenPattern) — the book wrapper and search index use
    // the same gate, so selection and search offsets stay aligned. Stored
    // text and existing annotation keys are untouched.
    const joinZwnj = isNativeAndroid && isRtl;
    const regex = new RegExp(
      `(${wordTokenPattern(joinZwnj)})|([^\\p{L}\\p{M}]+)`,
      'gu',
    );
    const matches = Array.from(text.content.matchAll(regex));
    return matches.map(match => ({
      text: match[0],
      isWord: !!match[1],
    }));
  }, [text.content, hasChapters, isRtl]);

  // Saved multi-word phrases located in the token stream (fuzzy word match,
  // longest wins). Drives phrase run grouping + unit highlighting below.
  const phraseMatches = useMemo(
    () => findPhraseMatches(tokens, vocabulary, text.language),
    [tokens, vocabulary, text.language],
  );

  // Derived recognition index (BRK-04): maps folded surface forms (including
  // parent entries' `forms[]`) to their owning vocabulary entry.
  const recognitionIndex = useMemo(
    () => buildRecognitionIndex(vocabulary, text.language),
    [vocabulary, text.language],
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

  // --- BRK-01 shared reading selection (flat surface) -------------------------
  // Paragraph-block index per token: a separator containing a blank line
  // (\n\n) starts a new block, and selection extension clamps inside it.
  const blockIndexByToken = useMemo(() => {
    const out: number[] = new Array(tokens.length).fill(0);
    let block = 0;
    for (let i = 0; i < tokens.length; i++) {
      if (!tokens[i].isWord && /\n\s*\n/.test(tokens[i].text)) block++;
      out[i] = block;
    }
    return out;
  }, [tokens]);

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
    enabled: !copyMode && !hasChapters,
    suspended: isAnnotationOpen || cardsOpen || androidBrikkyOpen,
    getSpans: () => tokenContentRef.current
      ? Array.from(tokenContentRef.current.querySelectorAll<HTMLElement>('span[data-start]'))
      : [],
    getContainer: () => tokenContentRef.current,
    getScroller: () => tokenScrollRef.current,
    getBlockKey: (el) => String(blockIndexByToken[Number(el.dataset.start)] ?? 0),
    selectedClass: 'token-selected',
    language: text.language,
    vocabulary,
    aiExplainVisible: settings.ai.enabled,
    aiExplainMuted: settings.ai.enabled && !aiRequestable,
    onTranslate: (snap) => openExpressionDialog(snap, 'translation', aiRequestable),
    onExplain: (snap) => {
      setOccurrenceContext(snap.sentence);
      setChatReadingContext({
        id: text.id,
        title: text.title,
        language: text.language,
        excerpt: snap.passage.slice(0, 700),
      });
      setAndroidBrikkyOpen(true);
    },
    onSaveExpression: (snap) => openExpressionDialog(snap, 'expression', false),
    onCreateCards: (snap) => {
      setCardsSelection({
        text: snap.passage,
        language: text.language,
        textId: text.id,
        textTitle: text.title,
      });
      setCardsOpen(true);
    },
  });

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

  const handleQuickStatus = (word: string, status: LearningStatus) => {
    const resolved = resolveRecognizedWord(vocabulary, word, text.language, recognitionIndex);
    const targetWord = resolved?.viaForm ? resolved.entry.word : word;
    saveWord(targetWord, text.language, { status, sourceTextId: text.id });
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

  const cancelLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleWordPointerDown = (e: React.PointerEvent<HTMLSpanElement>, word: string) => {
    // Copy mode: native selection owns the gesture — no long-press arc, no
    // hold guard, no tap handling on words.
    if (copyModeRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    lastPointerWasTouchRef.current = e.pointerType === 'touch';
    // React nulls `currentTarget` after the handler returns, so capture it now
    // for use inside the long-press timer.
    const target = e.currentTarget;
    cancelLongPress();
    // Reset the suppression flag at the start of a fresh interaction so a
    // long-press can't swallow the user's next tap.
    suppressClickRef.current = false;
    const startPoint = { x: e.clientX, y: e.clientY };
    longPressStartRef.current = startPoint;
    // Android WebView locks touch-action at touchstart: arm the hold guard NOW
    // (not when the ring mounts 450ms later) so jitter during the hold cannot
    // start a scroll takeover. Escaping the jitter radius cancels the
    // long-press and hands the gesture back to normal scrolling.
    holdGuardRef.current?.release();
    holdGuardRef.current =
      isNativeAndroid && e.pointerType === 'touch'
        ? armTouchHoldGuard(startPoint, () => {
            cancelLongPress();
            longPressStartRef.current = null;
          })
        : null;
    longPressTimerRef.current = window.setTimeout(() => {
      holdGuardRef.current?.engage();
      const clipRect = tokenScrollRef.current?.getBoundingClientRect();
      const anchor = getAnchorRectAtPoint(target, startPoint, clipRect);
      const highlightRects = getElementFragmentRects(target, clipRect);
      setMobileInfo(null);
      // BRK-01 seed: the pressed run (whole saved phrase when applicable)
      // becomes the selection seed while the status ring is up; grading
      // discards it, a plain release keeps it (see arc onClose below).
      selection.beginSeed(target);
      setQuickMenu({
        word,
        anchor,
        highlightRects,
        pressPoint: startPoint,
      });
      suppressClickRef.current = true;
    }, 450);
  };

  const handleWordPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (copyModeRef.current) return;
    const start = longPressStartRef.current;
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > HOLD_JITTER_PX) {
      longPressStartRef.current = null;
      cancelLongPress();
    }
  };

  const handleWordPointerUp = () => {
    cancelLongPress();
    longPressStartRef.current = null;
    holdGuardRef.current?.release();
    holdGuardRef.current = null;
    // If a long-press opened the menu, suppressClickRef stays true so the
    // click that follows this pointerup is swallowed; the next pointerdown
    // resets it for the fresh interaction.
  };

  // --- Drag-select → BRK-01 unified selection (mouse/pen) -------------------
  // The shared hook owns the range; releasing a ≥6px drag activates the
  // selection with handles + action bar instead of jumping into the dialog.

  const handleContentPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
    if (e.button !== 0) return;
    const el = e.target instanceof Element
      ? e.target.closest('span[data-start]') as HTMLElement | null
      : null;
    if (!el) return;
    dragStartCoordsRef.current = { x: e.clientX, y: e.clientY };
    dragAnchorElRef.current = el;
    // beginDrag is deferred to the first ≥6px move (in the move handler):
    // a plain click must not clobber an active selection before tap-extend.
  };

  const handleContentPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    // A REAL mouse move (synthesized compatibility events after a tap do not
    // produce pointermove) re-enables hover on hybrid touch+mouse devices.
    if (e.pointerType !== 'touch') lastPointerWasTouchRef.current = false;
    if (!dragStartCoordsRef.current) return;
    if (Math.hypot(e.clientX - dragStartCoordsRef.current.x, e.clientY - dragStartCoordsRef.current.y) < 6) return;
    const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
    const el = under?.closest?.('span[data-start]') as HTMLElement | null;
    if (!el) return;
    if (!selection.isDragging && dragAnchorElRef.current) selection.beginDrag(dragAnchorElRef.current);
    selection.dragTo(el);
  };

  const handleContentPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = dragStartCoordsRef.current;
    dragStartCoordsRef.current = null;
    dragAnchorElRef.current = null;
    if (!selection.isDragging) return;
    const moved = !!start && Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 6;
    if (moved) suppressClickRef.current = true; // swallow the click that follows the drag
    selection.endDrag(moved);
  };

  const handleContentPointerCancel = () => {
    dragStartCoordsRef.current = null;
    selection.endDrag(false);
  };

  // --- Copy mode: native selection -----------------------------------------
  // The browser/Android WebView owns selection gestures, handles and the
  // context menu. We only OBSERVE window.getSelection() to offer the
  // non-blocking action bar (Copy / Annotate / Create cards / Ask Brikky)
  // for a non-empty selection inside the reader prose. The selected string
  // is the rendered prose itself, so punctuation, paragraph breaks,
  // Unicode/ZWNJ and RTL order come through exactly, with no markup or
  // extra characters from vocabulary coloring.

  useEffect(() => {
    if (!copyMode || hasChapters) return;
    const update = () => {
      const container = tokenContentRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
        setCopySelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      // Gate A-G02: visible-prose extraction only (hidden/script/non-prose
      // subtrees excluded) — never raw sel.toString().
      const selected = visibleTextFromRange(range, container);
      if (!selected.trim() || !container.contains(range.commonAncestorContainer)) {
        setCopySelection(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) {
        setCopySelection(null);
        return;
      }
      setCopySelection({ text: selected, rect });
    };
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, [copyMode, hasChapters]);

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
      const annotation = resolveRecognizedWord(vocabulary, word, text.language, recognitionIndex)?.entry;
      const status = annotation?.status;

      return (
        <span key={run.start} className="relative inline">
          <span
            data-start={run.start}
            data-end={run.end}
            onClick={(e) => {
              if (copyModeRef.current) return;
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              // BRK-01: with a selection active, tapping another word extends
              // it (same-block clamp) instead of opening popup/editor.
              if (selection.handleTapExtend(e.currentTarget)) return;
              // Capture the word's box now (the tap may be deferred for the
              // double-tap window) so the info popup can anchor to it.
              const rect = getAnchorRectAtPoint(
                e.currentTarget,
                { x: e.clientX, y: e.clientY },
                tokenScrollRef.current?.getBoundingClientRect(),
              );
              lastTapAnchorRef.current = rect;
              setOccurrenceContext(sentenceAtDomElement(e.currentTarget) || undefined);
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
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch') handleWordPointerUp();
            }}
            onMouseEnter={(e) => {
              if (copyModeRef.current) return;
              // Hover tooltip suppressed while a BRK-01 selection is active.
              if (selection.hasSelection) return;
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
              // Copy mode: never preventDefault — the native/Android context
              // menu owns right-click/long-press here.
              if (copyModeRef.current) return;
              e.preventDefault();
              if (lastPointerWasTouchRef.current || (e.nativeEvent as PointerEvent).pointerType === 'touch') {
                return;
              }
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
  }, [runs, tokens, vocabulary, recognitionIndex, text.id, text.language]);

  const hoveredResolved = hoveredWord
    ? resolveRecognizedWord(vocabulary, hoveredWord.word, text.language, recognitionIndex)
    : undefined;
  const hoveredAnnotation = hoveredResolved?.entry;
  // Ignored words are opted out of learning — no hover tooltip for them.
  const hoverShown = hoveredAnnotation && hoveredAnnotation.status !== 'ignore'
    ? hoveredAnnotation
    : undefined;
  const mobileResolved = mobileInfo
    ? resolveRecognizedWord(vocabulary, mobileInfo.word, text.language, recognitionIndex)
    : undefined;
  const mobileAnnotation = mobileResolved?.entry;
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
    <div
      data-reader-platform={isNativeAndroid ? 'android' : 'web'}
      aria-keyshortcuts="Escape"
      className="android-reader relative flex flex-col h-full bg-background"
    >
      {/* Discoverable keyboard access to the hidden chrome: Escape reveals
          the controls, a second Escape leaves (handler above). */}
      <span className="sr-only">{t('reading.escapeShowsControls')}</span>
      {/* Reading Header — part of the tap-to-toggle overlay toolbar on every
          platform: hidden while reading, shown with the bottom navigation.
          It always overlays (absolute) so toggling never reflows the page
          underneath — no pagination or scroll jump. */}
      {chromeOpen && (
      <div data-slot="reader-chrome-top" dir={isRtl ? 'rtl' : undefined} className="app-top-bar absolute inset-x-0 top-0 z-40 border-b border-hairline bg-background px-2 sm:px-6 flex items-center justify-between gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-4">
          <Button variant="ghost" onClick={exitWithSave} className="h-11 shrink-0 gap-2 px-2 sm:px-4" aria-label={t('reading.backToLibraryAria')}>
            {isRtl ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            <span className="hidden sm:inline">{t('common.back')}</span>
          </Button>
          <h3 dir={isRtl ? 'auto' : undefined} className="min-w-0 truncate text-sm font-semibold tracking-tight-apple sm:text-lg md:max-w-md">{text.title}</h3>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {/* No permanent chat symbol in the open header on any platform:
              the reader's one contextual Brikky entry lives in the Display
              settings menu below (F3), with the same current-text context
              and onConfigureAi opt-in flow the header button had. */}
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
          {/* Copy mode toggle — both readers: flat texts here, chaptered
              books via the copyMode prop passed to ChapterReader below.
              Native selection handles the gesture; this button only flips
              the mode (and never saves/resets the reading position). */}
          <Button
            variant={copyMode ? 'default' : 'ghost'}
            size="icon"
            onClick={() => {
              setCopyModeActive(!copyMode);
              // BRK-01: entering Copy Mode clears any reading selection.
              if (!copyMode) selection.clearSelection();
            }}
            aria-label={copyMode ? t('reading.exitCopyMode') : t('reading.enterCopyMode')}
          >
            <Copy className="h-4 w-4" />
          </Button>
          <Popover open={settingsOpen} onOpenChange={setSettingsOpen}>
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
                <div className="border-t border-hairline pt-2 space-y-2">
                  <Button
                    variant="ghost"
                    data-slot="reader-mark-read"
                    className="min-h-12 w-full justify-start gap-2"
                    onClick={handleMarkAsRead}
                  >
                    <Check className="h-5 w-5" />
                    {t('reading.markAsRead')}
                  </Button>
                  <Button
                    variant="ghost"
                    data-slot="reader-reset-progress"
                    className="min-h-12 w-full justify-start gap-2"
                    onClick={handleResetProgress}
                  >
                    <RotateCcw className="h-5 w-5" />
                    {t('reading.resetReadingProgress')}
                  </Button>
                </div>
                <div className="border-t border-hairline pt-2" data-slot="reader-brikky-menu">
                  <Button
                    variant="ghost"
                    data-slot="reader-brikky"
                    className="min-h-12 w-full justify-start gap-2"
                    aria-label={`${chatText(settings.uiLocale, 'askAboutReading')}: ${text.title}`}
                    onClick={() => {
                      setChatReadingContext(hasChapters ? chapterContextRef.current?.() ?? null : captureFlatReadingContext());
                      setSettingsOpen(false);
                      setAndroidBrikkyOpen(true);
                    }}
                  >
                    <MessageCircle className="h-5 w-5" />
                    {chatText(settings.uiLocale, 'title')}
                  </Button>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      )}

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
            onProgress={(chapterIndex, scrollTop, pageIndex, anchor, meta) =>
              saveReadingProgress(text.id, chapterIndex, scrollTop, pageIndex, anchor, meta)
            }
            copyMode={copyMode}
            onCopyModeChange={setCopyModeActive}
            suppressProgressRef={resetSuppressedRef}
            resetEpoch={resetEpoch}
            chromeOpen={chromeOpen}
            captureOnExitRef={chapterCaptureRef}
            captureReadingContextRef={chapterContextRef}
            onAskBrikky={(occurrenceExcerpt) => {
              const captured = chapterContextRef.current?.() ?? null;
              setChatReadingContext(
                captured
                  ? { ...captured, excerpt: occurrenceExcerpt || captured.excerpt }
                  : occurrenceExcerpt
                    ? { id: text.id, title: text.title, language: text.language, excerpt: occurrenceExcerpt }
                    : null,
              );
              setAndroidBrikkyOpen(true);
            }}
            onToggleChrome={toggleChrome}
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
        // No card chrome around the page on any platform — the immersive
        // prose class owns the margins (see index.css .android-reader).
        className="flex-1 overflow-auto p-0"
        onPointerDownCapture={() => {
          suppressClickRef.current = false;
        }}
        onClick={(e) => {
          if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
          }
          if (quickMenu || mobileInfo) return;
          // A tap/click that lands on empty page/margins (never on a word —
          // word taps run their own handler first) toggles the toolbar. In
          // copy mode this still applies to margin taps (the only way back
          // to the toggle), but a click that ends a text selection or lands
          // on prose never toggles.
          if (copyMode && window.getSelection() && !window.getSelection()?.isCollapsed) return;
          if (e.target instanceof Element && e.target.closest('span[data-start]')) return;
          // BRK-01: tapping outside any word clears the selection and
          // swallows the tap (no chrome toggle).
          if (selection.hasSelection) {
            selection.clearSelection();
            return;
          }
          toggleChrome();
        }}
        onScroll={() => {
          if (!copyModeRef.current) {
            setQuickMenu(null);
            setMobileInfo(null);
            setHoveredWord(null);
            dragStartCoordsRef.current = null;
            // Scrolled reader: scrolling clears the BRK-01 selection (but
            // not mid handle-drag, whose auto-scroll must keep the range).
            selection.clearForScroll();
          }
          if (tokenScrollRef.current) {
            const el = tokenScrollRef.current;
            const max = el.scrollHeight - el.clientHeight;
            const reached = tokenReachedAnchor(el, tokenContentRef.current);
            // Bottom-bar percent = furthest content actually seen (visible
            // end), which unlike raw scrollTop/max stays meaningful for
            // texts slightly taller than one viewport. The STORED progress
            // is monotonic (see saveReadingProgress); this indicator
            // follows the current viewport.
            setFlatPercent(
              reached !== undefined && text.content.length > 0
                ? Math.min(100, Math.round((reached / text.content.length) * 100))
                : max > 0 ? Math.min(100, Math.round((el.scrollTop / max) * 100)) : 0,
            );
            // Keep the fallback ref's scrollTop fresh every scroll event so
            // the passive unmount save (detached DOM) never rewinds more
            // than the anchor's debounce age. Anchor stays from the debounce.
            lastTokenPosRef.current = {
              scrollTop: el.scrollTop,
              anchor: lastTokenPosRef.current?.anchor,
              reachedAnchor: lastTokenPosRef.current?.reachedAnchor,
            };
          }
          if (tokenScrollTimerRef.current !== null) window.clearTimeout(tokenScrollTimerRef.current);
          tokenScrollTimerRef.current = window.setTimeout(() => {
            const pos = tokenPosition();
            if (!pos) return;
            saveFlatPosition(pos, true);
          }, 400);
        }}
      >
        <div
          ref={tokenContentRef}
          data-slot="reader-content"
          dir={isRtl ? 'rtl' : undefined}
          lang={text.language}
          className={cn(
            'android-reader-prose max-w-3xl mx-auto',
            copyMode ? 'copy-mode-selectable' : 'select-none',
          )}
          style={{
            fontSize: `${settings.fontSize}px`,
            lineHeight: settings.lineHeight,
            fontFamily: 'serif',
            // Copy mode: native selection with normal scrolling — touchAction
            // is deliberately left alone (never 'none') so the browser keeps
            // panning/scrolling and owns selection gestures end to end.
            ...(copyMode ? {
              userSelect: 'text' as const,
              WebkitUserSelect: 'text' as const,
              WebkitTouchCallout: 'default' as const,
            } : {}),
          }}
          onPointerDown={copyMode ? undefined : handleContentPointerDown}
          onPointerMove={copyMode ? undefined : handleContentPointerMove}
          onPointerUp={copyMode ? undefined : handleContentPointerUp}
          onPointerCancel={copyMode ? undefined : handleContentPointerCancel}
          onPointerLeave={copyMode ? undefined : handleContentPointerUp}
        >
          {tokenNodes}
        </div>
      </div>
      )}

      {/* Flat-text bottom chrome: a quiet position indicator while reading;
          the full navigation (prev/next page + position seek) joins it when
          the toolbar is toggled on. Chaptered books get theirs from
          ChapterReader. */}
      {!hasChapters && (chromeOpen ? (
        <div data-slot="reader-chrome-bottom" dir={isRtl ? 'rtl' : undefined} className="reader-bottom-safe fixed inset-x-0 z-30 rounded-control border border-hairline bg-background px-3 py-2 brick-shadow">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost" size="sm" className="gap-1"
              aria-label={t('common.prev')}
              onClick={() => tokenScrollRef.current?.scrollBy({ top: -tokenScrollRef.current.clientHeight * 0.9, behavior: 'smooth' })}
            >
              {isRtl ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
            </Button>
            <span className="flex-1 text-center text-xs font-medium text-muted-foreground"><bdi>{flatPercent}%</bdi></span>
            <Button
              variant="ghost" size="sm" className="gap-1"
              aria-label={t('common.next')}
              onClick={() => tokenScrollRef.current?.scrollBy({ top: tokenScrollRef.current.clientHeight * 0.9, behavior: 'smooth' })}
            >
              {isRtl ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </Button>
          </div>
          <Slider
            // RTL: the container's dir=rtl mirrors the bar and the slider
            // primitive lays out in that direction itself (0% at the right
            // end) — values stay logical, no inversion (see ChapterReader).
            value={[flatPercent]}
            min={0}
            max={100}
            step={1}
            aria-label={t('reading.positionAria')}
            onValueChange={(val) => {
              const el = tokenScrollRef.current;
              if (!el) return;
              const pct = Array.isArray(val) ? val[0] : val;
              const max = el.scrollHeight - el.clientHeight;
              el.scrollTo({ top: (pct / 100) * Math.max(max, 0) });
            }}
          />
        </div>
      ) : (
        <div data-slot="reader-position" className="reader-bottom-safe pointer-events-none fixed inset-x-0 z-30 rounded-full bg-background/50 px-2.5 py-1 text-center text-[11px] font-medium text-muted-foreground">
          <bdi>{flatPercent}%</bdi>
        </div>
      ))}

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
            encounteredWord={hoveredResolved?.viaForm ? hoveredWord.word : undefined}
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
            encounteredWord={mobileResolved?.viaForm ? mobileInfo.word : undefined}
            onActivate={() => {
              const word = mobileInfo.word;
              setMobileInfo(null);
              setSelectedWord(word);
              setAnnotationExpressionMode(false);
              setAutoTranslateOnOpen(false);
              setIsAnnotationOpen(true);
            }}
            onAskBrikky={() => {
              // §9: ask about this exact occurrence — its tapped sentence
              // outranks the visible-passage capture (§8 precedence 2).
              const captured = captureFlatReadingContext();
              setChatReadingContext({ ...captured, excerpt: occurrenceContext || captured.excerpt });
              setMobileInfo(null);
              setAndroidBrikkyOpen(true);
            }}
            onDismiss={() => setMobileInfo(null)}
          />
        )}
      </AnimatePresence>

      <WordStatusArc
        anchor={quickMenu?.anchor ?? null}
        highlightRects={quickMenu?.highlightRects}
        pressPoint={quickMenu?.pressPoint}
        word={quickMenu?.word ?? ''}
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

      {/* Copy-mode banner (both readers): a quiet reminder that native
          selection owns the gesture. Pointer-transparent so it never
          interferes with selection handles or scrolling. */}
      {copyMode && (
        <div data-slot="copy-mode-banner" role="status" className="pointer-events-none fixed inset-x-0 top-16 z-30 flex justify-center px-4">
          <span className="rounded-full border border-hairline bg-background/90 px-3 py-1 text-xs font-medium text-muted-foreground shadow-sm">
            {t('reading.copyModeBanner')}
          </span>
        </div>
      )}

      {/* Native-selection action bar (copy mode): appears only for a
          non-empty native selection inside the prose; it never blocks the
          selection handles or the system context menu. */}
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
              void navigator.clipboard?.writeText(copySelection.text).catch(() => undefined);
              // Stay in copy mode: clear this selection so another passage
              // can be picked right away.
              clearNativeSelection();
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
              // A drag selection is not a tapped occurrence: never leak the
              // previous tap's sentence into its dialog (§10).
              setOccurrenceContext(undefined);
              // BRK-01: multi-word Copy Mode passages open expression mode;
              // a single word keeps the single-word dialog.
              const normalizedCopy = normalizeExpressionForSave(copySelection.text);
              const multiWord = normalizedCopy.includes(' ');
              setSelectedWord(multiWord ? normalizedCopy : copySelection.text.trim());
              setAnnotationExpressionMode(multiWord);
              setAnnotationFocus('expression');
              setAutoTranslateOnOpen(false);
              setIsAnnotationOpen(true);
              setCopyModeActive(false);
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
              // §23 explicit selection → card preview. Generate stays a
              // separate tap inside the dialog; nothing is saved automatically.
              setCardsSelection({
                text: copySelection.text,
                language: text.language,
                textId: text.id,
                textTitle: text.title,
              });
              setCopyModeActive(false);
              setCardsOpen(true);
            }}
            aria-label={t('reading.createCardsAria')}
            className="h-8 w-8"
          >
            <Sparkles className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              // §9 passage action: ask Brikky about the explicitly selected
              // passage only after this tap — selection alone sends nothing.
              setChatReadingContext({
                id: text.id,
                title: text.title,
                language: text.language,
                excerpt: copySelection.text.slice(0, 700),
              });
              setCopyModeActive(false);
              setAndroidBrikkyOpen(true);
            }}
            aria-label={`${chatText(settings.uiLocale, 'askAboutReading')}: ${text.title}`}
            className="h-8 w-8"
          >
            <MessageCircle className="h-4 w-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              clearNativeSelection();
            }}
            aria-label={t('reading.dismissAria')}
            className="h-8 w-8"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Keep the dialog mounted when the reading menu closes. */}
      <BrikkyChatDialog
        open={androidBrikkyOpen}
        onOpenChange={setAndroidBrikkyOpen}
        currentTextId={textId}
        readingContext={chatReadingContext}
        onConfigure={onConfigureAi}
      />

      <AiCardsDialog
        open={cardsOpen}
        onOpenChange={setCardsOpen}
        onConfigureAi={onConfigureAi}
        selection={cardsSelection}
      />

      {/* BRK-01 selection handles + action bar (flat surface) */}
      {!hasChapters && selection.selectionUI}

      {/* Annotation Dialog (shared with the chapter reader) */}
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
        texts={texts}
        autoTranslateOnOpen={autoTranslateOnOpen}
        expressionMode={annotationExpressionMode}
        focusField={annotationFocus}
        onSaved={({ updated }) => {
          addToast(t(updated ? 'toasts.expressionUpdated' : 'toasts.expressionSaved'));
          selection.clearSelection();
        }}
        onSave={(word, annotation) => {
          saveWord(word, text.language, { ...annotation, sourceTextId: text.id });
        }}
      />
    </div>
  );
}

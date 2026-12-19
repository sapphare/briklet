import { createElement, Fragment, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ExpressionSelectionBar, { type SelectionBarRect } from '../components/ExpressionSelectionBar';
import SelectionHandles, { type SelectionHandlePosition } from '../components/SelectionHandles';
import {
  buildRunGroups,
  clampOrdinalToBlock,
  expressionFromPassage,
  extractExpressionText,
  selectionBlockBounds,
  selectionBounds,
  selectionReducer,
  type SelectionRange,
} from '../lib/readerSelection';
import { findVocabularyMatch } from '../lib/vocab';
import { getElementFragmentRects } from '../lib/pointer';
import { sentenceAtDomElement } from '../lib/ai/contextBuilder';
import type { WordAnnotation } from '../types';

export interface ReaderSelectionSnapshot {
  passage: string;
  expression: string;
  sentence?: string;
}

type SelectionMode = 'none' | 'seed' | 'active' | 'dragging' | 'two-tap-armed' | 'two-tap-anchored';

const BLOCK_SELECTOR =
  'p,div,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,pre,section,article,figure,header,footer,aside,main';
const HINT_SEEN_KEY = 'briklet_selection_hint_seen';

export interface UseReaderSelectionOptions {
  /** False in Copy Mode: every gesture is inert, selection cleared. */
  enabled: boolean;
  /** A dialog is open: handles/bar hide, the selection itself persists. */
  suspended?: boolean;
  getSpans: () => HTMLElement[];
  getContainer?: () => HTMLElement | null;
  getScroller?: () => HTMLElement | null;
  /** Flat-reader paragraph breaks are token separators, not elements: the
      reader supplies block keys (e.g. newline-break index per token). */
  getBlockKey?: (el: HTMLElement, spanIndex: number) => string;
  selectedClass: string;
  language: string;
  vocabulary: Record<string, WordAnnotation>;
  aiExplainVisible: boolean;
  aiExplainMuted: boolean;
  onTranslate: (snapshot: ReaderSelectionSnapshot) => void;
  onExplain: (snapshot: ReaderSelectionSnapshot) => void;
  onSaveExpression: (snapshot: ReaderSelectionSnapshot) => void;
  onCreateCards: (snapshot: ReaderSelectionSnapshot) => void;
}

/**
 * The ONE BRK-01 gesture controller shared by both readers (RECONCILED D1):
 * long-press seed → WordStatusArc coexistence, desktop drag, tap-to-extend,
 * 44px handles, the unified action bar, two-tap "Select passage", Escape /
 * Shift+Arrow / Shift+click extension, and Android Back. Readers keep their
 * own rendering, tap/double-tap, paging and Copy Mode logic and call the
 * small imperative API from their existing handlers; all selection state,
 * painting (imperative class toggles — the token stream never re-renders),
 * handle geometry and the bar live here.
 */
export function useReaderSelection(options: UseReaderSelectionOptions) {
  const { t } = useTranslation();
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [mode, setMode] = useState<SelectionMode>('none');
  const [range, setRange] = useState<SelectionRange | null>(null);
  const [snapshot, setSnapshot] = useState<ReaderSelectionSnapshot | null>(null);
  const [barRect, setBarRect] = useState<SelectionBarRect | null>(null);
  const [startHandle, setStartHandle] = useState<SelectionHandlePosition | null>(null);
  const [endHandle, setEndHandle] = useState<SelectionHandlePosition | null>(null);
  const [showHint, setShowHint] = useState(false);

  const modeRef = useRef<SelectionMode>('none');
  const rangeRef = useRef<SelectionRange | null>(null);
  const spansRef = useRef<HTMLElement[]>([]);
  const groupsRef = useRef<HTMLElement[][]>([]);
  const runOfSpanRef = useRef(new Map<HTMLElement, number>());
  const spanIndexOfRef = useRef(new Map<HTMLElement, number>());
  const paintedRef = useRef(new Set<HTMLElement>());
  const blockIdsRef = useRef(new WeakMap<Element, string>());
  const blockSeqRef = useRef(0);
  const dragMovedRef = useRef(false);
  const handleDragRef = useRef<{ end: 'start' | 'end'; pointerId: number } | null>(null);
  const hintTimerRef = useRef<number | null>(null);

  const setModeBoth = useCallback((next: SelectionMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);
  const setRangeBoth = useCallback((next: SelectionRange | null) => {
    rangeRef.current = next;
    setRange(next);
  }, []);

  const refreshSpans = useCallback((force = false) => {
    const spans = optionsRef.current.getSpans();
    const cached = spansRef.current;
    if (
      !force &&
      cached.length === spans.length &&
      cached[0] === spans[0] &&
      cached[cached.length - 1] === spans[spans.length - 1]
    ) {
      return;
    }
    spansRef.current = spans;
    groupsRef.current = buildRunGroups(spans);
    runOfSpanRef.current = new Map();
    spanIndexOfRef.current = new Map();
    spans.forEach((span, i) => spanIndexOfRef.current.set(span, i));
    groupsRef.current.forEach((group, run) => group.forEach(span => runOfSpanRef.current.set(span, run)));
  }, []);

  const resolveRun = useCallback((input: Element | null | undefined): number => {
    if (!input) return -1;
    refreshSpans();
    const direct = runOfSpanRef.current.get(input as HTMLElement);
    if (direct !== undefined) return direct;
    const span = (input as HTMLElement).closest?.('span[data-start],span[data-word]') as HTMLElement | null;
    return span ? (runOfSpanRef.current.get(span) ?? -1) : -1;
  }, [refreshSpans]);

  const blockKeys = useCallback((): string[] => {
    refreshSpans();
    const getBlockKey = optionsRef.current.getBlockKey;
    return groupsRef.current.map(group => {
      const el = group[0];
      if (getBlockKey) return getBlockKey(el, spanIndexOfRef.current.get(el) ?? 0);
      const block = el.closest(BLOCK_SELECTOR) ?? el.ownerDocument?.documentElement ?? el;
      let id = blockIdsRef.current.get(block);
      if (!id) {
        id = `b${++blockSeqRef.current}`;
        blockIdsRef.current.set(block, id);
      }
      return id;
    });
  }, [refreshSpans]);

  const paint = useCallback(() => {
    const selectedClass = optionsRef.current.selectedClass;
    const current = rangeRef.current;
    refreshSpans();
    const groups = groupsRef.current;
    const wanted = new Set<HTMLElement>();
    if (current && groups.length > 0) {
      const { lo, hi } = selectionBounds(current);
      for (let r = Math.max(0, lo); r <= Math.min(hi, groups.length - 1); r++) {
        groups[r].forEach(span => wanted.add(span));
      }
    }
    for (const el of paintedRef.current) {
      if (!wanted.has(el)) {
        el.classList.remove(selectedClass);
        delete el.dataset.expressionSelected;
      }
    }
    for (const el of wanted) {
      el.classList.add(selectedClass);
      el.dataset.expressionSelected = 'true';
    }
    paintedRef.current = wanted;
  }, [refreshSpans]);

  const maybeShowHint = useCallback(() => {
    try {
      if (window.sessionStorage.getItem(HINT_SEEN_KEY)) return;
    } catch {
      return;
    }
    setShowHint(true);
    if (hintTimerRef.current !== null) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => {
      setShowHint(false);
      try { window.sessionStorage.setItem(HINT_SEEN_KEY, '1'); } catch { /* private mode */ }
    }, 4000);
  }, []);

  const hideHint = useCallback(() => {
    setShowHint(false);
    if (hintTimerRef.current !== null) {
      window.clearTimeout(hintTimerRef.current);
      hintTimerRef.current = null;
    }
    try { window.sessionStorage.setItem(HINT_SEEN_KEY, '1'); } catch { /* private mode */ }
  }, []);

  const clearSelection = useCallback(() => {
    setRangeBoth(null);
    setModeBoth('none');
    setSnapshot(null);
    setBarRect(null);
    setStartHandle(null);
    setEndHandle(null);
    handleDragRef.current = null;
    dragMovedRef.current = false;
    if (showHint) hideHint();
    paint();
  }, [setModeBoth, setRangeBoth, paint, showHint, hideHint]);

  // Paint + derive snapshot/geometry whenever the range or phase changes.
  useEffect(() => {
    paint();
    if (!range || groupsRef.current.length === 0) {
      setSnapshot(null);
      setBarRect(null);
      setStartHandle(null);
      setEndHandle(null);
      return;
    }
    const groups = groupsRef.current;
    const { lo, hi } = selectionBounds(range);
    const firstSpan = groups[Math.max(0, lo)]?.[0];
    const lastGroup = groups[Math.min(hi, groups.length - 1)];
    const lastSpan = lastGroup?.[lastGroup.length - 1];
    if (!firstSpan || !lastSpan) return;

    let passage = '';
    try {
      passage = extractExpressionText(firstSpan, lastSpan);
    } catch {
      passage = '';
    }
    let sentence: string | undefined;
    try {
      sentence = sentenceAtDomElement(firstSpan) || undefined;
    } catch {
      sentence = undefined;
    }
    setSnapshot({ passage, expression: expressionFromPassage(passage), sentence });

    // Union rect + handle anchors from line-fragment rects (wrapped runs).
    let uLeft = Infinity, uTop = Infinity, uRight = -Infinity, uBottom = -Infinity;
    for (let r = Math.max(0, lo); r <= Math.min(hi, groups.length - 1); r++) {
      for (const span of groups[r]) {
        const rect = span.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) continue;
        uLeft = Math.min(uLeft, rect.left);
        uTop = Math.min(uTop, rect.top);
        uRight = Math.max(uRight, rect.right);
        uBottom = Math.max(uBottom, rect.bottom);
      }
    }
    if (Number.isFinite(uLeft)) {
      setBarRect({ left: uLeft, top: uTop, right: uRight, bottom: uBottom });
    }

    const isRtlBlock = (el: HTMLElement): boolean => {
      const block = el.closest(BLOCK_SELECTOR) ?? el;
      return window.getComputedStyle(block).direction === 'rtl';
    };
    const clampPos = (x: number, y: number): SelectionHandlePosition => ({
      x: Math.max(8, Math.min(x, window.innerWidth - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - 8)),
    });
    const firstFrag = getElementFragmentRects(firstSpan)[0];
    const lastFrags = getElementFragmentRects(lastSpan);
    const lastFrag = lastFrags[lastFrags.length - 1];
    if (firstFrag) {
      setStartHandle(clampPos(isRtlBlock(firstSpan) ? firstFrag.right : firstFrag.left, firstFrag.bottom));
    }
    if (lastFrag) {
      setEndHandle(clampPos(isRtlBlock(lastSpan) ? lastFrag.left : lastFrag.right, lastFrag.bottom));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, mode, paint]);

  // Copy Mode entry (enabled=false) clears any reading selection.
  const enabled = options.enabled;
  useEffect(() => {
    if (!enabled) clearSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  // Escape / Shift+Arrow capture handling beats the readers' bubble-phase
  // page/exit handlers while a selection exists (D1).
  const suspended = !!options.suspended;
  const interactionActive = enabled && mode !== 'none';
  useEffect(() => {
    if (!interactionActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape') {
        if (suspended || document.querySelector('[role="dialog"]:not([data-closed])')) return;
        // The status ring owns Escape while open: its dismiss close clears
        // the seed through the reader, so let the event reach it.
        if (document.querySelector('[data-slot="word-status-arc"]')) return;
        e.preventDefault();
        e.stopPropagation();
        clearSelection();
        return;
      }
      if (e.shiftKey && modeRef.current === 'active' && !suspended && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        e.stopPropagation();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        const current = rangeRef.current;
        if (!current) return;
        const keys = blockKeys();
        const { lo, hi } = selectionBlockBounds(keys, current.anchorOrdinal);
        const nextFocus = Math.max(lo, Math.min(current.focusOrdinal + dir, hi));
        if (nextFocus !== current.focusOrdinal) {
          setRangeBoth({ anchorOrdinal: current.anchorOrdinal, focusOrdinal: nextFocus });
        }
        void lo; void hi;
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [interactionActive, suspended, clearSelection, blockKeys, setRangeBoth]);

  // Shift+click extends the active selection (container capture beats the
  // readers' click handlers so no popup/editor opens).
  useEffect(() => {
    if (!interactionActive || mode !== 'active' || suspended) return;
    const container = optionsRef.current.getContainer?.();
    if (!container) return;
    const onClick = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      const run = resolveRun(e.target as Element);
      if (run < 0 || !rangeRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      const current = rangeRef.current;
      const target = clampOrdinalToBlock(blockKeys(), current.anchorOrdinal, run);
      setRangeBoth(selectionReducer(current, { type: 'extend', ordinal: target }));
    };
    container.addEventListener('click', onClick, true);
    return () => container.removeEventListener('click', onClick, true);
  }, [interactionActive, mode, suspended, resolveRun, blockKeys, setRangeBoth]);

  // Android hardware Back: App.tsx is the single priority owner — it owns
  // the Capacitor backButton listener and dispatches `briklet:hardware-back`
  // only when no dialog/arc is open and a selection bar is present. This
  // hook listens solely for that event; the dialog/arc/suspended guards are
  // defense-in-depth so a press while a dialog is open over an active
  // selection dismisses only the dialog, never the selection beneath it.
  useEffect(() => {
    if (!interactionActive) return;
    const clear = () => {
      if (suspended) return;
      if (document.querySelector('[role="dialog"]:not([data-closed]), [data-slot="word-status-arc"]')) return;
      clearSelection();
    };
    window.addEventListener('briklet:hardware-back', clear);
    return () => {
      window.removeEventListener('briklet:hardware-back', clear);
    };
  }, [interactionActive, suspended, clearSelection]);

  // Unmount: leave no painted classes behind.
  useEffect(() => {
    return () => {
      const selectedClass = optionsRef.current.selectedClass;
      for (const el of paintedRef.current) {
        el.classList.remove(selectedClass);
        delete el.dataset.expressionSelected;
      }
      paintedRef.current.clear();
    };
  }, []);

  const beginSeed = useCallback((el: Element) => {
    if (!optionsRef.current.enabled || modeRef.current === 'dragging') return;
    const run = resolveRun(el);
    if (run < 0) return;
    dragMovedRef.current = false;
    setRangeBoth({ anchorOrdinal: run, focusOrdinal: run });
    setModeBoth('seed');
  }, [resolveRun, setModeBoth, setRangeBoth]);

  const activateSeed = useCallback(() => {
    if (modeRef.current === 'dragging') {
      setModeBoth('active');
      maybeShowHint();
      return;
    }
    if (modeRef.current !== 'seed') return;
    setModeBoth('active');
    maybeShowHint();
  }, [setModeBoth, maybeShowHint]);

  const toggleTwoTap = useCallback(() => {
    if (!optionsRef.current.enabled) return;
    if (modeRef.current === 'two-tap-armed' || modeRef.current === 'two-tap-anchored' || modeRef.current === 'active') {
      clearSelection();
      return;
    }
    refreshSpans(true);
    dragMovedRef.current = false;
    setRangeBoth(null);
    setModeBoth('two-tap-armed');
  }, [clearSelection, refreshSpans, setModeBoth, setRangeBoth]);

  const handleTwoTapTap = useCallback((el: Element): boolean => {
    const currentMode = modeRef.current;
    if (currentMode !== 'two-tap-armed' && currentMode !== 'two-tap-anchored') return false;
    if (!optionsRef.current.enabled) return false;
    const run = resolveRun(el);
    if (run < 0) {
      clearSelection();
      return true;
    }
    if (currentMode === 'two-tap-armed') {
      setRangeBoth({ anchorOrdinal: run, focusOrdinal: run });
      setModeBoth('two-tap-anchored');
      return true;
    }
    const anchored = rangeRef.current;
    if (!anchored) return true;
    const target = clampOrdinalToBlock(blockKeys(), anchored.anchorOrdinal, run);
    setRangeBoth({ anchorOrdinal: anchored.anchorOrdinal, focusOrdinal: target });
    setModeBoth('active');
    maybeShowHint();
    return true;
  }, [blockKeys, clearSelection, maybeShowHint, resolveRun, setModeBoth, setRangeBoth]);

  const handleTapExtend = useCallback((el: Element): boolean => {
    if (modeRef.current !== 'active' || !optionsRef.current.enabled) return false;
    const run = resolveRun(el);
    if (run < 0) return false;
    const current = rangeRef.current;
    if (!current) return false;
    hideHint();
    const { lo, hi } = selectionBounds(current);
    const anchorForBlock = run < lo ? lo : run > hi ? hi : current.anchorOrdinal;
    const target = clampOrdinalToBlock(blockKeys(), anchorForBlock, run);
    const next = selectionReducer(current, { type: 'tap', ordinal: target });
    if (next) setRangeBoth(next);
    return true;
  }, [blockKeys, hideHint, resolveRun, setRangeBoth]);

  const beginDrag = useCallback((el: Element) => {
    if (!optionsRef.current.enabled) return;
    const run = resolveRun(el);
    if (run < 0) return;
    dragMovedRef.current = false;
    setRangeBoth({ anchorOrdinal: run, focusOrdinal: run });
    setModeBoth('dragging');
  }, [resolveRun, setModeBoth, setRangeBoth]);

  const dragTo = useCallback((el: Element) => {
    if (modeRef.current !== 'dragging') return;
    const run = resolveRun(el);
    const current = rangeRef.current;
    if (run < 0 || !current) return;
    const target = clampOrdinalToBlock(blockKeys(), current.anchorOrdinal, run);
    if (target !== current.anchorOrdinal) dragMovedRef.current = true;
    setRangeBoth({ anchorOrdinal: current.anchorOrdinal, focusOrdinal: target });
  }, [blockKeys, resolveRun, setRangeBoth]);

  const endDrag = useCallback((moved: boolean) => {
    if (modeRef.current !== 'dragging') return;
    if (moved || dragMovedRef.current) {
      setModeBoth('active');
      maybeShowHint();
    } else {
      clearSelection();
    }
  }, [clearSelection, maybeShowHint, setModeBoth]);

  const handlePointerDown = useCallback((end: 'start' | 'end', e: ReactPointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* noop */ }
    handleDragRef.current = { end, pointerId: e.pointerId };
    hideHint();
  }, [hideHint]);

  const handlePointerMove = useCallback((end: 'start' | 'end', e: ReactPointerEvent<HTMLButtonElement>) => {
    if (handleDragRef.current?.pointerId !== e.pointerId) return;
    e.preventDefault();
    const current = rangeRef.current;
    if (!current) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const run = resolveRun(under);
    if (run < 0) return;
    const { lo, hi } = selectionBounds(current);
    const fixedRun = end === 'start' ? hi : lo;
    const target = clampOrdinalToBlock(blockKeys(), fixedRun, run);
    const next = selectionReducer(current, { type: 'dragHandle', end, ordinal: target });
    if (next) setRangeBoth(next);
    // Auto-scroll the reader near its top/bottom edge during a handle drag.
    const scroller = optionsRef.current.getScroller?.();
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      if (e.clientY < rect.top + 48) scroller.scrollBy({ top: -14 });
      else if (e.clientY > rect.bottom - 48) scroller.scrollBy({ top: 14 });
    }
  }, [blockKeys, resolveRun, setRangeBoth]);

  const handlePointerUp = useCallback((_end: 'start' | 'end', e: ReactPointerEvent<HTMLButtonElement>) => {
    if (handleDragRef.current?.pointerId === e.pointerId) handleDragRef.current = null;
  }, []);

  const clearForScroll = useCallback(() => {
    if (handleDragRef.current) return;
    if (modeRef.current === 'none') return;
    clearSelection();
  }, [clearSelection]);

  const isHandleDragging = useCallback(() => handleDragRef.current !== null, []);

  const isDuplicate = useMemo(() => {
    if (!snapshot?.expression || mode !== 'active') return false;
    return !!findVocabularyMatch(options.vocabulary, snapshot.expression, options.language);
  }, [snapshot, mode, options.vocabulary, options.language]);

  const showChrome = options.enabled && !suspended && mode === 'active' && !!snapshot;
  // createElement (not JSX): this controller ships as a .ts module per spec.
  const selectionUI: ReactNode = createElement(
    Fragment,
    null,
    showChrome && startHandle && endHandle
      ? createElement(SelectionHandles, {
          key: 'handles',
          start: startHandle,
          end: endHandle,
          onHandlePointerDown: handlePointerDown,
          onHandlePointerMove: handlePointerMove,
          onHandlePointerUp: handlePointerUp,
        })
      : null,
    showChrome && barRect
      ? createElement(ExpressionSelectionBar, {
          key: 'bar',
          rect: barRect,
          aiExplainVisible: options.aiExplainVisible,
          aiExplainMuted: options.aiExplainMuted,
          isDuplicate,
          hint: showHint ? t('reading.selectionExtendHint') : null,
          onTranslate: () => snapshot && options.onTranslate(snapshot),
          onExplain: () => snapshot && options.onExplain(snapshot),
          onSaveExpression: () => snapshot && options.onSaveExpression(snapshot),
          onCreateCards: () => snapshot && options.onCreateCards(snapshot),
          onCancel: clearSelection,
        })
      : null,
    createElement(
      'span',
      { key: 'live', 'aria-live': 'polite', className: 'sr-only' },
      mode === 'active' && snapshot?.expression
        ? t('reading.selectionLive', { expression: snapshot.expression })
        : '',
    ),
  );

  return {
    selectionUI,
    snapshot: mode === 'active' ? snapshot : null,
    hasSelection: mode === 'active',
    isSeeding: mode === 'seed',
    isDragging: mode === 'dragging',
    twoTapActive: mode === 'two-tap-armed' || mode === 'two-tap-anchored',
    twoTapStage: mode === 'two-tap-anchored' ? 'end' : mode === 'two-tap-armed' ? 'start' : null,
    beginSeed,
    activateSeed,
    clearSelection,
    toggleTwoTap,
    handleTwoTapTap,
    handleTapExtend,
    beginDrag,
    dragTo,
    endDrag,
    clearForScroll,
    isHandleDragging,
  };
}

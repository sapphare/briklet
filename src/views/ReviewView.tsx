import { useGamification } from '../hooks/useGamification';
import { Fragment, useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Button } from '../components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '../components/ui/card';
import { 
  Select, 
  SelectContent, 
  SelectItem, 
  SelectTrigger, 
  SelectValue 
} from '../components/ui/select';
import { 
  Brain, 
  Sparkles,
  RotateCcw, 
  CheckCircle2, 
  XCircle, 
  Info,
  ChevronDown,
  BookOpen,
  Layers,
  Filter,
  Globe,
  Settings2,
  X,
  Library,
  Undo2,
  Pencil,
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { resolveTranslation, buildFamilyIndex, WORD_MAX_CHARS, USAGE_CONTEXT_MAX_CHARS } from '../lib/vocab';
import { highlightReviewContext, resolveParentLabel, resolveReviewContext } from '../lib/reviewContext';
import type { ReviewEditFailure, ReviewEditPatch } from '../lib/reviewEdit';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';
import { Progress } from '../components/ui/progress';
import { Label } from '../components/ui/label';
import { Switch } from '../components/ui/switch';
import { cn } from '../lib/utils';
import { WordAnnotation, LearningStatus, ReviewPolicy, ReviewStatusFilter, GamificationState } from '../types';
import { applySrs } from '../lib/srs';
import { nextLearningStatus } from '../lib/review';
import { buildReviewSession, reviewPolicyForLanguage, selectReviewQueue } from '../lib/reviewQueue';
import { safeLanguageFilter } from '../lib/preferences';
import { isNativeAndroid } from '../lib/platform';
import { statusLabelKey } from '../lib/status';
import { motion, AnimatePresence } from 'motion/react';
import AiClozeDialog from '../components/AiClozeDialog';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';

const POLICY_OPTIONS: { value: ReviewPolicy; labelKey: string; descKey: string }[] = [
  { value: 'parents-only', labelKey: 'review.policyParents', descKey: 'review.policyParentsDesc' },
  { value: 'forms-only', labelKey: 'review.policyForms', descKey: 'review.policyFormsDesc' },
  { value: 'both', labelKey: 'review.policyBoth', descKey: 'review.policyBothDesc' },
];

interface ReviewViewProps {
  autoStartKey?: number | null;
  onReviewingChange?: (reviewing: boolean) => void;
  /** Opens AI settings from the cloze practice setup notice. */
  onConfigureAi?: () => void;
  /** Android completion screen: resume the last opened text (saved position). */
  onOpenText?: (id: string) => void;
  /** Android completion screen fallback when no text has a saved position. */
  onOpenLibrary?: () => void;
}

interface ReviewEditorState {
  entryId: string;
  language: string;
  word: string;
  translation: string;
  example: string;
  // Prefill baselines: only fields the user actually changed are sent to
  // updateReviewCard, so fallback translation / forms context are never
  // copied into the entry just because another field was edited.
  baseWord: string;
  baseTranslation: string;
  baseExample: string;
  error: ReviewEditFailure | null;
}

const editErrorKey = (reason: ReviewEditFailure): string => {
  switch (reason) {
    case 'empty_word': return 'review.editEmptyError';
    case 'forbidden': return 'review.editForbiddenError';
    case 'word_too_long': return 'review.editWordTooLong';
    case 'context_too_long': return 'review.editExampleTooLong';
    case 'collision': return 'review.editDuplicateError';
    default: return 'review.editGenericError';
  }
};

export default function ReviewView({ autoStartKey, onReviewingChange, onConfigureAi, onOpenText, onOpenLibrary }: ReviewViewProps) {
  const { vocabulary, languages, texts, readingProgress, saveWord, restoreWordSnapshot, updateReviewCard, gamification, updateGamification, settings, updateSettings, preferences, updatePreferences } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();
  const { recordActivity, recordStreak } = useGamification();
  const [isReviewing, setIsReviewing] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [practiceExpanded, setPracticeExpanded] = useState(false);
  const [deck, setDeck] = useState<WordAnnotation[]>([]);
  const [isFlipped, setIsFlipped] = useState(false);
  const [sessionStats, setSessionStats] = useState({ correct: 0, incorrect: 0, leveledUp: 0 });
  const [remainingIndices, setRemainingIndices] = useState<number[]>([]);
  // Session undo stack (Back button): one exact pre-grade snapshot per
  // graded card, popped in reverse order. Reset on start/stop.
  const [undoStack, setUndoStack] = useState<Array<{
    wordKey: string;
    entryId: string;
    language: string;
    vocabBefore: WordAnnotation | undefined;
    gamificationBefore: GamificationState;
    remainingBefore: number[];
    statsBefore: { correct: number; incorrect: number; leveledUp: number };
    flippedBefore: boolean;
  }>>([]);
  // Inline Review card editor (word / translation / example sentence).
  // `editor` is non-null only while editing; editorOpenRef mirrors it for
  // synchronous guards inside gesture/keydown handlers.
  const [editor, setEditor] = useState<ReviewEditorState | null>(null);
  const editorOpenRef = useRef(false);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const wordInputRef = useRef<HTMLInputElement | null>(null);
  const restoreEditFocusRef = useRef(false);
  const isEditing = editor !== null;

  // Persisted, screen-specific filters (deck language + status + dueOnly +
  // session limit survive navigation and restart); the transient session
  // state stays local. One shared selector (BRK-02) drives hero, metrics,
  // badge-consistent counts and the dealt session.
  const langFilter = safeLanguageFilter(preferences.reviewLanguage, languages);
  const statusFilter = preferences.reviewStatus;
  const setLangFilter = (value: string) => updatePreferences({ reviewLanguage: value });
  const setStatusFilter = (value: string) => updatePreferences({ reviewStatus: value as ReviewStatusFilter });
  const dueOnly = preferences.reviewDueOnly ?? true;
  const sessionLimit = preferences.reviewSessionLimit ?? 20;
  const setDueOnly = (value: boolean) => updatePreferences({ reviewDueOnly: value });
  const setSessionLimit = (value: number) => updatePreferences({ reviewSessionLimit: value });
  const [showHow, setShowHow] = useState(false);

  useEffect(() => {
    onReviewingChange?.(isReviewing);
    return () => onReviewingChange?.(false);
  }, [isReviewing, onReviewingChange]);

  // The most recently read text that still exists — the completion screen's
  // resume target on Android. Reading progress is only ever written by the
  // reader leaving a position in a text, so a match here has a saved spot.
  const lastText = useMemo(() => {
    let best: { id: string; title: string; updatedAt: number } | null = null;
    for (const [textId, progress] of Object.entries(readingProgress)) {
      const text = texts.find(t => t.id === textId);
      if (!text) continue;
      if (!best || progress.updatedAt > best.updatedAt) {
        best = { id: text.id, title: text.title, updatedAt: progress.updatedAt };
      }
    }
    return best;
  }, [readingProgress, texts]);

  // The shared selector: matching (language + status + policy, any due
  // date) and due (matching + scheduled now) counts for hero/metrics/session.
  const queue = useMemo(
    () => selectReviewQueue({ vocabulary, settings, preferences, languages }),
    [vocabulary, settings, preferences, languages],
  );
  const dueCount = queue.counts.due;
  const matchingCount = queue.counts.totalMatching;
  const deckCount = dueOnly ? dueCount : matchingCount;

  // Languages that currently have linked word forms (for the 'all' policy summary).
  const languagesWithFamilies = useMemo(() => {
    const family = buildFamilyIndex(vocabulary);
    const linked = new Set<string>();
    for (const childKey of family.parentKeyOf.keys()) {
      const language = vocabulary[childKey]?.language;
      if (language) linked.add(language);
    }
    return languages.filter(l => linked.has(l.id));
  }, [vocabulary, languages]);

  const startReview = () => {
    const filtered = buildReviewSession(queue);

    if (filtered.length === 0) {
      if (dueOnly && dueCount === 0) {
        addToast(t('toasts.noDue'), 'info');
      } else {
        addToast(t('toasts.noMatchFilters'), 'info');
      }
      return;
    }

    setDeck(filtered);
    setRemainingIndices(filtered.map((_, i) => i));
    setIsFlipped(false);
    setUndoStack([]);
    setEditor(null);
    editorOpenRef.current = false;
    restoreEditFocusRef.current = false;
    setSessionStats({ correct: 0, incorrect: 0, leveledUp: 0 });
    // A previous session may have been left mid-drag; a fresh deck must not
    // start on the old translate/rotate, a stale outgoing card, or a
    // still-open click-suppression window (first tap must flip — R3).
    resetDrag();
    clearOutgoing();
    suppressClickUntilRef.current = 0;
    setIsReviewing(true);
  };

  // Home's "Start Review" jumps straight into a due-only session with the
  // default settings (all languages, 20-card cap). The key changes per click,
  // so re-entering from Home re-starts a fresh deck; navigating here via the
  // sidebar (no key) shows the setup screen as usual. If nothing is due,
  // startReview already toasts that.
  useEffect(() => {
    if (!autoStartKey) return;
    startReview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartKey]);

  const currentWord = deck[remainingIndices[0]];

  // Queue-after-lock (Badbin repro): a grade attempted DURING the outgoing
  // flight for the NEXT card must not be silently dropped — it applies the
  // moment the lock releases. Same-card duplicates still drop. The queued
  // grade runs through the LATEST handleAnswer (ref refreshed every
  // render), so it grades whichever card heads the queue at release.
  const pendingGradeRef = useRef<{ correct: boolean; fromX: number } | null>(null);
  const handleAnswerRef = useRef<(correct: boolean, opts?: { fromX?: number }) => void>(() => {});
  const releaseGradingLock = () => {
    gradingRef.current = false;
    const pending = pendingGradeRef.current;
    pendingGradeRef.current = null;
    if (pending) handleAnswerRef.current(pending.correct, { fromX: pending.fromX });
  };

  const handleAnswer = (correct: boolean, opts?: { fromX?: number }) => {
    if (editorOpenRef.current) return;
    if (!currentWord) return;
    if (gradingRef.current) {
      // Locked = a card is flying away. A stale same-render duplicate has
      // no outgoing snapshot yet (drop); the flying card itself as
      // still-head with others behind it is a same-card duplicate (drop);
      // anything else — the next card, or a single-card deck whose head
      // requeued to itself — queues and applies on release.
      if (!outgoing) return;
      if (currentWord === outgoing.word && remainingIndices.length > 1) return;
      pendingGradeRef.current = { correct, fromX: opts?.fromX ?? 0 };
      return;
    }
    // Snapshot the outgoing card BEFORE advancing: it flies away in the
    // answer direction (continuing from the swipe release position when
    // graded by drag) while the next card is promoted underneath.
    gradingRef.current = true;
    const outgoingKey = ++outgoingSeqRef.current;
    const fromX = opts?.fromX ?? 0;
    setOutgoing({ key: outgoingKey, word: currentWord, flipped: isFlipped, direction: correct ? 1 : -1, fromX });
    if (outgoingTimerRef.current) window.clearTimeout(outgoingTimerRef.current);
    outgoingTimerRef.current = window.setTimeout(() => {
      releaseGradingLock();
      setOutgoing(prev => (prev?.key === outgoingKey ? null : prev));
    }, 340);
    if (currentWord) {
      const key = `${currentWord.word.toLowerCase()}_${currentWord.language}`;
      // Use the LIVE data (deck is a snapshot; saveWord may have changed it on a requeue)
      const live = vocabulary[key];
      const liveStatus = live?.status ?? currentWord.status;

      // Undo snapshot BEFORE any grade effect lands: the exact pre-grade
      // vocabulary entry (deep-cloned — absent fields stay absent), the
      // gamification snapshot, queue order, counters and flip state.
      setUndoStack(prev => [...prev, {
        wordKey: key,
        entryId: currentWord.id,
        language: currentWord.language,
        vocabBefore: live ? structuredClone(live) : undefined,
        gamificationBefore: structuredClone(gamification),
        remainingBefore: [...remainingIndices],
        statsBefore: { ...sessionStats },
        flippedBefore: isFlipped,
      }]);

      // Advance/demote the word's learning status on the ladder
      const newStatus = nextLearningStatus(liveStatus, correct);
      // Schedule the next review with SM-2-style spaced repetition
      const srs = applySrs(live, correct);

      const patch: Partial<WordAnnotation> = {
        ...srs,
        lastReviewedAt: Date.now(),
      };
      if (newStatus !== liveStatus) {
        patch.status = newStatus;
        if (correct) {
          setSessionStats(prev => ({ ...prev, leveledUp: prev.leveledUp + 1 }));
        }
      }
      saveWord(currentWord.word, currentWord.language, patch, { trackActivity: false });
      recordActivity({
        xp: { amount: correct ? 10 : 2, source: 'review', description: correct ? 'gamification.xp.reviewCorrect' : 'gamification.xp.reviewIncorrect' },
        goal: { type: 'review_cards', increment: 1 },
        streak: 'review_card',
      });
      if (correct && remainingIndices.length === 1) recordStreak('review_session');
    }
    if (correct) {
      setSessionStats(prev => ({ ...prev, correct: prev.correct + 1 }));
      setRemainingIndices(prev => prev.slice(1));
    } else {
      setSessionStats(prev => ({ ...prev, incorrect: prev.incorrect + 1 }));
      // Move to end of queue
      setRemainingIndices(prev => [...prev.slice(1), prev[0]]);
    }
    setIsFlipped(false);
  };
  handleAnswerRef.current = handleAnswer;

  // --- Swipe to grade -----------------------------------------------------
  // Dragging the card right answers "correct", left answers "incorrect" (same
  // mapping as the ← / → keys); a press that never really moved still flips.
  const SWIPE_THRESHOLD = 84;
  const DRAG_CLAMP_X = 480;
  const CLICK_SUPPRESS_MS = 600;
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; dragging: boolean } | null>(null);
  // Short-lived click suppression ONLY (never a persistent boolean): a
  // swipe/tap resolved on pointerup sets a deadline; the synthesized
  // follow-up click inside the window is ignored, and after it expires
  // a genuine tap always flips. The old persistent `swipedRef` stayed
  // true when touch never synthesized a click after a swipe, swallowing
  // the next real tap — the Android double-tap bug (R3).
  const suppressClickUntilRef = useRef(0);
  const gradingRef = useRef(false);
  const outgoingSeqRef = useRef(0);
  const outgoingTimerRef = useRef<number | null>(null);
  const [outgoing, setOutgoing] = useState<{ key: number; word: WordAnnotation; flipped: boolean; direction: 1 | -1; fromX: number } | null>(null);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const clampDragX = (dx: number) => Math.max(-DRAG_CLAMP_X, Math.min(DRAG_CLAMP_X, dx));

  const resetDrag = () => {
    dragRef.current = null;
    setIsDragging(false);
    setDragX(0);
  };

  const clearOutgoing = () => {
    if (outgoingTimerRef.current) window.clearTimeout(outgoingTimerRef.current);
    outgoingTimerRef.current = null;
    gradingRef.current = false;
    pendingGradeRef.current = null;
    setOutgoing(null);
  };

  // The single way out of a session (the X button, Escape, and the completion
  // screen all call this): the flip and any in-flight drag/translate are
  // dropped together, so nothing the gesture left behind can surface later.
  const stopReview = () => {
    resetDrag();
    clearOutgoing();
    suppressClickUntilRef.current = 0;
    editorOpenRef.current = false;
    restoreEditFocusRef.current = false;
    setEditor(null);
    setUndoStack([]);
    setIsFlipped(false);
    setIsReviewing(false);
  };

  // --- In-session card editor (Review context/edit feature) --------------
  // Focus lands in the Word field with the caret at the end (no select-all
  // so accidental typing never wipes the word). Closing returns focus to the
  // single Edit button so a second Escape exits the session normally.
  const editingEntryId = editor?.entryId ?? null;
  useEffect(() => {
    if (!editingEntryId) return;
    const input = wordInputRef.current;
    if (!input) return;
    input.focus();
    const end = input.value.length;
    try { input.setSelectionRange(end, end); } catch { /* synthetic inputs */ }
  }, [editingEntryId]);

  // Return focus to the Edit button synchronously after the closing commit
  // (layout effect runs before paint, so focus is already on Edit when the
  // next click/key arrives); stopReview clears the flag so leaving the
  // session never tries to focus a gone button.
  useLayoutEffect(() => {
    if (!isEditing && restoreEditFocusRef.current) {
      restoreEditFocusRef.current = false;
      editButtonRef.current?.focus();
    }
  }, [isEditing]);

  const closeEditor = () => {
    editorOpenRef.current = false;
    restoreEditFocusRef.current = true;
    setEditor(null);
  };

  const cancelEditor = () => {
    if (!editorOpenRef.current) return;
    closeEditor();
  };

  const openEditor = (word: WordAnnotation) => {
    // Unavailable while a card is flying away / a queued grade is pending;
    // never toggles isFlipped, clears any partial drag, opens on the LIVE
    // vocabulary entry (fallback to the deck snapshot).
    if (editorOpenRef.current || gradingRef.current || outgoing) return;
    const live = Object.values(vocabulary).find(
      entry => entry && entry.id === word.id && entry.language === word.language,
    ) ?? word;
    const baseWord = live.word;
    const baseTranslation = live.translation?.trim() || resolveTranslation(vocabulary, live).trim();
    const baseExample = resolveReviewContext(live);
    resetDrag();
    pendingGradeRef.current = null;
    restoreEditFocusRef.current = false;
    editorOpenRef.current = true;
    setEditor({
      entryId: live.id,
      language: live.language,
      word: baseWord,
      translation: baseTranslation,
      example: baseExample,
      baseWord,
      baseTranslation,
      baseExample,
      error: null,
    });
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    // Escape cancels the edit (never exits) — including while focus is in a
    // field, with an IME-composition guard and repeat guard (a held Escape
    // must not cancel and then exit the session).
    if (e.key === 'Escape' && !e.repeat && !e.nativeEvent.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      cancelEditor();
    }
  };

  const saveEditor = (e?: React.FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    if (!editor) return;
    const trimmedWord = editor.word.trim();
    const trimmedTranslation = editor.translation.trim();
    const trimmedExample = editor.example.trim();
    if (!trimmedWord) {
      setEditor(prev => (prev ? { ...prev, error: 'empty_word' } : prev));
      return;
    }
    // Dirty tracking: send ONLY changed fields. Unedited fallbacks (parent
    // translation, forms[].context sentence) stay fallbacks and are never
    // copied into the entry.
    const patch: ReviewEditPatch = {};
    if (trimmedWord !== editor.baseWord) patch.word = trimmedWord;
    if (trimmedTranslation !== editor.baseTranslation) patch.translation = trimmedTranslation;
    if (trimmedExample !== editor.baseExample) patch.usageContext = trimmedExample;
    if (Object.keys(patch).length === 0) {
      closeEditor();
      return;
    }
    const result = updateReviewCard({ id: editor.entryId, language: editor.language }, patch);
    if (!result.ok) {
      setEditor(prev => (prev ? { ...prev, error: result.reason } : prev));
      return;
    }
    // Sync the deck snapshot by id+language so the card (both faces, context,
    // later grading/requeue) uses the edited word and its new key; order,
    // length, isFlipped, queue, stats, progress and undo stack stay untouched.
    setDeck(prev => prev.map(item => (
      item.id === result.entry.id && item.language === result.entry.language ? result.entry : item
    )));
    closeEditor();
  };

  // Back: undo the most recent grade EXACTLY — restore the word's saved
  // entry (fields graded in are removed again, via the narrow
  // restoreWordSnapshot, never a partial merge), the pre-grade
  // gamification snapshot, queue order, counters and flip state. The
  // outgoing flight, drag and click suppression are cleared and the
  // grading lock released, so the restored card re-grades immediately
  // and its first tap flips normally (R3). Works from the completion
  // screen too: restoring remainingIndices re-opens the session branch.
  const handleUndoBack = () => {
    if (editorOpenRef.current) return;
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    clearOutgoing();
    resetDrag();
    suppressClickUntilRef.current = 0;
    restoreWordSnapshot(entry.wordKey, entry.vocabBefore ? structuredClone(entry.vocabBefore) : undefined, { entryId: entry.entryId, language: entry.language });
    const restoredEntry = entry.vocabBefore;
    if (restoredEntry) {
      setDeck(prev => prev.map(item => (
        item.id === entry.entryId && item.language === entry.language
          ? structuredClone(restoredEntry)
          : item
      )));
    }
    updateGamification(() => structuredClone(entry.gamificationBefore));
    setRemainingIndices(entry.remainingBefore);
    setSessionStats(entry.statsBefore);
    setIsFlipped(entry.flippedBefore);
    setUndoStack(prev => prev.slice(0, -1));
  };

  // A drag must never outlive its window: blur / tab-hide mid-drag drops
  // the gesture (snap back, no grade, no flip) instead of leaving the
  // card stuck off-centre (R1). Unmount drops the ref without setState.
  useEffect(() => {
    if (!isReviewing) return;
    const cancelDrag = () => {
      dragRef.current = null;
      setIsDragging(false);
      setDragX(0);
      suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') cancelDrag(); };
    window.addEventListener('blur', cancelDrag);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cancelDrag);
      document.removeEventListener('visibilitychange', onVisibility);
      dragRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isReviewing]);

  // Android hardware Back during a session: App owns the button and, while a
  // session is active, dispatches this instead of walking the view trail —
  // Back first leaves the session for the setup screen, exactly like the X
  // button. A second Back then navigates normally. Android-only: on other
  // platforms nothing ever dispatches the event.
  useEffect(() => {
    if (!isNativeAndroid || !isReviewing) return;
    const onHardwareBack = () => {
      // While the editor is open, hardware Back cancels the edit first —
      // the next Back leaves the session as usual.
      if (editorOpenRef.current) {
        cancelEditor();
        return;
      }
      stopReview();
    };
    window.addEventListener('briklet:hardware-back', onHardwareBack);
    return () => window.removeEventListener('briklet:hardware-back', onHardwareBack);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isNativeAndroid, isReviewing, isEditing]);

  const handleCardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editorOpenRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (dragRef.current) return; // secondary pointer mid-gesture: ignore
    // Pointer capture: pointerup/move keep firing on this element even
    // when the release happens far outside the card or viewport (R1) —
    // without it a far release outside lost pointerup and stuck the card.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* inactive pointer in synthetic DOMs */ }
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false };
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editorOpenRef.current) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.dragging) {
      // Only a predominantly horizontal drag arms the swipe, so the gesture
      // never fights a scroll or a stray vertical finger movement.
      if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy)) return;
      drag.dragging = true;
      setIsDragging(true);
    }
    // Visual clamp only: the release grade below uses the raw distance,
    // so a far fling still grades while the card stays near the deck.
    setDragX(clampDragX(dx));
  };

  // Tap-vs-drag is resolved HERE, on pointerup — never deferred to the
  // synthesized click: a tap flips immediately, a swipe grades once, a
  // below-threshold drag snaps back. The follow-up click (when the
  // platform synthesizes one) is suppressed by deadline only (R3).
  const handleCardPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editorOpenRef.current) return;
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const wasDragging = drag.dragging;
    resetDrag();
    suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
    if (wasDragging && Math.abs(dx) >= SWIPE_THRESHOLD) {
      handleAnswer(dx > 0, { fromX: clampDragX(dx) });
      return;
    }
    if (wasDragging) return; // below threshold: snap back, no flip
    setIsFlipped(f => !f);
  };

  // Cancel/lost-capture: drop the gesture silently — a cancelled drag
  // must neither grade nor flip (R1), and its click (if any) is
  // suppressed by deadline so nothing stale survives into the next tap.
  const handleCardPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editorOpenRef.current) return;
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    resetDrag();
    suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
  };

  const handleCardLostPointerCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editorOpenRef.current) return;
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    resetDrag();
    suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESS_MS;
  };

  const handleCardClick = () => {
    if (editorOpenRef.current) return;
    // Only the synthesized click trailing a pointer-resolved gesture
    // lands inside the short window; keyboard/programmatic clicks (no
    // preceding pointerup) always flip, exactly once.
    if (Date.now() < suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0;
      return;
    }
    setIsFlipped(f => !f);
  };

  // Keyboard shortcuts: Space flips the card, ← / → answer incorrect / correct,
  // Escape always leaves the session. The listener stays attached for the whole
  // session (including the completion screen, where currentWord is undefined):
  // Escape must never be swallowed by a focused button (e.g. Back after an
  // undo) or by the completion-screen branch. While the editor is open, its
  // block runs FIRST: Escape cancels the edit, and every other key returns so
  // Space/arrows can never flip or grade underneath the open editor.
  useEffect(() => {
    if (!isReviewing) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (editorOpenRef.current) {
        if (e.key === 'Escape' && !e.repeat && !e.isComposing) {
          e.preventDefault();
          cancelEditor();
        }
        return;
      }
      // Don't hijack unrelated typing (existing guard kept intact while the
      // editor is closed, e.g. review-escape's Escape-in-input regression).
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        (e.target instanceof HTMLElement && e.target.isContentEditable)
      ) return;
      if (e.repeat) return;

      // Escape is handled before the button guard: a focused session button
      // (Exit / Back / Flip / grades) must still let Escape exit immediately.
      if (e.key === 'Escape') {
        e.preventDefault();
        stopReview();
        return;
      }

      if (!currentWord) return;
      // Let a focused button handle Space itself so it doesn't double-fire.
      // Exception: the Edit pencil receives focus back after Save/Cancel, so
      // Space/←/→ must keep working immediately there (preventDefault on the
      // Space branch also stops the native button click from re-opening the
      // editor; Enter still activates Edit normally).
      if (
        e.target instanceof HTMLButtonElement &&
        e.target.getAttribute('data-slot') !== 'review-edit-button'
      ) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped(f => !f);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleAnswer(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleAnswer(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReviewing, currentWord, isFlipped, handleAnswer, isEditing]);

  if (isReviewing && remainingIndices.length === 0) {
    return (
      <div className="focused-safe-area h-full min-h-0">
      <div className="h-full overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto text-center space-y-5 py-6 sm:space-y-8 sm:py-20">
        <div className="w-20 h-20 bg-primary/10 rounded-full flex items-center justify-center mx-auto">
          <CheckCircle2 className="h-10 w-10 text-primary" />
        </div>
        <div className="space-y-2">
          <h2 className="text-3xl font-semibold tracking-tight-apple">{t('review.completeTitle')}</h2>
          <p className="text-muted-foreground text-base">{t('review.completeBody')}</p>
        </div>
        <div className="grid grid-cols-2 gap-4 max-w-sm mx-auto">
          <Card className="border-hairline bg-card">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-2xl font-semibold tracking-tight-apple text-green-500">{sessionStats.correct}</CardTitle>
              <CardDescription className="text-base">{t('review.correct')}</CardDescription>
            </CardHeader>
          </Card>
          <Card className="border-hairline bg-card">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-2xl font-semibold tracking-tight-apple text-red-500">{sessionStats.incorrect}</CardTitle>
              <CardDescription className="text-base">{t('review.incorrect')}</CardDescription>
            </CardHeader>
          </Card>
        </div>
        <p className="text-sm text-muted-foreground">
          {sessionStats.leveledUp > 0
            ? t('review.leveledUp', { count: sessionStats.leveledUp })
            : t('review.noLeveledUp')}
        </p>
        {/* One primary next step on every platform — resume the last text
            where reading stopped, or the Library when nothing has a saved
            position — then the secondary Back to Setup. No peer buttons. */}
        <div className="mx-auto w-full max-w-sm space-y-2">
          {lastText && onOpenText ? (
            <>
              <Button onClick={() => onOpenText(lastText.id)} className="h-[52px] w-full gap-2">
                <BookOpen className="h-4 w-4" />
                {t('review.resumeLastText')}
              </Button>
              <p data-slot="review-last-title" className="break-words text-start text-sm text-muted-foreground">
                <bdi dir="auto">{lastText.title}</bdi>
              </p>
            </>
          ) : onOpenLibrary ? (
            <Button onClick={onOpenLibrary} className="h-[52px] w-full gap-2">
              <Library className="h-4 w-4" />
              {t('review.openLibrary')}
            </Button>
          ) : null}
          <Button onClick={handleUndoBack} variant="outline" className="h-12 w-full gap-2" disabled={undoStack.length === 0}>
            <Undo2 className="h-4 w-4" />
            {t('review.backToPrevious')}
          </Button>
          <Button onClick={() => stopReview()} variant="outline" className="h-12 w-full gap-2">
            <RotateCcw className="h-4 w-4" />
            {t('review.backToSetup')}
          </Button>
        </div>
      </div>
      </div>
    );
  }

  if (isReviewing && currentWord) {
    const progress = ((deck.length - remainingIndices.length) / deck.length) * 100;
    // Decorative deck backs behind the active card (R2): 2 when 3+ remain,
    // 1 when 2 remain, none on the last card.
    const backCount = Math.min(2, Math.max(0, remainingIndices.length - 1));

    // One card-face renderer for the active card and the outgoing
    // snapshot, so a graded card flies away exactly as it was shown.
    // Opaque bg-card on both faces; flipped accent = opaque primary border
    // + inset ring. No language badge, no hint paragraph, no favourite.
    const renderCardFace = (word: WordAnnotation, flipped: boolean) => {
      const contextSentence = flipped ? '' : resolveReviewContext(word);
      const contextSegments = contextSentence ? highlightReviewContext(contextSentence, word) : [];
      const parentLabel = flipped ? '' : resolveParentLabel(vocabulary, word);
      return (
        <Card className={cn(
          "relative w-full h-full flex flex-col items-center justify-center gap-0 text-center p-0 border-2 transition-colors rounded-3xl overflow-hidden shadow-[0_18px_40px_-24px_rgb(36_35_31/0.32)] dark:shadow-[0_24px_48px_-24px_rgb(0_0_0/0.72)]",
          flipped ? "bg-card border-primary/45 ring-1 ring-inset ring-primary/25" : "bg-card border-hairline"
        )}>
          <div
            data-slot="review-card-content"
            className="min-h-0 flex-1 w-full overflow-y-auto overscroll-contain touch-pan-y px-5 py-14 sm:px-8 sm:py-16"
          >
            <div className={cn(
              "flex min-h-full w-full flex-col items-center justify-center",
              flipped ? "gap-4" : "gap-3",
            )}>
              {!flipped ? (
                <>
                  <div className="min-w-0 w-full space-y-1.5 text-center">
                    <h2 dir="auto" className="text-[32px] font-semibold leading-[1.15] tracking-tight-apple [overflow-wrap:anywhere] hyphens-auto sm:text-[40px]">{word.word}</h2>
                    {parentLabel && (
                      <p className="text-sm italic text-muted-foreground [overflow-wrap:anywhere]">
                        {t('review.parentPrefix')}<bdi dir="auto">{parentLabel}</bdi>
                      </p>
                    )}
                  </div>
                  {contextSentence && (
                    <>
                      <div
                        data-slot="review-context-divider"
                        aria-hidden="true"
                        className="h-px w-12 shrink-0 rounded-full bg-border sm:w-16"
                      />
                      <p
                        data-slot="review-context-sentence"
                        dir="auto"
                        className="max-w-[34ch] text-balance text-center text-[15px] leading-[1.55] text-foreground/90 [overflow-wrap:anywhere] sm:max-w-[44ch] sm:text-base sm:leading-[1.6]"
                      >
                        {contextSegments.map((segment, index) => (
                          segment.match ? (
                            <strong key={index} data-slot="review-context-highlight" className="font-semibold text-foreground">
                              {segment.text}
                            </strong>
                          ) : (
                            <Fragment key={index}>{segment.text}</Fragment>
                          )
                        ))}
                      </p>
                    </>
                  )}
                </>
              ) : (
                <>
                  <h2 dir="auto" className="max-w-full text-2xl font-semibold leading-tight tracking-tight-apple text-primary [overflow-wrap:anywhere] hyphens-auto sm:text-[30px]">
                    {resolveTranslation(vocabulary, word)}
                  </h2>
                  {word.definition && (
                    <p className="max-w-[44ch] text-sm italic text-muted-foreground [overflow-wrap:anywhere]">
                      {word.definition}
                    </p>
                  )}
                  {word.tags.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-1">
                      {word.tags.map(tag => (
                        <Badge key={tag} variant="secondary" className="text-[10px] rounded-full">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </Card>
      );
    };

    return (
      <div className="focused-safe-area h-full min-h-0">
      <div data-slot="review-session" className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col gap-3 p-3 sm:gap-6 sm:p-8">
        <div className="shrink-0">
          <div className="flex h-14 items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11 shrink-0"
              onClick={() => stopReview()}
              aria-label={t('review.exitSessionAria')}
            >
              <X className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              data-slot="review-back"
              className="min-h-11 min-w-11 shrink-0 gap-1.5 px-2"
              aria-label={t('review.backToPrevious')}
              disabled={undoStack.length === 0 || isEditing}
              onClick={(e) => {
                e.currentTarget.blur();
                handleUndoBack();
              }}
            >
              <Undo2 className="h-4 w-4" />
              {t('review.back')}
            </Button>
            <span className="ml-auto font-mono text-sm tabular-nums text-muted-foreground">
              {deck.length - remainingIndices.length} / {deck.length}
            </span>
          </div>
          <Progress value={progress} className="h-[2px]" />
        </div>

        <div className="flex min-h-0 flex-1 items-center justify-center py-1 sm:py-4">
          {/* Stack box: swipe surface + deck backs + outgoing snapshot.
              The drag transform lives on the swipe surface so it never
              fights the in-place flip (rotateY) on the card inside. */}
          <div className="relative h-full min-h-[340px] max-h-[56vh] w-full max-w-[560px] md:h-auto md:max-h-none md:aspect-[4/3]">
          {/* Decorative deck backs (R2/D1/D2/D6): near-full scale so the
              rotated corners peek on ALL sides like the reference fan, with
              layered fills/shadows — and SIBLINGS of the swipe surface, so
              dragging the front card never drags the deck behind it. */}
          {backCount >= 2 && (
            <div
              data-slot="review-deck-back-2"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-0 rounded-3xl border border-[#CCC6B6] bg-[#E7E4DA] shadow-[0_10px_24px_-18px_rgb(36_35_31/0.35)] dark:border-[#2A2C27] dark:bg-[#191A17] dark:shadow-[0_10px_24px_-18px_rgb(0_0_0/0.7)]"
              style={{ transform: 'translateY(4px) rotate(3.2deg) scale(0.976)' }}
            />
          )}
          {backCount >= 1 && (
            <div
              data-slot="review-deck-back-1"
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-[1] rounded-3xl border border-[#D6D0C1] bg-[#F0EDE5] shadow-[0_12px_28px_-18px_rgb(36_35_31/0.35)] dark:border-[#30322C] dark:bg-[#1C1D19] dark:shadow-[0_12px_28px_-18px_rgb(0_0_0/0.7)]"
              style={{ transform: 'translateY(2px) rotate(-3.2deg) scale(0.988)' }}
            />
          )}
          <div
            data-slot="review-card-swipe"
            className="group absolute inset-0 z-10 cursor-pointer touch-none select-none [perspective:1000px]"
            style={{
              transform: dragX !== 0 ? `translateX(${dragX}px) rotate(${dragX * 0.02}deg)` : undefined,
              transition: isDragging ? 'none' : 'transform 200ms ease-out',
            }}
            onPointerDown={handleCardPointerDown}
            onPointerMove={handleCardPointerMove}
            onPointerUp={handleCardPointerUp}
            onPointerCancel={handleCardPointerCancel}
            onLostPointerCapture={handleCardLostPointerCapture}
            onClick={handleCardClick}
            aria-hidden={isEditing || undefined}
          >
            {/* Deck backs are siblings of this swipe surface in the stack
                box (above), never children — dragging must not move them. */}
            {/* Swipe affordance — icon only (the words stay on the bottom
                buttons). It sits in the bottom corner the drag REVEALS, well
                away from the vocabulary in the middle of the card. */}
            <div
              data-slot="swipe-correct"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 z-30 flex items-end justify-start rounded-3xl bg-green-500/10 p-4 text-green-600 transition-opacity duration-150 sm:p-5',
                dragX > 24 ? 'opacity-100' : 'opacity-0',
              )}
            >
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div
              data-slot="swipe-incorrect"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 z-30 flex items-end justify-end rounded-3xl bg-red-500/10 p-4 text-red-500 transition-opacity duration-150 sm:p-5',
                dragX < -24 ? 'opacity-100' : 'opacity-0',
              )}
            >
              <XCircle className="h-8 w-8" />
            </div>
            {/* Active card: word-switch promotion is a soft settle (NO
                rotateY, no fade-in ghosting); the flip is a continuous
                in-place rotateY on this same word-keyed card with BOTH
                faces mounted back-to-back (backface hidden) — no blank
                edge-on gap, no deck-entry replay (R2/D4/D5). */}
            <motion.div
              key={currentWord.id}
              initial={{ opacity: 1, y: 4, scale: 0.976 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.24, delay: 0.02, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 h-full w-full"
            >
              <motion.div
                className="relative h-full w-full [transform-style:preserve-3d]"
                animate={{ rotateY: isFlipped ? 180 : 0 }}
                transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="absolute inset-0 [backface-visibility:hidden]" aria-hidden={isFlipped || isEditing}>
                  {renderCardFace(currentWord, false)}
                </div>
                <div className="absolute inset-0 [backface-visibility:hidden] [transform:rotateY(180deg)]" aria-hidden={!isFlipped || isEditing}>
                  {renderCardFace(currentWord, true)}
                </div>
              </motion.div>
            </motion.div>
            {/* Single screen-space Edit button: top-right on BOTH faces,
                stops pointer events before the swipe surface's pointer
                capture / click-flip can see them; disabled (and hidden
                while editing) during the 340ms outgoing flight. */}
            {!isEditing && (
              <button
                ref={editButtonRef}
                type="button"
                data-slot="review-edit-button"
                aria-label={t('review.editCard')}
                title={t('review.editCard')}
                disabled={Boolean(outgoing)}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerMove={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
                onPointerCancel={(e) => e.stopPropagation()}
                onKeyUp={(e) => {
                  // After Save/Cancel focus returns here; a Space shortcut
                  // flips the card (window keydown) and must not also fire
                  // the native button click that would re-open the editor.
                  if (e.code === 'Space' || e.key === ' ') e.preventDefault();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  openEditor(currentWord);
                }}
                className="absolute right-3 top-3 z-20 inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card active:scale-95 disabled:opacity-45 sm:right-4 sm:top-4"
              >
                <Pencil className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            )}
          </div>
          {/* Inline editor overlay: high-z sibling OUTSIDE the swipe surface
              and 3D rotor (z-50 above outgoing z-40), same opaque card
              footprint. The rotor stays mounted underneath so closing never
              replays the flip; fields keep native text selection / touch
              scroll / pointer capture is never stolen. */}
          {isEditing && editor && (
            <form
              data-slot="review-card-editor"
              noValidate
              onSubmit={saveEditor}
              onKeyDown={handleEditorKeyDown}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerMove={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                "absolute inset-0 z-50 flex flex-col rounded-3xl border-2 bg-card p-3 text-start shadow-[0_18px_40px_-24px_rgb(36_35_31/0.32)] dark:shadow-[0_24px_48px_-24px_rgb(0_0_0/0.72)] sm:p-5",
                isFlipped ? "border-primary/45 ring-1 ring-inset ring-primary/25" : "border-hairline",
              )}
            >
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-0.5 -mx-0.5">
                <div className="space-y-1">
                  <label htmlFor="review-edit-word" className="mb-1 block text-xs font-medium text-muted-foreground">
                    {t('review.editWord')}
                  </label>
                  <Input
                    ref={wordInputRef}
                    id="review-edit-word"
                    data-slot="review-edit-word"
                    dir="auto"
                    value={editor.word}
                    maxLength={WORD_MAX_CHARS}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    aria-invalid={editor.error && editor.error !== 'context_too_long' ? true : undefined}
                    aria-describedby={editor.error && editor.error !== 'context_too_long' ? 'review-edit-word-error' : undefined}
                    onChange={(e) => {
                      const value = e.target.value;
                      setEditor(prev => (prev ? { ...prev, word: value, error: null } : prev));
                    }}
                    className="h-11 px-3 text-base sm:h-10 sm:text-sm"
                  />
                  {editor.error && editor.error !== 'context_too_long' && (
                    <p id="review-edit-word-error" role="alert" data-slot="review-edit-error" className="mt-1 text-xs text-destructive">
                      {t(editErrorKey(editor.error))}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor="review-edit-translation" className="mb-1 block text-xs font-medium text-muted-foreground">
                    {t('review.editTranslation')}
                  </label>
                  <Input
                    id="review-edit-translation"
                    data-slot="review-edit-translation"
                    dir="auto"
                    value={editor.translation}
                    autoComplete="off"
                    onChange={(e) => {
                      const value = e.target.value;
                      setEditor(prev => (prev ? { ...prev, translation: value, error: null } : prev));
                    }}
                    className="h-11 px-3 text-base sm:h-10 sm:text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="review-edit-example" className="mb-1 block text-xs font-medium text-muted-foreground">
                    {t('review.editExample')}
                  </label>
                  <Textarea
                    id="review-edit-example"
                    data-slot="review-edit-example"
                    dir="auto"
                    value={editor.example}
                    maxLength={USAGE_CONTEXT_MAX_CHARS}
                    aria-invalid={editor.error === 'context_too_long' ? true : undefined}
                    aria-describedby={editor.error === 'context_too_long' ? 'review-edit-example-error' : undefined}
                    onChange={(e) => {
                      const value = e.target.value;
                      setEditor(prev => (prev ? { ...prev, example: value, error: null } : prev));
                    }}
                    className="min-h-[76px] max-h-24 px-3 py-2 text-base leading-5 sm:text-sm"
                  />
                  {editor.error === 'context_too_long' && (
                    <p id="review-edit-example-error" role="alert" data-slot="review-edit-error" className="mt-1 text-xs text-destructive">
                      {t(editErrorKey(editor.error))}
                    </p>
                  )}
                </div>
              </div>
              <div className="mt-3 grid shrink-0 grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  data-slot="review-edit-cancel"
                  className="h-11 min-h-11 px-4 text-sm sm:text-base"
                  onClick={cancelEditor}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  type="submit"
                  data-slot="review-edit-save"
                  className="h-11 min-h-11 px-4 text-sm sm:text-base"
                  disabled={!editor.word.trim()}
                >
                  {t('common.save')}
                </Button>
              </div>
            </form>
          )}
          {/* Outgoing snapshot (R2): the graded card slides away in its
              answer direction — from the drag release point for swipes,
              from centre for buttons/keys — with slight rotation/fade,
              while the next card is already promoted underneath. */}
          {outgoing && (
            <motion.div
              key={outgoing.key}
              aria-hidden="true"
              data-slot="review-card-outgoing"
              className="pointer-events-none absolute inset-0 z-40"
              initial={{ x: outgoing.fromX, rotate: outgoing.fromX * 0.02, opacity: 1 }}
              animate={{
                x: outgoing.direction > 0 ? outgoing.fromX + 520 : outgoing.fromX - 520,
                rotate: outgoing.direction * 10,
                opacity: [1, 1, 0],
              }}
              transition={{
                duration: Math.abs(outgoing.fromX) > 4 ? 0.2 : 0.28,
                ease: 'easeIn',
                opacity: { times: [0, 0.62, 1] },
              }}
              onAnimationComplete={() => {
                releaseGradingLock();
                setOutgoing(prev => (prev?.key === outgoing.key ? null : prev));
              }}
            >
              {renderCardFace(outgoing.word, outgoing.flipped)}
            </motion.div>
          )}
          </div>
        </div>

        <div className="grid shrink-0 grid-cols-3 gap-2 sm:gap-3">
          <Button
            variant="outline"
            size="lg"
            disabled={isEditing}
            className="h-14 gap-1.5 border-red-200 text-red-500 hover:bg-red-50 hover:text-red-600 dark:border-red-900/50 dark:hover:bg-red-900/20 sm:gap-2"
            onClick={(e) => {
              e.currentTarget.blur();
              handleAnswer(false);
            }}
          >
            <XCircle className="h-5 w-5 shrink-0" />
            {t('review.incorrectButton')}
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={isEditing}
            className="h-14 gap-1.5 sm:gap-2"
            onClick={(e) => {
              e.currentTarget.blur();
              if (editorOpenRef.current) return;
              setIsFlipped(f => !f);
            }}
          >
            <RotateCcw className="h-5 w-5 shrink-0" />
            <span className="capitalize">{t('review.spaceKey')}</span>
          </Button>
          <Button
            variant="outline"
            size="lg"
            disabled={isEditing}
            className="h-14 gap-1.5 border-green-200 text-green-500 hover:bg-green-50 hover:text-green-600 dark:border-green-900/50 dark:hover:bg-green-900/20 sm:gap-2"
            onClick={(e) => {
              e.currentTarget.blur();
              handleAnswer(true);
            }}
          >
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            {t('review.correctButton')}
          </Button>
        </div>
      </div>
      </div>
    );
  }

  // Practice with AI — intentionally outside the SRS session: a collapsed
  // disclosure below the settings, on every platform, with the one unified
  // disclaimer (Decision 2: the platform-split copy is deliberately retired).
  const practiceWithAiCard = (
      <Card className="gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
        <button
          type="button"
          className="flex min-h-11 w-full items-center gap-2 px-6 py-4 text-left"
          aria-expanded={practiceExpanded}
          onClick={() => setPracticeExpanded(v => !v)}
        >
          <Sparkles className="h-4 w-4 shrink-0 text-primary" />
          <span className="text-lg font-semibold tracking-tight-apple">{t('review.practiceWithAi')}</span>
          <ChevronDown className={cn('ml-auto h-4 w-4 shrink-0 transition-transform duration-200', practiceExpanded && 'rotate-180')} />
        </button>
        {practiceExpanded && (
          <CardContent className="space-y-3 border-t border-border/60 px-6 py-4">
            <p className="text-sm text-muted-foreground">{t('review.practiceOnlyDescription')}</p>
            <Button variant="outline" className="min-h-11 gap-2" onClick={() => setIsPracticeOpen(true)}>
              <Sparkles className="h-4 w-4" />
              {t('review.practiceWithAi')}
            </Button>
          </CardContent>
        )}
      </Card>
  );

  const langSummary = langFilter === 'all' ? t('common.allLanguages') : (languages.find(l => l.id === langFilter)?.name ?? langFilter);
  const legacyLevel = statusFilter === 'learning-1' || statusFilter === 'learning-2' || statusFilter === 'learning-3';
  const statusSummary = statusFilter === 'all'
    ? t('common.allStatuses')
    : statusFilter === 'learning'
      ? t('review.statusLearningGroup')
      : statusFilter === 'new'
        ? t('common.status.new')
        : statusFilter === 'known'
          ? t('common.status.known')
          : t('review.statusLevelOnly', { status: t(`common.status.${statusLabelKey[statusFilter as LearningStatus]}`) });
  const metricsRow = (
    <p data-slot="review-metrics" aria-live="polite" className="text-center text-[13px] text-muted-foreground">
      {t('review.metricDue')}: <span data-slot="review-count-due" className="font-semibold tabular-nums">{dueCount}</span>
      {' · '}
      {t('review.metricMatching')}: <span data-slot="review-count-matching" className="font-semibold tabular-nums">{matchingCount}</span>
    </p>
  );

  return (
    <PageLayout>
      <PageHeader
        icon={Brain}
        title={t('review.title')}
        subtitle={t('review.subtitle')}
      />

      {/* Rendered once at every width, 44px target (O14). */}
      <div>
        <Button variant="ghost" className="min-h-11 gap-1.5 text-muted-foreground" aria-expanded={showHow} onClick={() => setShowHow(v => !v)}>
          <Info className="h-4 w-4" />
          {t('review.howItWorks')}
          <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", showHow && "rotate-180")} />
        </Button>
      </div>

      <div>
        <AnimatePresence initial={false}>
          {showHow && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="overflow-hidden"
            >
              <p className="rounded-xl border border-border/70 bg-muted/20 px-4 py-3 text-sm leading-5 text-muted-foreground">
                {t('review.howItWorksBody')}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Hero for all platforms: the count and Start come first, above the
          session settings and AI practice. One primary count only — how
          many cards Start will deal under the filters below, worded after the
          due-only switch, with an inline language/status summary. An empty
          deck replaces Start with recovery actions instead of a disabled
          button that invites dead taps. */}
        <Card data-slot="review-hero" className="gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
          <CardContent className="space-y-3 px-5 py-5">
            {matchingCount === 0 ? (
              <>
                <div className="space-y-1 text-center">
                  <p className="text-base font-semibold tracking-tight-apple">{t('review.emptyTitle')}</p>
                  <p className="text-sm text-muted-foreground">{t('review.emptyBody')}</p>
                </div>
                {metricsRow}
                <div className="space-y-2">
                  {(langFilter !== 'all' || statusFilter !== 'all') && (
                    <Button
                      variant="outline"
                      className="h-12 w-full gap-2"
                      onClick={() => { setLangFilter('all'); setStatusFilter('all'); }}
                    >
                      {t('review.clearFilters')}
                    </Button>
                  )}
                  {onOpenLibrary && (
                    <Button variant="ghost" className="h-12 w-full gap-2" onClick={onOpenLibrary}>
                      <Library className="h-4 w-4" />
                      {t('review.openLibrary')}
                    </Button>
                  )}
                </div>
              </>
            ) : dueOnly && dueCount === 0 ? (
              <>
                <div className="space-y-1 text-center">
                  <p className="text-base font-semibold tracking-tight-apple">{t('review.emptyNothingDueTitle')}</p>
                  <p className="text-sm text-muted-foreground">{t('review.emptyNothingDueBody')}</p>
                </div>
                {metricsRow}
                <div className="space-y-2">
                  <Button variant="outline" className="h-12 w-full gap-2" onClick={() => setDueOnly(false)}>
                    {t('review.showAllCards')}
                  </Button>
                  {onOpenLibrary && (
                    <Button variant="ghost" className="h-12 w-full gap-2" onClick={onOpenLibrary}>
                      <Library className="h-4 w-4" />
                      {t('review.openLibrary')}
                    </Button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div>
                  <p data-slot="review-count-deck" className="text-[32px] font-mono font-semibold leading-9 tabular-nums tracking-tight-apple text-primary">{deckCount}</p>
                  <p className="text-sm text-muted-foreground">
                    {dueOnly
                      ? t('review.cardsDueNow', { count: deckCount })
                      : t('review.cardsInDeck', { count: deckCount })}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">{langSummary} · {statusSummary}</p>
                </div>
                {metricsRow}
                <Button
                  className="h-12 w-full gap-2"
                  onClick={startReview}
                >
                  <Brain className="h-5 w-5" />
                  {t('review.startSession')}
                </Button>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
          <CardHeader className="border-b border-border/60 px-6 py-5">
            <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
              <Settings2 className="h-4 w-4 text-muted-foreground" />
              {t('review.sessionSettings')}
            </CardTitle>
            <CardDescription>{t('review.configureDeck')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6 px-6 py-6">
            <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-muted/20">
              <div className="flex min-h-11 items-center justify-between gap-4 px-4 py-3">
                <div className="space-y-0.5">
                  <Label className="text-sm font-medium">{t('review.onlyDue')}</Label>
                  <p className="text-xs text-muted-foreground">
                    {t('review.onlyDueDesc')}
                  </p>
                </div>
                <Switch checked={dueOnly} onCheckedChange={setDueOnly} />
              </div>
            </div>
            {/* Per-language review policy (BRK-04): replaces the retired
                global hide-parents switch. Radio rows, not a Select, so the
                3-select filter grid below is unchanged. No save button —
                choosing an option recounts hero/badge/deck immediately. */}
            {langFilter !== 'all' ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">
                  {t('review.reviewPolicyFor', { language: languages.find(l => l.id === langFilter)?.name ?? langFilter })}
                </p>
                <div
                  role="radiogroup"
                  aria-label={t('review.reviewPolicyFor', { language: languages.find(l => l.id === langFilter)?.name ?? langFilter })}
                  data-slot="review-policy-group"
                  className="grid gap-2 xl:grid-cols-3"
                >
                  {POLICY_OPTIONS.map(option => {
                    const selected = reviewPolicyForLanguage(settings, langFilter) === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-slot="review-policy-option"
                        data-policy={option.value}
                        onClick={() => updateSettings({
                          reviewPolicyByLanguage: {
                            ...(settings.reviewPolicyByLanguage ?? {}),
                            [langFilter]: option.value,
                          },
                        })}
                        className={cn(
                          'flex min-h-11 items-start gap-2 rounded-xl border px-4 py-3 text-left transition-colors',
                          selected
                            ? 'border-primary bg-primary/5'
                            : 'border-border/70 bg-muted/20 hover:bg-muted/40',
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
                            selected ? 'border-primary' : 'border-muted-foreground/50',
                          )}
                        >
                          {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold tracking-tight-apple">{t(option.labelKey)}</span>
                          <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{t(option.descKey)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">{t('review.policyNonDestructive')}</p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-sm font-medium">{t('review.reviewPolicyLabel')}</p>
                <p className="text-xs text-muted-foreground">{t('review.policyAllHint')}</p>
                {languagesWithFamilies.length > 0 ? (
                  <div className="overflow-hidden rounded-xl border border-border/70 bg-muted/20">
                    {languagesWithFamilies.map(language => (
                      <button
                        key={language.id}
                        type="button"
                        data-slot="review-policy-summary-row"
                        data-language={language.id}
                        onClick={() => setLangFilter(language.id)}
                        className="flex min-h-11 w-full items-center justify-between gap-4 px-4 py-2 text-left text-sm transition-colors hover:bg-muted/40"
                      >
                        <span className="font-medium">{language.name}</span>
                        <span className="text-muted-foreground">
                          {t(POLICY_OPTIONS.find(o => o.value === reviewPolicyForLanguage(settings, language.id))?.labelKey ?? 'review.policyBoth')}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">{t('review.policyFamiliesEmpty')}</p>
                )}
                <p className="text-xs text-muted-foreground">{t('review.policyNonDestructive')}</p>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <Globe className="h-4 w-4" />
                  {t('review.languageLabel')}
                </Label>
                <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
                  <SelectTrigger className="min-h-11 w-full">
                    <SelectValue placeholder={t('common.allLanguages')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.allLanguages')}</SelectItem>
                    {languages.map(l => (
                      <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <Filter className="h-4 w-4" />
                  {t('review.learningStatusLabel')}
                </Label>
                <Select value={statusFilter} onValueChange={(val) => setStatusFilter(val ?? 'all')}>
                  <SelectTrigger className="min-h-11 w-full" aria-describedby={statusFilter === 'learning' ? 'review-status-learning-hint' : undefined}>
                    <SelectValue placeholder={t('common.allStatuses')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.allStatuses')}</SelectItem>
                    <SelectItem value="new">{t('common.status.new')}</SelectItem>
                    <SelectItem value="learning">{t('review.statusLearningGroup')}</SelectItem>
                    <SelectItem value="known">{t('common.status.known')}</SelectItem>
                    {legacyLevel && (
                      <SelectItem value={statusFilter}>
                        {t('review.statusLevelOnly', { status: t(`common.status.${statusLabelKey[statusFilter as LearningStatus]}`) })}
                      </SelectItem>
                    )}
                  </SelectContent>
                </Select>
                {statusFilter === 'learning' && (
                  <p id="review-status-learning-hint" className="text-xs text-muted-foreground">
                    {t('review.statusLearningHint')}
                  </p>
                )}
              </div>
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <Layers className="h-4 w-4" />
                  {t('review.cardLimitLabel')}
                </Label>
                <Select
                  value={sessionLimit === 0 ? '1000' : String(sessionLimit)}
                  onValueChange={(val) => setSessionLimit(val === '1000' ? 0 : Number.parseInt(val ?? '20', 10))}
                >
                  <SelectTrigger className="min-h-11 w-full">
                    <SelectValue placeholder={t('review.cardsOption', { count: 20 })} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">{t('review.cardsOption', { count: 10 })}</SelectItem>
                    <SelectItem value="20">{t('review.cardsOption', { count: 20 })}</SelectItem>
                    <SelectItem value="50">{t('review.cardsOption', { count: 50 })}</SelectItem>
                    <SelectItem value="100">{t('review.cardsOption', { count: 100 })}</SelectItem>
                    <SelectItem value="1000">{t('review.allAvailable')}</SelectItem>
                  </SelectContent>
                </Select>
                {/* Dealt vs matching: the limit only slices the deck the
                    hero count describes; it never changes the counts. */}
                <p className="text-xs text-muted-foreground">
                  {t('review.sessionSizeHelper', {
                    dealt: sessionLimit === 0 ? deckCount : Math.min(sessionLimit, deckCount),
                    matching: deckCount,
                  })}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

      {practiceWithAiCard}
      <AiClozeDialog open={isPracticeOpen} onOpenChange={setIsPracticeOpen} onConfigureAi={onConfigureAi} />
    </PageLayout>
  );
}

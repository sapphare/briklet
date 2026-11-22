import { useGamification } from '../hooks/useGamification';
import { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Button } from '../components/ui/button';
import { 
  Card, 
  CardContent, 
  CardDescription, 
  CardFooter, 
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
  Clock,
  BookOpen,
  RotateCw,
  Layers,
  Filter,
  Globe,
  Settings2,
  X,
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { resolveTranslation, parentWordKeys } from '../lib/vocab';
import { Progress } from '../components/ui/progress';
import { Label } from '../components/ui/label';
import { Switch } from '../components/ui/switch';
import { cn } from '../lib/utils';
import { WordAnnotation, LearningStatus } from '../types';
import { applySrs, isDue } from '../lib/srs';
import { safeLanguageFilter } from '../lib/preferences';
import { statusOrder } from '../lib/status';
import { motion, AnimatePresence } from 'motion/react';
import AiClozeDialog from '../components/AiClozeDialog';
import PageHeader from '../components/PageHeader';
import PageLayout from '../components/PageLayout';

// Review ladder excludes 'ignore' — the canonical statusOrder (status.ts) includes
// it as a display bucket, so filter it here instead of duplicating the ladder.
const reviewLadder = statusOrder.filter(s => s !== 'ignore');

const getNextStatus = (status: LearningStatus, correct: boolean): LearningStatus => {
  if (status === 'ignore') return 'ignore';
  const idx = reviewLadder.indexOf(status);
  if (correct) {
    return idx >= reviewLadder.length - 1 ? status : reviewLadder[idx + 1];
  }
  return idx <= 0 ? status : reviewLadder[idx - 1];
};

interface ReviewViewProps {
  autoStartKey?: number | null;
  onReviewingChange?: (reviewing: boolean) => void;
  /** Opens AI settings from the cloze practice setup notice. */
  onConfigureAi?: () => void;
}

export default function ReviewView({ autoStartKey, onReviewingChange, onConfigureAi }: ReviewViewProps) {
  const { vocabulary, languages, saveWord, settings, updateSettings, preferences, updatePreferences } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();
  const { recordActivity, recordStreak } = useGamification();
  const [isReviewing, setIsReviewing] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [deck, setDeck] = useState<WordAnnotation[]>([]);
  const [isFlipped, setIsFlipped] = useState(false);
  const [sessionStats, setSessionStats] = useState({ correct: 0, incorrect: 0, leveledUp: 0 });
  const [remainingIndices, setRemainingIndices] = useState<number[]>([]);

  // Persisted, screen-specific filters (deck language + status survive
  // navigation and restart); the transient session state stays local.
  const langFilter = safeLanguageFilter(preferences.reviewLanguage, languages);
  const statusFilter = preferences.reviewStatus;
  const setLangFilter = (value: string) => updatePreferences({ reviewLanguage: value });
  const setStatusFilter = (value: string) => updatePreferences({ reviewStatus: value });
  const [limit, setLimit] = useState<string>('20');
  const [dueOnly, setDueOnly] = useState(true);
  const [showHow, setShowHow] = useState(false);

  useEffect(() => {
    onReviewingChange?.(isReviewing);
    return () => onReviewingChange?.(false);
  }, [isReviewing, onReviewingChange]);

  const vocabList = useMemo(() => Object.values(vocabulary), [vocabulary]);

  // The vocabulary the setup screen is describing — everything on this page
  // (Deck Stats, the available count) follows the Language filter.
  const scopedVocab = useMemo(
    () => (langFilter === 'all' ? vocabList : vocabList.filter(v => v.language === langFilter)),
    [vocabList, langFilter],
  );

  // Ignored words never enter the review flow (and never count as due) —
  // they're ignored for a reason and the status filter has no Ignore option.
  // Parent/lemma entries are excluded from the deck and Due Now when "hide
  // parent words" is on — the lemma's forms are reviewed instead.
  const dueNowCount = useMemo(() => {
    const parents = settings.hideParentWords ? parentWordKeys(vocabulary) : null;
    return scopedVocab.filter(w =>
      w.status !== 'ignore' &&
      isDue(w) &&
      (!parents || !parents.has(`${w.word.toLowerCase()}_${w.language}`)),
    ).length;
  }, [scopedVocab, settings.hideParentWords, vocabulary]);

  // Everything the current settings would put in a deck, before the card limit.
  const matchingCards = useMemo(() => {
    const parents = settings.hideParentWords ? parentWordKeys(vocabulary) : null;
    return scopedVocab.filter(item => {
      if (item.status === 'ignore') return false;
      if (dueOnly && !isDue(item)) return false;
      if (parents?.has(`${item.word.toLowerCase()}_${item.language}`)) return false;
      return statusFilter === 'all' || item.status === statusFilter;
    });
  }, [scopedVocab, settings.hideParentWords, vocabulary, dueOnly, statusFilter]);

  const startReview = () => {
    // Shuffle and limit
    const filtered = [...matchingCards].sort(() => Math.random() - 0.5).slice(0, parseInt(limit));

    if (filtered.length === 0) {
      if (dueOnly && dueNowCount === 0) {
        addToast(t('toasts.noDue'), 'info');
      } else {
        addToast(t('toasts.noMatchFilters'), 'info');
      }
      return;
    }

    setDeck(filtered);
    setRemainingIndices(filtered.map((_, i) => i));
    setIsFlipped(false);
    setSessionStats({ correct: 0, incorrect: 0, leveledUp: 0 });
    // A previous session may have been left mid-drag; a fresh deck must not
    // start on the old translate/rotate.
    resetDrag();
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

  const handleAnswer = (correct: boolean) => {
    if (!currentWord) return;
    if (currentWord) {
      const key = `${currentWord.word.toLowerCase()}_${currentWord.language}`;
      // Use the LIVE data (deck is a snapshot; saveWord may have changed it on a requeue)
      const live = vocabulary[key];
      const liveStatus = live?.status ?? currentWord.status;

      // Advance/demote the word's learning status on the ladder
      const newStatus = getNextStatus(liveStatus, correct);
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

  // --- Swipe to grade -----------------------------------------------------
  // Dragging the card right answers "correct", left answers "incorrect" (same
  // mapping as the ← / → keys); a press that never really moved still flips.
  const SWIPE_THRESHOLD = 84;
  const dragRef = useRef<{ startX: number; startY: number; dragging: boolean } | null>(null);
  const swipedRef = useRef(false);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const resetDrag = () => {
    dragRef.current = null;
    setIsDragging(false);
    setDragX(0);
  };

  // The single way out of a session (the X button, Escape, and the completion
  // screen all call this): the flip and any in-flight drag/translate are
  // dropped together, so nothing the gesture left behind can surface later.
  const stopReview = () => {
    resetDrag();
    swipedRef.current = false;
    setIsFlipped(false);
    setIsReviewing(false);
  };

  const handleCardPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragRef.current = { startX: e.clientX, startY: e.clientY, dragging: false };
  };

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.dragging) {
      // Only a predominantly horizontal drag arms the swipe, so the gesture
      // never fights a scroll or a stray vertical finger movement.
      if (Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy)) return;
      drag.dragging = true;
      setIsDragging(true);
    }
    setDragX(dx);
  };

  const handleCardPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const dx = drag ? e.clientX - drag.startX : 0;
    const swiped = !!drag?.dragging && Math.abs(dx) >= SWIPE_THRESHOLD;
    const correct = dx > 0;
    resetDrag();
    if (!swiped) return;
    // Swallow the click that follows this pointerup, or the card would answer
    // AND flip.
    swipedRef.current = true;
    handleAnswer(correct);
  };

  const handleCardClick = () => {
    if (swipedRef.current) {
      swipedRef.current = false;
      return;
    }
    setIsFlipped(f => !f);
  };

  // Keyboard shortcuts: Space flips the card, ← / → answer incorrect / correct
  useEffect(() => {
    if (!isReviewing || !currentWord) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't hijack typing or let a focused button double-fire on Space
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.target instanceof HTMLButtonElement) return;
      if (e.repeat) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped(f => !f);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleAnswer(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleAnswer(false);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        stopReview();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReviewing, currentWord, isFlipped, handleAnswer]);

  if (isReviewing && remainingIndices.length === 0) {
    return (
      <div className="focused-safe-area h-full min-h-0">
      <div className="h-full overflow-y-auto p-4 sm:p-8 max-w-2xl mx-auto text-center space-y-8 py-12 sm:py-20">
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
        <Button onClick={() => stopReview()} className="gap-2">
          <RotateCcw className="h-4 w-4" />
          {t('review.backToSetup')}
        </Button>
      </div>
      </div>
    );
  }

  if (isReviewing && currentWord) {
    const progress = ((deck.length - remainingIndices.length) / deck.length) * 100;

    return (
      <div className="focused-safe-area h-full min-h-0">
      <div data-slot="review-session" className="mx-auto flex h-full min-h-0 w-full max-w-2xl flex-col gap-3 p-3 sm:gap-6 sm:p-8">
        <div className="flex shrink-0 items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            className="shrink-0"
            onClick={() => stopReview()}
            aria-label={t('review.exitSessionAria')}
          >
            <X className="h-4 w-4" />
          </Button>
          <div className="flex-1 space-y-2">
            <div className="flex justify-between items-center text-sm font-medium text-muted-foreground">
              <span>{t('common.progress')}</span>
              <span>{deck.length - remainingIndices.length} / {deck.length}</span>
            </div>
            <Progress value={progress} className="h-1.5" />
          </div>
        </div>

        <div className="flex min-h-0 flex-1 items-center justify-center py-1 sm:py-4">
          {/* Swipe surface — the drag transform lives on this wrapper so it never
              fights the flip animation's rotateY on the card inside. */}
          <div
            data-slot="review-card-swipe"
            className="group relative h-full min-h-[260px] max-h-[56vh] w-full max-w-md cursor-pointer touch-none select-none sm:min-h-[320px] md:h-auto md:min-h-0 md:max-h-none md:aspect-[4/3]"
            style={{
              transform: dragX !== 0 ? `translateX(${dragX}px) rotate(${dragX * 0.02}deg)` : undefined,
              transition: isDragging ? 'none' : 'transform 200ms ease-out',
            }}
            onPointerDown={handleCardPointerDown}
            onPointerMove={handleCardPointerMove}
            onPointerUp={handleCardPointerUp}
            onPointerCancel={handleCardPointerUp}
            onClick={handleCardClick}
          >
            {/* Swipe affordance — icon only (the words stay on the bottom
                buttons). It sits in the bottom corner the drag REVEALS, well
                away from the vocabulary in the middle of the card. */}
            <div
              data-slot="swipe-correct"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 z-10 flex items-end justify-start rounded-3xl bg-green-500/10 p-4 text-green-600 transition-opacity duration-150 sm:p-5',
                dragX > 24 ? 'opacity-100' : 'opacity-0',
              )}
            >
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <div
              data-slot="swipe-incorrect"
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-0 z-10 flex items-end justify-end rounded-3xl bg-red-500/10 p-4 text-red-500 transition-opacity duration-150 sm:p-5',
                dragX < -24 ? 'opacity-100' : 'opacity-0',
              )}
            >
              <XCircle className="h-8 w-8" />
            </div>
            <AnimatePresence mode="wait">
            <motion.div
              key={currentWord.id + (isFlipped ? '-back' : '-front')}
              initial={{ rotateY: isFlipped ? -90 : 90, opacity: 0 }}
              animate={{ rotateY: 0, opacity: 1 }}
              exit={{ rotateY: isFlipped ? 90 : -90, opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="h-full w-full"
            >
              <Card className={cn(
                "w-full h-full flex flex-col items-center justify-center text-center p-5 sm:p-8 border-2 transition-colors rounded-3xl",
                isFlipped ? "bg-primary/5 border-primary/20" : "bg-card border-hairline"
              )}>
                <div className="absolute top-4 left-4">
                  <Badge variant="outline" className="gap-1 rounded-full border-hairline">
                    <Globe className="h-3 w-3" />
                    {languages.find(l => l.id === currentWord.language)?.name}
                  </Badge>
                </div>
                
                <div className="space-y-6">
                  {!isFlipped ? (
                    <div className="space-y-2">
                      <h2 className="text-4xl font-semibold tracking-tight-apple sm:text-5xl">{currentWord.word}</h2>
                      {currentWord.parentWord && (
                        <p className="text-sm text-muted-foreground italic">
                          {t('review.parentPrefix')}{currentWord.parentWord}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <h2 className="text-3xl font-semibold tracking-tight-apple text-primary sm:text-4xl">{resolveTranslation(vocabulary, currentWord)}</h2>
                      {currentWord.definition && (
                        <p className="text-muted-foreground italic text-base">{currentWord.definition}</p>
                      )}
                      {currentWord.tags.length > 0 && (
                        <div className="flex flex-wrap justify-center gap-1 pt-4">
                          {currentWord.tags.map(tag => (
                            <Badge key={tag} variant="secondary" className="text-[10px] rounded-full">
                              {tag}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="absolute bottom-6 flex items-center gap-2 text-xs text-muted-foreground">
                  <RotateCcw className="h-3 w-3" />
                  <span className="desktop-only-hint">{t('review.clickFlip')}</span>
                  <span className="touch-only-hint">{t('review.tapFlip')}</span>
                </div>
              </Card>
            </motion.div>
            </AnimatePresence>
          </div>
        </div>

        <div className="hidden items-center justify-center gap-2 text-xs text-muted-foreground sm:flex">
          <span className="flex items-center gap-1.5">
            <kbd className="rounded-md border border-hairline bg-muted px-1.5 py-0.5 font-mono text-[10px]">Space</kbd>
            {t('review.spaceKey')}
          </span>
          <span className="text-muted-foreground/50">·</span>
          <span className="flex items-center gap-1.5">
            <kbd className="rounded-md border border-hairline bg-muted px-1.5 py-0.5 font-mono text-[10px]">←</kbd>
            {t('review.incorrectKey')}
          </span>
          <span className="text-muted-foreground/50">·</span>
          <span className="flex items-center gap-1.5">
            <kbd className="rounded-md border border-hairline bg-muted px-1.5 py-0.5 font-mono text-[10px]">→</kbd>
            {t('review.correctKey')}
          </span>
        </div>

        <div className="grid shrink-0 grid-cols-2 gap-3 sm:gap-4">
          <Button 
            variant="outline" 
            size="lg" 
            className="h-14 gap-1.5 border-red-200 text-red-500 hover:bg-red-50 hover:text-red-600 dark:border-red-900/50 dark:hover:bg-red-900/20 sm:h-16 sm:gap-2"
            onClick={(e) => {
              e.currentTarget.blur();
              handleAnswer(false);
            }}
          >
            <XCircle className="h-5 w-5 sm:h-6 sm:w-6" />
            {t('review.incorrectButton')}
          </Button>
          <Button 
            variant="outline" 
            size="lg" 
            className="h-14 gap-1.5 border-green-200 text-green-500 hover:bg-green-50 hover:text-green-600 dark:border-green-900/50 dark:hover:bg-green-900/20 sm:h-16 sm:gap-2"
            onClick={(e) => {
              e.currentTarget.blur();
              handleAnswer(true);
            }}
          >
            <CheckCircle2 className="h-5 w-5 sm:h-6 sm:w-6" />
            {t('review.correctButton')}
          </Button>
        </div>
      </div>
      </div>
    );
  }

  return (
    <PageLayout>
      <PageHeader
        icon={Brain}
        title={t('review.title')}
        subtitle={t('review.subtitle')}
        actions={(
          <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setShowHow(v => !v)}>
            <Info className="h-4 w-4" />
            {t('review.howItWorks')}
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform duration-200", showHow && "rotate-180")} />
          </Button>
        )}
      />

      <div className="md:hidden">
        <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground" onClick={() => setShowHow(v => !v)}>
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

      {/* Practice with AI — intentionally outside the SRS session: its own card,
          its own copy, no review grading chrome. */}
      <Card className="gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
        <CardHeader className="border-b border-border/60 px-6 py-4">
          <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
            <Sparkles className="h-4 w-4 text-primary" />
            {t('review.practiceWithAi')}
          </CardTitle>
          <CardDescription>{t('review.practiceDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
          <p className="text-xs text-muted-foreground">{t('aiCloze.noSrsNote')}</p>
          <Button variant="outline" className="min-h-11 gap-2" onClick={() => setIsPracticeOpen(true)}>
            <Sparkles className="h-4 w-4" />
            {t('review.practiceWithAi')}
          </Button>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <Card className="gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
          <CardHeader className="border-b border-border/60 px-6 py-5">
            <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-tight-apple">
              <Settings2 className="h-4 w-4 text-muted-foreground" />
              {t('review.sessionSettings')}
            </CardTitle>
            <CardDescription>{t('review.configureDeck')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-6 px-6 py-6">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <Globe className="h-4 w-4" />
                  {t('review.languageLabel')}
                </Label>
                <Select value={langFilter} onValueChange={(val) => setLangFilter(val ?? 'all')}>
                  <SelectTrigger className="w-full">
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
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t('common.allStatuses')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('common.allStatuses')}</SelectItem>
                    <SelectItem value="learning-1">{t('common.status.learning1')}</SelectItem>
                    <SelectItem value="learning-2">{t('common.status.learning2')}</SelectItem>
                    <SelectItem value="learning-3">{t('common.status.learning3')}</SelectItem>
                    <SelectItem value="known">{t('common.status.known')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="flex items-center gap-2 text-sm font-medium">
                  <Layers className="h-4 w-4" />
                  {t('review.cardLimitLabel')}
                </Label>
                <Select value={limit} onValueChange={(val) => setLimit(val ?? '20')}>
                  <SelectTrigger className="w-full">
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
                {/* How many cards the current language/status/due filters would
                    actually deal — same list startReview draws from. */}
                <p className="text-xs text-muted-foreground">
                  {t('review.cardsAvailable', { count: matchingCards.length })}
                  {langFilter === 'all' ? '' : t('review.inLanguage', { language: languages.find(l => l.id === langFilter)?.name ?? langFilter })}
                </p>
              </div>
            </div>
            <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-muted/20">
              <div className="flex items-center justify-between gap-4 px-4 py-4">
                <div className="space-y-0.5">
                  <Label className="text-sm font-medium">{t('review.onlyDue')}</Label>
                  <p className="text-xs text-muted-foreground">
                    {t('review.onlyDueDesc')}
                  </p>
                </div>
                <Switch checked={dueOnly} onCheckedChange={setDueOnly} />
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-4">
                <div className="space-y-0.5">
                  <Label className="text-sm font-medium">{t('review.hideParentWords')}</Label>
                  <p className="text-xs text-muted-foreground">
                    {t('review.hideParentWordsDesc')}
                  </p>
                </div>
                <Switch
                  checked={settings.hideParentWords}
                  onCheckedChange={(val) => updateSettings({ hideParentWords: val })}
                />
              </div>
            </div>
          </CardContent>
          <CardFooter className="border-t border-border/60 bg-muted/20 px-6 py-4">
            <Button 
              className="h-10 w-full gap-2" 
              onClick={startReview}
              disabled={vocabList.length === 0}
            >
              <Brain className="h-5 w-5" />
              {t('review.startSession')}
            </Button>
          </CardFooter>
        </Card>

        <Card className="self-start gap-0 rounded-xl border border-border/70 bg-card py-0 ring-0">
          <CardHeader className="border-b border-border/60 px-6 py-5">
            <CardTitle className="text-lg font-semibold tracking-tight-apple">{t('review.deckStats')}</CardTitle>
            <CardDescription>{t('review.availableForReview')}</CardDescription>
          </CardHeader>
          <CardContent className="px-6 py-1">
            <div className="divide-y divide-border/50">
              <div className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Clock className="h-4 w-4" />
                  {t('review.dueNow')}
                </span>
                <span className="font-semibold text-lg text-primary">{dueNowCount}</span>
              </div>
              <div className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <BookOpen className="h-4 w-4" />
                  {t('review.totalVocabulary')}
                </span>
                <span className="font-semibold text-lg">{scopedVocab.length}</span>
              </div>
              <div className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <RotateCw className="h-4 w-4" />
                  {t('review.learning')}
                </span>
                <span className="font-semibold text-lg text-amber-400">
                  {scopedVocab.filter(v => v.status.startsWith('learning')).length}
                </span>
              </div>
              <div className="flex items-center justify-between py-3">
                <span className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-4 w-4" />
                  {t('review.known')}
                </span>
                <span className="font-semibold text-lg text-green-500">
                  {scopedVocab.filter(v => v.status === 'known').length}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
      <AiClozeDialog open={isPracticeOpen} onOpenChange={setIsPracticeOpen} onConfigureAi={onConfigureAi} />
    </PageLayout>
  );
}

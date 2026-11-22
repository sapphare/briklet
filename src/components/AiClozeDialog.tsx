import { useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { AiClientError } from '../lib/ai/aiClient';
import { getAiKey } from '../lib/ai/secureKey';
import {
  CLOZE_COUNT_MAX,
  CLOZE_WORDS_MAX,
  isClozeAnswerCorrect,
  isNearMiss,
  requestClozeSet,
  selectClozeWords,
} from '../lib/ai/cloze';
import type { ClozeExercise } from '../lib/ai/cloze';
import { isRtlLanguage } from '../lib/rtl';
import { cn } from '../lib/utils';

const ERROR_KEYS: Record<string, string> = {
  'bad-request': 'aiCloze.error.badRequest',
  'invalid-response': 'aiCloze.invalidExercise',
  'rate-limited': 'aiCloze.error.rateLimited',
  credits: 'aiCloze.error.credits',
  forbidden: 'aiCloze.error.forbidden',
  'provider-busy': 'aiCloze.error.providerBusy',
  'model-unavailable': 'aiCloze.error.modelUnavailable',
  truncated: 'aiCloze.error.truncated',
  unauthorized: 'aiCloze.error.unauthorized',
  offline: 'aiCloze.error.offline',
  timeout: 'aiCloze.error.timeout',
  unavailable: 'aiCloze.error.unavailable',
  disabled: 'aiCloze.error.setup',
  'not-configured': 'aiCloze.error.setup',
};

interface AnswerState {
  value: string;
  checked: boolean;
  correct: boolean;
}

interface AiClozeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfigureAi?: () => void;
}

/** AI cloze practice (P5). Ephemeral: generated exercises and answers live in
 *  this component, grading is local, and nothing touches AppState or SRS. */
export default function AiClozeDialog({ open, onOpenChange, onConfigureAi }: AiClozeDialogProps) {
  const { settings, languages, vocabulary } = useApp();
  const { t } = useTranslation();

  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';
  const [language, setLanguage] = useState(homeLanguage);
  const [source, setSource] = useState<'due' | 'all'>('due');
  const [count, setCount] = useState(CLOZE_COUNT_MAX);
  const [exercises, setExercises] = useState<ClozeExercise[]>([]);
  const [answers, setAnswers] = useState<Record<number, AnswerState>>({});
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<'setup' | 'loading' | 'exercise' | 'complete'>('setup');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const [keyStatus, setKeyStatus] = useState<{ provider: string; stored: boolean } | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);

  const dueWords = selectClozeWords(vocabulary, language, 'due');
  const allWords = selectClozeWords(vocabulary, language, 'all');
  const eligible = source === 'due' ? dueWords : allWords;
  const available = settings.ai.enabled
    && settings.ai.mode === 'own-key'
    && online
    && keyStatus?.provider === settings.ai.provider
    && keyStatus.stored;
  const canGenerate = available && eligible.length > 0 && phase !== 'loading';
  const errorText = t(ERROR_KEYS[errorCode ?? ''] ?? 'aiCloze.error.generic');
  const invalidBatch = errorCode === 'invalid-response';
  const current = exercises[index];
  const currentAnswer = answers[index];
  const correctCount = Object.values(answers).filter(answer => answer.checked && answer.correct).length;
  const answeredAny = Object.values(answers).some(answer => answer.value.trim() || answer.checked);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getAiKey(settings.ai.provider).then(key => {
      if (active) setKeyStatus({ provider: settings.ai.provider, stored: !!key });
    }).catch(() => { if (active) setKeyStatus({ provider: settings.ai.provider, stored: false }); });
    return () => { active = false; };
  }, [open, settings.ai.provider]);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => { window.removeEventListener('online', updateOnline); window.removeEventListener('offline', updateOnline); };
  }, []);

  useEffect(() => {
    if (languages.length && !languages.some(l => l.id === language)) setLanguage(homeLanguage);
  }, [languages, language, homeLanguage]);

  const resetSession = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setExercises([]);
    setAnswers({});
    setIndex(0);
    setPhase('setup');
    setErrorCode(null);
    setConfirmAbandon(false);
  };

  const close = () => {
    resetSession();
    onOpenChange(false);
  };

  const requestClose = () => {
    if (phase === 'exercise' && answeredAny) { setConfirmAbandon(true); return; }
    close();
  };

  const generate = async () => {
    if (!canGenerate) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setPhase('loading');
    setErrorCode(null);
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || requestRef.current !== controller) return;
      if (!key) { setPhase('setup'); setErrorCode('not-configured'); return; }
      const result = await requestClozeSet({
        language,
        words: eligible.slice(0, CLOZE_WORDS_MAX).map(word => word.word),
        count,
      }, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) return;
      setExercises(result.exercises);
      setAnswers({});
      setIndex(0);
      setPhase('exercise');
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorCode(error instanceof AiClientError ? error.code : 'unknown');
      setPhase('setup');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  const check = () => {
    if (!current || !currentAnswer || currentAnswer.checked) return;
    const value = currentAnswer.value;
    if (!value.trim()) return;
    setAnswers(previous => ({ ...previous, [index]: { value, checked: true, correct: isClozeAnswerCorrect(value, current.answer) } }));
  };

  const setAnswerValue = (value: string) => {
    setAnswers(previous => {
      const existing = previous[index];
      if (existing?.checked) return previous;
      return { ...previous, [index]: { value, checked: false, correct: false } };
    });
  };

  const next = () => {
    if (index + 1 >= exercises.length) {
      if (currentAnswer?.checked) setPhase('complete');
      return;
    }
    setIndex(index + 1);
  };

  const renderPrompt = (prompt: string) => prompt.split(/(_{2,})/).map((part, partIndex) => /^_{2,}$/.test(part)
    ? <span key={partIndex} role="img" aria-label={t('aiCloze.missingWord')} className="mx-1 inline-block h-4 min-w-16 border-b-2 border-primary align-baseline"></span>
    : <span key={partIndex}>{part}</span>);

  const dialogClass = cn(
    '!left-0 !top-auto !bottom-0 !flex !h-[min(720px,calc(100dvh-1rem))] !max-h-[100dvh] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !gap-0 !overflow-hidden !p-0 !rounded-b-none !rounded-t-2xl border border-hairline bg-popover pb-[calc(1rem_+_var(--app-safe-bottom))] brick-shadow-lg',
    'sm:!left-1/2 sm:!top-1/2 sm:!bottom-auto sm:!h-auto sm:!max-h-[85dvh] sm:!w-[calc(100%-2rem)] sm:!max-w-[640px] sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-2xl sm:!pb-0',
  );

  return <Dialog open={open} onOpenChange={nextOpen => { if (nextOpen) onOpenChange(true); else requestClose(); }}>
    <DialogContent showCloseButton={false} className={dialogClass} aria-busy={phase === 'loading'} dir={isRtlLanguage(language) ? 'rtl' : undefined}>
      <DialogClose asChild>
        <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 min-h-11 min-w-11" aria-label={t('aiCloze.close')} disabled={phase === 'loading'}><X className="size-4" /></Button>
      </DialogClose>

      <header className="shrink-0 border-b border-hairline bg-muted/40 p-4 pr-14 sm:p-6 sm:pr-14">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-control border border-primary/20 bg-primary/10 text-primary"><Sparkles className="size-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="font-heading text-xl font-bold">{t(phase === 'complete' ? 'aiCloze.completeTitle' : 'aiCloze.title')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              {settings.ai.provider === 'anthropic' ? 'Anthropic' : 'OpenRouter'} · {t(!online ? 'aiCloze.statusOffline' : !settings.ai.enabled ? 'aiCloze.statusDisabled' : available ? 'aiCloze.statusReady' : 'aiCloze.setupTitle')}
            </DialogDescription>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
        {!available ? <div className="space-y-3 rounded-control border border-hairline bg-muted/40 p-4">
          <p className="text-sm font-medium">{t('aiCloze.setupTitle')}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('aiCloze.setupBody')}</p>
          {onConfigureAi && <Button type="button" className="min-h-11" onClick={() => { close(); onConfigureAi(); }}>{t('aiCloze.enableAi')}</Button>}
        </div> : phase === 'setup' ? <div className="space-y-4">
          <div className="grid gap-2">
            <Label htmlFor="cloze-language" className="text-sm font-medium">{t('aiCloze.language')}</Label>
            <Select value={language} onValueChange={value => { if (value) { setLanguage(value); setSource('due'); } }}>
              <SelectTrigger id="cloze-language" className="w-full min-h-11"><SelectValue /></SelectTrigger>
              <SelectContent>{languages.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('aiCloze.sourceWords')}</legend>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="cloze-source" className="size-4 accent-primary" checked={source === 'due'} disabled={dueWords.length === 0} onChange={() => setSource('due')} />
              <span>{t('aiCloze.dueWords')} ({dueWords.length})</span>
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="radio" name="cloze-source" className="size-4 accent-primary" checked={source === 'all'} disabled={allWords.length === 0} onChange={() => setSource('all')} />
              <span>{t('aiCloze.allSavedWords')} ({allWords.length})</span>
            </label>
          </fieldset>
          {eligible.length > 0 ? <div className="space-y-2 rounded-control border border-hairline bg-muted/40 p-3">
            <p className="text-xs font-medium text-muted-foreground">{t('aiCloze.wordCount', { count: eligible.length })}</p>
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {eligible.map(word => <span key={word.word} className="rounded-pill border border-hairline bg-card px-2.5 py-1 text-xs" title={word.translation}>{word.word}</span>)}
            </div>
            {source === 'all' && allWords.length === CLOZE_WORDS_MAX && <p className="text-xs text-muted-foreground">{t('aiCloze.truncatedWords', { count: CLOZE_WORDS_MAX })}</p>}
          </div> : <p className="rounded-control border border-hairline bg-muted/40 p-3 text-sm text-muted-foreground">{t('aiCloze.noWords')}</p>}
          <div className="space-y-2">
            <span className="text-sm font-medium">{t('aiCloze.questionsCount')}</span>
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t('aiCloze.decrease')} disabled={count <= 1} onClick={() => setCount(value => Math.max(1, value - 1))}>−</Button>
              <span className="min-w-8 text-center font-mono">{count}</span>
              <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" aria-label={t('aiCloze.increase')} disabled={count >= CLOZE_COUNT_MAX} onClick={() => setCount(value => Math.min(CLOZE_COUNT_MAX, value + 1))}>+</Button>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('aiCloze.whatIsSent')}</p>
          {errorCode && <p role="alert" className="text-sm text-destructive">{errorText}</p>}
        </div> : phase === 'loading' ? <div className="space-y-3" aria-hidden="true">
          {Array.from({ length: 3 }).map((_, skeletonIndex) => <div key={skeletonIndex} className="h-16 w-full animate-pulse rounded-control bg-muted" />)}
          <p role="status" className="pt-2 text-sm text-muted-foreground">{t('aiCloze.generating')}</p>
        </div> : phase === 'complete' ? <div className="space-y-4 text-center">
          <p className="font-heading text-2xl font-bold">{t('aiCloze.score', { correct: correctCount, total: exercises.length })}</p>
          <p className="text-sm text-muted-foreground">{t('aiCloze.noSrsNote')}</p>
        </div> : current ? <div className="space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">{t('aiCloze.questionProgress', { current: index + 1, total: exercises.length })}</p>
            <div role="progressbar" aria-valuemin={1} aria-valuemax={exercises.length} aria-valuenow={index + 1} className="h-1.5 w-full overflow-hidden rounded-pill bg-muted">
              <div className="h-full bg-primary" style={{ width: `${((index + 1) / exercises.length) * 100}%` }} />
            </div>
          </div>
          <p className="text-lg leading-relaxed" dir={isRtlLanguage(language) ? 'rtl' : undefined}>{renderPrompt(current.prompt)}</p>
          <div className="grid gap-2">
            <Label htmlFor="cloze-answer" className="text-sm font-medium">{t('aiCloze.answerLabel')}</Label>
            <Input
              id="cloze-answer"
              autoFocus
              value={currentAnswer?.value ?? ''}
              disabled={currentAnswer?.checked}
              onChange={event => setAnswerValue(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (!currentAnswer?.checked) check();
              }}
            />
            <Button type="button" className="min-h-11 justify-self-start" onClick={check} disabled={!currentAnswer?.value?.trim() || currentAnswer?.checked}>{t('aiCloze.check')}</Button>
          </div>
          {currentAnswer?.checked && <div role="status" aria-live="polite" className="space-y-1 rounded-control border border-hairline bg-muted/40 p-3 text-sm">
            {currentAnswer.correct ? <p className="font-medium text-primary">{t('aiCloze.correct')}</p>
              : <>
                  <p className="font-medium">{t(isNearMiss(currentAnswer.value, current.answer) ? 'aiCloze.nearMiss' : 'aiCloze.incorrect', { answer: current.answer })}</p>
                  {isNearMiss(currentAnswer.value, current.answer) && <p className="text-xs text-muted-foreground">{t('aiCloze.answerClose')}</p>}
                </>}
          </div>}
        </div> : null}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
        {!available ? <Button type="button" className="min-h-11" onClick={close}>{t('aiCloze.close')}</Button>
          : confirmAbandon ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setConfirmAbandon(false)}>{t('aiCloze.stay')}</Button>
              <Button type="button" variant="destructive" className="min-h-11" onClick={close}>{t('aiCloze.abandon')}</Button>
            </>
          : phase === 'setup' ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('aiCloze.cancel')}</Button>
              <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={!canGenerate}><Sparkles className="size-4" />{invalidBatch ? t('aiCloze.regenerate') : t('aiCloze.generate')}</Button>
            </>
          : phase === 'loading' ? <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('aiCloze.cancel')}</Button>
          : phase === 'complete' ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={resetSession}>{t('aiCloze.practiceAgain')}</Button>
              <Button type="button" className="min-h-11" onClick={close}>{t('aiCloze.done')}</Button>
            </>
          : <>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setIndex(Math.max(0, index - 1))} disabled={index === 0}>{t('aiCloze.previous')}</Button>
              <Button type="button" className="min-h-11" onClick={next} disabled={!currentAnswer?.checked && index + 1 >= exercises.length}>{index + 1 >= exercises.length ? t('aiCloze.done') : t('aiCloze.next')}</Button>
            </>}
      </footer>
    </DialogContent>
  </Dialog>;
}

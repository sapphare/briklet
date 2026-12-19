import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';
import { getAiKey } from '../lib/ai/secureKey';
import { useAiReadiness } from '../lib/ai/useAiReadiness';
import { clearAiError, reportAiError } from '../lib/ai/readiness';
import {
  STORY_WORDS_LIMIT,
  countWords,
  requestStoryDraft,
  selectStoryWords,
  storyLengthBudget,
  storyTextPayload,
  verifyStoryWords,
} from '../lib/ai/story';
import type { StoryDraft, StoryLength } from '../lib/ai/story';
import { isRtlLanguage } from '../lib/rtl';
import { cn } from '../lib/utils';

const LEVELS = ['Auto', 'A1', 'A2', 'B1', 'B2', 'C1'] as const;

const ERROR_KEYS: Record<string, string> = {
  'bad-request': 'aiStory.error.badRequest',
  'invalid-response': 'aiStory.error.invalid',
  'rate-limited': 'aiStory.error.rateLimited',
  credits: 'aiStory.error.credits',
  forbidden: 'aiStory.error.forbidden',
  'provider-busy': 'aiStory.error.providerBusy',
  'model-unavailable': 'aiStory.error.modelUnavailable',
  truncated: 'aiStory.error.truncated',
  unauthorized: 'aiStory.error.unauthorized',
  offline: 'aiStory.error.offline',
  timeout: 'aiStory.error.timeout',
  unavailable: 'aiStory.error.unavailable',
  disabled: 'aiStory.error.setup',
  'not-configured': 'aiStory.error.setup',
};

interface AiStoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens Settings; the shell passes it the same way it does for the reader. */
  onConfigureAi?: () => void;
  /** Opens a just-saved text in the reader (§22 "Save and read"). */
  onOpenText?: (id: string) => void;
}

/**
 * AI story generation (P3 / Surface A). One structured request, a preview the
 * user can edit, and exactly one addText on save — nothing is written earlier.
 */
export default function AiStoryDialog({ open, onOpenChange, onConfigureAi, onOpenText }: AiStoryDialogProps) {
  const { settings, languages, vocabulary, addText } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();

  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';
  const [language, setLanguage] = useState(homeLanguage);
  const [level, setLevel] = useState('Auto');
  const [length, setLength] = useState<StoryLength>('medium');
  const [topic, setTopic] = useState('');
  const [useWords, setUseWords] = useState(false);
  const [draft, setDraft] = useState<StoryDraft | null>(null);
  const [sentWords, setSentWords] = useState<{ word: string; translation: string }[]>([]);
  const [baseline, setBaseline] = useState<StoryDraft | null>(null);
  const [stage, setStage] = useState<'form' | 'loading' | 'preview'>('form');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<'discard' | 'regenerate' | null>(null);
  const { readiness } = useAiReadiness();
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [viewport, setViewport] = useState<CSSProperties>({});
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);
  // §22: turning AI off must stop an in-flight generation, never eat a draft.
  useEffect(() => {
    if (settings.ai.enabled) return;
    requestRef.current?.abort();
    requestRef.current = null;
    setStage(prev => prev === 'loading' ? 'form' : prev);
  }, [settings.ai.enabled]);

  const dueWords = selectStoryWords(vocabulary, language, undefined, undefined, { settings, languages });
  const available = readiness.canRequest && online;
  const isDirty = !!draft && !!baseline
    && (draft.title !== baseline.title || draft.content !== baseline.content);
  const canGenerate = available && stage !== 'loading' && (topic.trim().length > 0 || (useWords && dueWords.length > 0));
  const wordCount = draft ? countWords(draft.content) : 0;
  const budget = storyLengthBudget(length);
  const wordUsage = draft && sentWords.length > 0 ? verifyStoryWords(draft.content, sentWords, language) : null;
  const effectiveError = errorCode ?? readiness.errorCode ?? null;
  const errorText = t(ERROR_KEYS[effectiveError ?? ''] ?? 'aiStory.error.generic');
  const statusText = !online
    ? t('aiStory.statusOffline')
    : readiness.code === 'ai-disabled'
      ? t('aiStory.statusDisabled')
      : readiness.canRequest
        ? t(readiness.verification === 'key' ? 'aiStory.statusReady' : 'aiStory.statusUnverified')
        : t('aiStory.setupTitle');

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => { window.removeEventListener('online', updateOnline); window.removeEventListener('offline', updateOnline); };
  }, []);

  useEffect(() => {
    const visible = window.visualViewport;
    if (!open || !visible) return;
    const update = () => setViewport({
      '--story-viewport-height': `${visible.height}px`,
      '--story-viewport-bottom': `${Math.max(0, window.innerHeight - visible.height - visible.offsetTop)}px`,
    } as CSSProperties);
    update();
    visible.addEventListener('resize', update);
    visible.addEventListener('scroll', update);
    return () => { visible.removeEventListener('resize', update); visible.removeEventListener('scroll', update); };
  }, [open]);

  useEffect(() => {
    if (languages.length && !languages.some(l => l.id === language)) setLanguage(homeLanguage);
  }, [languages, language, homeLanguage]);

  const reset = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setDraft(null);
    setBaseline(null);
    setStage('form');
    setErrorCode(null);
    setConfirming(null);
  };

  const close = () => {
    reset();
    onOpenChange(false);
  };

  const requestClose = () => {
    if (stage === 'loading') { close(); return; }
    if (draft && isDirty) { setConfirming('discard'); return; }
    close();
  };

  const generate = async () => {
    if (!canGenerate) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setStage('loading');
    setErrorCode(null);
    setConfirming(null);
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || requestRef.current !== controller) return;
      if (!key) { setStage('form'); setErrorCode('not-configured'); return; }
      const requestedWords = useWords ? dueWords : [];
      const result = await requestStoryDraft({
        language,
        level,
        length,
        topic: topic.trim(),
        words: requestedWords,
      }, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) return;
      setDraft(result);
      setBaseline(result);
      setSentWords(requestedWords);
      setStage('preview');
      clearAiError(settings.ai);
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorCode(reportAiError(settings.ai, error) ?? 'unknown');
      setStage('form');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  const save = (read = false) => {
    if (!draft || !draft.title.trim() || !draft.content.trim()) return;
    // The ONLY write in this surface: one text, no provenance, no vocabulary.
    const id = addText(storyTextPayload(draft, language));
    addToast(t('aiStory.saved'));
    if (read && onOpenText) {
      close();
      onOpenText(id);
      return;
    }
    close();
  };

  const regenerate = () => {
    if (draft && isDirty) { setConfirming('regenerate'); return; }
    void generate();
  };

  const dialogClass = cn(
    '!left-0 !top-auto !bottom-[var(--story-viewport-bottom,0px)] !flex !h-[min(720px,calc(var(--story-viewport-height,100dvh)*.94))] !max-h-[var(--story-viewport-height,100dvh)] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !gap-0 !overflow-hidden !p-0 !rounded-b-none !rounded-t-2xl border border-border bg-popover pb-[calc(1rem_+_var(--app-safe-bottom))] brick-shadow-lg',
    'sm:!left-1/2 sm:!top-1/2 sm:!bottom-auto sm:!h-auto sm:!max-h-[85dvh] sm:!w-[calc(100%-2rem)] sm:!max-w-[680px] sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-2xl sm:!pb-0',
  );

  return <Dialog open={open} onOpenChange={next => { if (next) onOpenChange(true); else requestClose(); }}>
    <DialogContent showCloseButton={false} style={viewport} className={dialogClass} aria-busy={stage === 'loading'}>
      <DialogClose asChild>
        <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 min-h-11 min-w-11" aria-label={t('common.close')}>
          <X className="size-4" />
        </Button>
      </DialogClose>

      <header className="shrink-0 border-b border-hairline bg-muted/40 p-4 pr-14 sm:p-6 sm:pr-14">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-control border border-primary/20 bg-primary/10 text-primary"><Sparkles className="size-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="font-heading text-xl font-bold">{draft ? t('aiStory.previewTitle') : t('aiStory.title')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              {settings.ai.provider === 'anthropic' ? 'Anthropic' : 'OpenRouter'} · {statusText}
              {draft && <span className="ml-2 rounded-pill border border-hairline bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">{t('aiStory.draftBadge')}</span>}
            </DialogDescription>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
        {!available && !draft ? <div className="space-y-3 rounded-control border border-hairline bg-muted/40 p-4">
          <p className="text-sm font-medium">{t('aiStory.setupTitle')}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('aiStory.setupBody')}</p>
          {effectiveError && effectiveError !== 'not-configured' && <p role="alert" className="text-sm text-destructive">{errorText}</p>}
          {onConfigureAi && <Button type="button" className="min-h-11" onClick={() => { close(); onConfigureAi(); }}>{t('aiStory.enableInSettings')}</Button>}
        </div> : confirming ? <div className="space-y-4">
          <p className="font-heading text-lg font-semibold">{t('aiStory.confirmDiscardTitle')}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('aiStory.confirmDiscardBody')}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" onClick={() => setConfirming(null)}>{t('aiStory.keepEditing')}</Button>
            <Button type="button" variant="destructive" className="min-h-11" onClick={() => {
              if (confirming === 'regenerate') void generate();
              else close();
            }}>{confirming === 'regenerate' ? t('aiStory.regenerate') : t('aiStory.discard')}</Button>
          </div>
        </div> : stage === 'loading' ? <div className="space-y-3" aria-hidden="true">
          <div className="h-5 w-2/3 animate-pulse rounded bg-muted" />
          {Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-3 w-full animate-pulse rounded bg-muted" />)}
          <p role="status" className="pt-2 text-sm text-muted-foreground">{t('aiStory.generating')}</p>
        </div> : draft ? <div className="space-y-4">
          {!available && <p role="status" className="rounded-control border border-hairline bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">{t('aiStory.offlineDraft')}</p>}
          <div className="grid gap-2">
            <Label htmlFor="story-title" className="text-sm font-medium">{t('aiStory.titleLabel')}</Label>
            <Input id="story-title" value={draft.title} maxLength={120} onChange={event => setDraft({ ...draft, title: event.target.value })} />
          </div>
          <div className="grid gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="story-content" className="text-sm font-medium">{t('aiStory.textLabel')}</Label>
              <span className={cn('text-xs text-muted-foreground', (wordCount < budget.minWords || wordCount > budget.maxWords) && 'text-chart-2')}>{t('aiStory.wordsCount', { count: wordCount })}</span>
            </div>
            <Textarea
              id="story-content"
              className="min-h-64 max-h-[40dvh] resize-y whitespace-pre-wrap"
              dir={isRtlLanguage(language) ? 'rtl' : undefined}
              value={draft.content}
              onChange={event => setDraft({ ...draft, content: event.target.value })}
            />
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t('aiStory.meta', { count: sentWords.length, language: languages.find(l => l.id === language)?.name ?? language, level })} · {t('aiStory.draftHint')}
          </p>
          {wordUsage && <div className="space-y-2 rounded-control border border-hairline bg-muted/40 p-3">
            <p className="text-xs font-medium">{t('aiStory.wordsUsed', { used: wordUsage.used.length, total: sentWords.length })}</p>
            <div className="flex flex-wrap gap-1.5">
              {wordUsage.used.map(word => <span key={`used-${word.word}`} className="rounded-pill border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs" title={word.translation}>{word.word}</span>)}
              {wordUsage.missing.map(word => <span key={`missing-${word.word}`} className="rounded-pill border border-dashed border-hairline bg-card px-2.5 py-1 text-xs text-muted-foreground" title={t('aiStory.wordMissingTitle', { word: word.translation })}>{word.word}</span>)}
            </div>
            {wordUsage.missing.length > 0 && <p className="text-xs leading-relaxed text-muted-foreground">{t('aiStory.wordsMissingHint')}</p>}
          </div>}
        </div> : <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="story-language" className="text-sm font-medium">{t('common.language')}</Label>
              <Select value={language} onValueChange={value => { if (value) setLanguage(value); }}>
                <SelectTrigger id="story-language" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{languages.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="story-level" className="text-sm font-medium">{t('aiStory.level')}</Label>
              <Select value={level} onValueChange={value => { if (value) setLevel(value); }}>
                <SelectTrigger id="story-level" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{LEVELS.map(value => <SelectItem key={value} value={value}>{value === 'Auto' ? t('aiStory.levelAuto') : value}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs leading-relaxed text-muted-foreground">{t('aiStory.levelHint')}</p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="story-length" className="text-sm font-medium">{t('aiStory.length')}</Label>
              <Select value={length} onValueChange={value => { if (value) setLength(value as StoryLength); }}>
                <SelectTrigger id="story-length" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="short">{t('aiStory.lengthShort', { count: storyLengthBudget('short').maxWords })}</SelectItem>
                  <SelectItem value="medium">{t('aiStory.lengthMedium', { count: storyLengthBudget('medium').maxWords })}</SelectItem>
                  <SelectItem value="long">{t('aiStory.lengthLong', { count: storyLengthBudget('long').maxWords })}</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs leading-relaxed text-muted-foreground">{t('aiStory.lengthHint', { min: budget.minWords, max: budget.maxWords })}</p>
            </div>
          </div>
          <div className="grid gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="story-topic" className="text-sm font-medium">{t('aiStory.topic')}</Label>
              <span className="text-xs text-muted-foreground">{topic.length}/120</span>
            </div>
            <Input id="story-topic" value={topic} maxLength={120} placeholder={t('aiStory.topicPlaceholder')} onChange={event => setTopic(event.target.value)} />
          </div>
          {dueWords.length > 0 && <div className="space-y-2 rounded-control border border-hairline bg-muted/40 p-3">
            <label className="flex min-h-11 items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-sm font-medium"><Switch checked={useWords} onCheckedChange={setUseWords} aria-label={t('aiStory.useWords')} />{t('aiStory.useWords')}</span>
              <span className="text-xs text-muted-foreground">{t('aiStory.wordsAvailable', { count: Math.min(dueWords.length, STORY_WORDS_LIMIT) })}</span>
            </label>
            {useWords && <>
              <div className="flex flex-wrap gap-1.5">
                {dueWords.slice(0, 3).map(word => <span key={word.word} className="rounded-pill border border-hairline bg-card px-2.5 py-1 text-xs" title={word.translation}>{word.word}</span>)}
                {dueWords.length > 3 && <span className="rounded-pill border border-hairline bg-card px-2.5 py-1 text-xs text-muted-foreground">{t('aiStory.moreWords', { count: dueWords.length - 3 })}</span>}
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">{t('aiStory.wordsSent')}</p>
            </>}
          </div>}
          {effectiveError && <p role="alert" className="text-sm text-destructive">{errorText}</p>}
        </div>}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
        {!available && !draft ? <Button type="button" className="min-h-11" onClick={close}>{t('common.close')}</Button>
          : confirming ? null
          : stage === 'loading' ? <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('common.cancel')}</Button>
          : draft ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={requestClose}>{t('aiStory.discard')}</Button>
              <Button type="button" variant="ghost" className="min-h-11" onClick={regenerate} disabled={!available}><RefreshCw className="size-4" />{t('aiStory.regenerate')}</Button>
              <Button type="button" className="min-h-11" onClick={() => save()} disabled={!draft.title.trim() || !draft.content.trim()}>{t('aiStory.saveToLibrary')}</Button>
              {onOpenText && <Button type="button" className="min-h-11" onClick={() => save(true)} disabled={!draft.title.trim() || !draft.content.trim()}>{t('aiStory.saveAndRead')}</Button>}
            </> : <>
              <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('common.cancel')}</Button>
              <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={!canGenerate}><Sparkles className="size-4" />{errorCode ? t('aiStory.tryAgain') : t('aiStory.generate')}</Button>
            </>}
      </footer>
    </DialogContent>
  </Dialog>;
}

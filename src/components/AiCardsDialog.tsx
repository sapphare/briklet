import { useEffect, useRef, useState } from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Textarea } from './ui/textarea';
import { AiClientError } from '../lib/ai/aiClient';
import { getAiKey } from '../lib/ai/secureKey';
import {
  CARDS_EXCERPT_MAX,
  CARDS_MAX,
  annotateExisting,
  requestCardSet,
  saveCardDrafts,
} from '../lib/ai/cards';
import type { CardDraft } from '../lib/ai/cards';
import { resolveTranslationTarget } from '../lib/ai/translation';
import { isRtlLanguage } from '../lib/rtl';
import { cn } from '../lib/utils';

const COUNT_OPTIONS = [3, 5, 8, CARDS_MAX] as const;

const ERROR_KEYS: Record<string, string> = {
  'bad-request': 'aiCards.error.badRequest',
  'invalid-response': 'aiCards.error.invalid',
  'rate-limited': 'aiCards.error.rateLimited',
  credits: 'aiCards.error.credits',
  forbidden: 'aiCards.error.forbidden',
  'provider-busy': 'aiCards.error.providerBusy',
  'model-unavailable': 'aiCards.error.modelUnavailable',
  truncated: 'aiCards.error.truncated',
  unauthorized: 'aiCards.error.unauthorized',
  offline: 'aiCards.error.offline',
  timeout: 'aiCards.error.timeout',
  unavailable: 'aiCards.error.unavailable',
  disabled: 'aiCards.error.setup',
  'not-configured': 'aiCards.error.setup',
};

interface Row {
  draft: CardDraft;
  selected: boolean;
  duplicate: boolean;
  updateAnyway: boolean;
  existingTranslation?: string;
  status: 'new' | 'saved' | 'failed';
}

interface AiCardsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfigureAi?: () => void;
}

/** AI card-set drafting (P4 / Surface B): configure → review → confirm → save.
 *  Nothing reaches the vocabulary before the explicit confirmation. */
export default function AiCardsDialog({ open, onOpenChange, onConfigureAi }: AiCardsDialogProps) {
  const { settings, languages, texts, vocabulary, saveWord } = useApp();
  const { addToast } = useToast();
  const { t } = useTranslation();

  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';
  const [mode, setMode] = useState<'topic' | 'passage'>('topic');
  const [topic, setTopic] = useState('');
  const [passageTextId, setPassageTextId] = useState(texts[0]?.id ?? '');
  const [language, setLanguage] = useState(homeLanguage);
  const [translationLanguage, setTranslationLanguage] = useState(
    resolveTranslationTarget(settings.ai.translationTarget, homeLanguage, languages),
  );
  const [count, setCount] = useState(5);
  const [rows, setRows] = useState<Row[]>([]);
  const [step, setStep] = useState<'form' | 'loading' | 'review' | 'confirm' | 'saving' | 'result'>('form');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [keyStatus, setKeyStatus] = useState<{ provider: string; stored: boolean } | null>(null);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);

  const selectedText = texts.find(text => text.id === passageTextId);
  const excerpt = mode === 'passage' ? (selectedText?.content ?? '').slice(0, CARDS_EXCERPT_MAX) : '';
  const available = settings.ai.enabled
    && settings.ai.mode === 'own-key'
    && online
    && keyStatus?.provider === settings.ai.provider
    && keyStatus.stored;
  const selectedRows = rows.filter(row => row.selected && row.draft.word.trim() && row.draft.translation.trim());
  const canGenerate = available && step !== 'loading' && (mode === 'passage' ? excerpt.trim().length > 0 : topic.trim().length > 0);
  const errorText = t(ERROR_KEYS[errorCode ?? ''] ?? 'aiCards.error.generic');
  const failedRows = rows.filter(row => row.status === 'failed');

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
    if (languages.length && !languages.some(l => l.id === translationLanguage)) {
      setTranslationLanguage(resolveTranslationTarget(settings.ai.translationTarget, homeLanguage, languages));
    }
  }, [languages, language, translationLanguage, homeLanguage, settings.ai.translationTarget]);

  const reset = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setRows([]);
    setStep('form');
    setErrorCode(null);
  };

  const close = () => {
    reset();
    onOpenChange(false);
  };

  const generate = async () => {
    if (!canGenerate) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setStep('loading');
    setErrorCode(null);
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || requestRef.current !== controller) return;
      if (!key) { setStep('form'); setErrorCode('not-configured'); return; }
      const result = await requestCardSet({
        language,
        translationLanguage,
        topic: mode === 'topic' ? topic.trim() : undefined,
        excerpt: mode === 'passage' ? excerpt : undefined,
        count,
      }, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) return;
      const annotated = annotateExisting(result.cards, vocabulary, language);
      setRows(annotated.map(({ card, existing }) => ({
        draft: { ...card },
        selected: !existing,
        duplicate: !!existing,
        updateAnyway: false,
        existingTranslation: existing?.translation,
        status: 'new' as const,
      })));
      setStep('review');
    } catch (error) {
      if (controller.signal.aborted) return;
      setErrorCode(error instanceof AiClientError ? error.code : 'unknown');
      setStep('form');
    } finally {
      if (requestRef.current === controller) requestRef.current = null;
    }
  };

  const updateRow = (index: number, changes: Partial<Row> | ((row: Row) => Partial<Row>)) => {
    setRows(previous => previous.map((row, i) => i === index
      ? { ...row, ...(typeof changes === 'function' ? changes(row) : changes) }
      : row));
  };

  const save = (cards: CardDraft[]) => {
    if (!cards.length) return;
    setStep('saving');
    const result = saveCardDrafts(cards, language, saveWord);
    const savedSet = new Set(result.saved);
    const failedSet = new Set(result.failed.map(entry => entry.card));
    setRows(previous => previous.map(row => savedSet.has(row.draft)
      ? { ...row, status: 'saved', selected: false }
      : failedSet.has(row.draft)
        ? { ...row, status: 'failed' }
        : row));
    if (result.failed.length === 0) {
      addToast(t('aiCards.savedToast', { count: result.saved.length }));
      close();
      return;
    }
    setStep('result');
  };

  const confirmSave = () => save(selectedRows.map(row => row.draft));
  const retryFailed = () => {
    const cards = failedRows.map(row => row.draft);
    setRows(previous => previous.map(row => row.status === 'failed' ? { ...row, status: 'new' } : row));
    save(cards);
  };

  const selectableRows = rows.filter(row => !(row.duplicate && !row.updateAnyway));
  const allSelected = selectableRows.length > 0 && selectableRows.every(row => row.selected);
  const toggleAll = () => {
    const target = !allSelected;
    setRows(previous => previous.map(row => (row.duplicate && !row.updateAnyway ? row : { ...row, selected: target })));
  };

  const dialogClass = cn(
    '!left-0 !top-auto !bottom-0 !flex !h-[min(760px,calc(100dvh-1rem))] !max-h-[100dvh] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !gap-0 !overflow-hidden !p-0 !rounded-b-none !rounded-t-2xl border border-hairline bg-popover pb-[calc(1rem_+_var(--app-safe-bottom))] brick-shadow-lg',
    'sm:!left-1/2 sm:!top-1/2 sm:!bottom-auto sm:!h-auto sm:!max-h-[85dvh] sm:!w-[calc(100%-2rem)] sm:!max-w-[760px] sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-2xl sm:!pb-0',
  );

  return <Dialog open={open} onOpenChange={next => { if (next) onOpenChange(true); else if (step === 'saving') return; else close(); }}>
    <DialogContent showCloseButton={false} className={dialogClass} aria-busy={step === 'loading' || step === 'saving'}>
      <DialogClose asChild>
        <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 min-h-11 min-w-11" aria-label={t('common.close')} disabled={step === 'saving'}><X className="size-4" /></Button>
      </DialogClose>

      <header className="shrink-0 border-b border-hairline bg-muted/40 p-4 pr-14 sm:p-6 sm:pr-14">
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-control border border-primary/20 bg-primary/10 text-primary"><Sparkles className="size-5" /></span>
          <div className="min-w-0">
            <DialogTitle className="font-heading text-xl font-bold">{step === 'form' || step === 'loading' ? t('aiCards.title') : t('aiCards.reviewTitle')}</DialogTitle>
            <DialogDescription className="mt-1 text-xs">
              {settings.ai.provider === 'anthropic' ? 'Anthropic' : 'OpenRouter'} · {t(!online ? 'aiCards.statusOffline' : !settings.ai.enabled ? 'aiCards.statusDisabled' : available ? 'aiCards.statusReady' : 'aiCards.setupTitle')}
              {rows.length > 0 && <span className="ml-2 rounded-pill border border-hairline bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">{t('aiCards.draftBadge', { count: rows.length })}</span>}
            </DialogDescription>
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
        {!available ? <div className="space-y-3 rounded-control border border-hairline bg-muted/40 p-4">
          <p className="text-sm font-medium">{t('aiCards.setupTitle')}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('aiCards.setupBody')}</p>
          {onConfigureAi && <Button type="button" className="min-h-11" onClick={() => { close(); onConfigureAi(); }}>{t('aiCards.enableInSettings')}</Button>}
        </div> : step === 'form' ? <div className="space-y-4">
          <div className="grid gap-2">
            <span className="text-sm font-medium">{t('aiCards.from')}</span>
            <div className="flex flex-wrap gap-2">
              {(['topic', 'passage'] as const).map(value => <Button key={value} type="button" size="sm" variant={mode === value ? 'secondary' : 'outline'} className="min-h-11" aria-pressed={mode === value} onClick={() => setMode(value)}>{value === 'topic' ? t('aiCards.modeTopic') : t('aiCards.modePassage')}</Button>)}
            </div>
          </div>
          {mode === 'topic' ? <div className="grid gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <Label htmlFor="cards-topic" className="text-sm font-medium">{t('aiCards.topic')}</Label>
              <span className="text-xs text-muted-foreground">{topic.length}/120</span>
            </div>
            <Input id="cards-topic" value={topic} maxLength={120} placeholder={t('aiCards.topicPlaceholder')} onChange={event => setTopic(event.target.value)} />
          </div> : <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="cards-text" className="text-sm font-medium">{t('aiCards.passage')}</Label>
              <Select value={passageTextId} onValueChange={value => { if (value) setPassageTextId(value); }}>
                <SelectTrigger id="cards-text" className="w-full min-h-11"><SelectValue placeholder={t('aiCards.passagePlaceholder')} /></SelectTrigger>
                <SelectContent>{texts.map(text => <SelectItem key={text.id} value={text.id}>{text.title} · {languages.find(l => l.id === text.language)?.name ?? text.language}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            {selectedText && <div className="space-y-1">
              <p className="whitespace-pre-wrap break-words rounded-control border border-hairline bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">{excerpt}</p>
              <p className="text-xs text-muted-foreground">{t('aiCards.excerptNote', { count: Math.min(selectedText.content.length, CARDS_EXCERPT_MAX) })}</p>
            </div>}
          </div>}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="cards-count" className="text-sm font-medium">{t('aiCards.count')}</Label>
              <Select value={String(count)} onValueChange={value => { if (value) setCount(Number(value)); }}>
                <SelectTrigger id="cards-count" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{COUNT_OPTIONS.map(value => <SelectItem key={value} value={String(value)}>{value}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="cards-language" className="text-sm font-medium">{t('aiCards.wordsIn')}</Label>
              <Select value={language} onValueChange={value => { if (value) setLanguage(value); }}>
                <SelectTrigger id="cards-language" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{languages.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="cards-target" className="text-sm font-medium">{t('aiCards.translateInto')}</Label>
              <Select value={translationLanguage} onValueChange={value => { if (value) setTranslationLanguage(value); }}>
                <SelectTrigger id="cards-target" className="w-full min-h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{languages.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{t('aiCards.noXpNote')}</p>
          {errorCode && <p role="alert" className="text-sm text-destructive">{errorText}</p>}
        </div> : step === 'loading' ? <div className="space-y-3" aria-hidden="true">
          {Array.from({ length: 5 }).map((_, index) => <div key={index} className="h-14 w-full animate-pulse rounded-control bg-muted" />)}
          <p role="status" className="pt-2 text-sm text-muted-foreground">{t('aiCards.generating')}</p>
        </div> : step === 'confirm' ? <div className="space-y-4">
          <p className="font-heading text-lg font-semibold">{t('aiCards.confirmTitle', { count: selectedRows.length })}</p>
          <p className="text-sm leading-relaxed text-muted-foreground">{t('aiCards.confirmBody')}</p>
        </div> : <div className="space-y-3">
          {step === 'result' && <p className="rounded-control border border-hairline bg-muted/40 p-3 text-sm">{t('aiCards.result', { saved: rows.filter(row => row.status === 'saved').length, failed: failedRows.length })}</p>}
          {step === 'review' && <div className="flex flex-wrap items-center justify-between gap-2">
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={toggleAll} aria-pressed={allSelected}>{t('aiCards.selectAll')}</Button>
            <span className="text-xs text-muted-foreground">{t('aiCards.reviewHint')}</span>
          </div>}
          <ul className="space-y-3">
            {rows.map((row, index) => <li key={`${row.draft.word}_${index}`} className={cn('space-y-2 rounded-control border border-hairline p-3', row.status === 'failed' && 'border-destructive/40 bg-destructive/5')}>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={row.selected}
                  disabled={step === 'saving' || (row.duplicate && !row.updateAnyway)}
                  aria-label={t('aiCards.include', { word: row.draft.word })}
                  onChange={event => updateRow(index, { selected: event.target.checked })}
                />
                <span className="min-w-0 flex-1 truncate font-medium" dir={isRtlLanguage(language) ? 'rtl' : undefined}>{row.draft.word}</span>
                {row.duplicate ? <span className="rounded-pill border border-hairline bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">{t('aiCards.alreadySaved')}</span>
                  : <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('aiCards.newBadge')}</span>}
                {row.status === 'saved' && <span className="text-xs text-primary">{t('aiCards.savedBadge')}</span>}
                {row.status === 'failed' && <span className="text-xs text-destructive">{t('aiCards.failedBadge')}</span>}
              </div>
              {row.duplicate && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span>{t('aiCards.existingTranslation', { translation: row.existingTranslation ?? '—' })}</span>
                {!row.updateAnyway && <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={() => updateRow(index, { updateAnyway: true, selected: true })}>{t('aiCards.updateAnyway')}</Button>}
              </div>}
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  aria-label={t('aiCards.translationLabel')}
                  value={row.draft.translation}
                  disabled={step === 'saving' || (row.duplicate && !row.updateAnyway)}
                  onChange={event => updateRow(index, ({ draft }) => ({ draft: { ...draft, translation: event.target.value } }))}
                />
                <Input
                  aria-label={t('aiCards.definitionLabel')}
                  placeholder={t('aiCards.definitionLabel')}
                  value={row.draft.definition ?? ''}
                  disabled={step === 'saving'}
                  onChange={event => updateRow(index, ({ draft }) => ({ draft: { ...draft, definition: event.target.value } }))}
                />
              </div>
              <Textarea
                aria-label={t('aiCards.exampleLabel')}
                placeholder={t('aiCards.exampleLabel')}
                className="min-h-16"
                dir={isRtlLanguage(language) ? 'rtl' : undefined}
                maxLength={160}
                value={row.draft.example ?? ''}
                disabled={step === 'saving'}
                onChange={event => updateRow(index, ({ draft }) => ({ draft: { ...draft, example: event.target.value } }))}
              />
            </li>)}
          </ul>
          {errorCode && <p role="alert" className="text-sm text-destructive">{errorText}</p>}
        </div>}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
        {!available ? <Button type="button" className="min-h-11" onClick={close}>{t('common.close')}</Button>
          : step === 'form' ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('common.cancel')}</Button>
              <Button type="button" className="min-h-11" onClick={() => void generate()} disabled={!canGenerate}><Sparkles className="size-4" />{errorCode ? t('aiCards.tryAgain') : t('aiCards.generate')}</Button>
            </>
          : step === 'loading' ? <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('common.cancel')}</Button>
          : step === 'confirm' ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setStep('review')}>{t('aiCards.keepEditing')}</Button>
              <Button type="button" className="min-h-11" onClick={confirmSave}>{t('aiCards.saveCards', { count: selectedRows.length })}</Button>
            </>
          : step === 'result' ? <>
              <Button type="button" variant="outline" className="min-h-11" onClick={close}>{t('common.close')}</Button>
              {failedRows.length > 0 && <Button type="button" className="min-h-11" onClick={retryFailed}><RefreshCw className="size-4" />{t('aiCards.retryFailed', { count: failedRows.length })}</Button>}
            </>
          : <>
              <Button type="button" variant="outline" className="min-h-11" onClick={close} disabled={step === 'saving'}>{t('common.cancel')}</Button>
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => void generate()} disabled={step === 'saving'}><RefreshCw className="size-4" />{t('aiCards.regenerate')}</Button>
              <Button type="button" className="min-h-11" onClick={() => setStep('confirm')} disabled={step === 'saving' || selectedRows.length === 0}>{t('aiCards.saveCards', { count: selectedRows.length })}</Button>
            </>}
      </footer>
    </DialogContent>
  </Dialog>;
}

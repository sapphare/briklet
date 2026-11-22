import { cancelRequest, finishRequest } from '../lib/ai/requestLifecycle';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AlertCircle, BookOpen, CheckCircle2, Copy, MessageCircle, Plus, Send, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';
import { chatComplete, AiClientError } from '../lib/ai/aiClient';
import type { AiMessage } from '../lib/ai/aiClient';
import { buildChatContext, currentTextExcerpt } from '../lib/ai/contextBuilder';
import { requestGrammarReply } from '../lib/ai/grammar';
import type { GrammarFeedback } from '../lib/ai/grammar';
import { getAiKey } from '../lib/ai/secureKey';
import {
  ROLEPLAY_MAX_TURNS,
  ROLEPLAY_SCENARIOS,
  appendRoleplayTurn,
  roleplayAtCap,
  setLastLearnerCorrection,
  requestRoleplayTurn,
} from '../lib/ai/roleplay';
import type { ResolvedScenario, RoleplayScenario, RoleplaySession } from '../lib/ai/roleplay';
import { chatText } from '../locales/chat';
import { cn } from '../lib/utils';

const ROLEPLAY_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'] as const;

const RP_ERROR_KEYS: Record<string, string> = {
  'bad-request': 'aiRoleplay.error.badRequest',
  'rate-limited': 'aiRoleplay.error.rateLimited',
  credits: 'aiRoleplay.error.credits',
  unauthorized: 'aiRoleplay.error.unauthorized',
  offline: 'aiRoleplay.error.offline',
  timeout: 'aiRoleplay.error.timeout',
  unavailable: 'aiRoleplay.error.unavailable',
  disabled: 'aiRoleplay.error.setup',
  'not-configured': 'aiRoleplay.error.setup',
  'invalid-response': 'aiRoleplay.error.invalid',
  // Provider-layer codes added with the reliability fix: each names the real
  // cause instead of the old catch-all "try again".
  forbidden: 'aiRoleplay.error.forbidden',
  'provider-busy': 'aiRoleplay.error.providerBusy',
  'model-unavailable': 'aiRoleplay.error.modelUnavailable',
  truncated: 'aiRoleplay.error.truncated',
};

/** Tutor-chat inline error copy: same provider codes, chat namespace. */
const CHAT_ERROR_KEYS: Record<string, Parameters<typeof chatText>[1]> = {
  'bad-request': 'modelInvalid',
  'rate-limited': 'rateLimited',
  unauthorized: 'keyRejected',
  offline: 'offlineOnly',
  timeout: 'requestTimeout',
  unavailable: 'providerUnavailable',
  disabled: 'setupBody',
  'not-configured': 'setupBody',
  'invalid-response': 'invalidReply',
  cancelled: 'requestCancelled',
  credits: 'outOfCredits',
  forbidden: 'forbidden',
  'provider-busy': 'providerBusy',
  'model-unavailable': 'modelUnavailable',
  truncated: 'truncated',
};

export default function BrikkyChatDialog({ open, onOpenChange, currentTextId, onConfigure }: { open: boolean; onOpenChange: (open: boolean) => void; currentTextId?: string | null; onConfigure?: () => void }) {
  const { settings, vocabulary, texts, languages } = useApp();
  const { addToast } = useToast();
  const { t: chrome } = useTranslation();
  const t = (key: Parameters<typeof chatText>[1]) => chatText(settings.uiLocale, key);
  const [turns, setTurns] = useState<AiMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code?: string } | null>(null);
  // Grammar check: session-local, default off. Feedback is display-only and is
  // keyed by the assistant turn it belongs to (never persisted, never applied
  // to vocabulary or SRS).
  const [grammar, setGrammar] = useState(false);
  const [feedbackByTurn, setFeedbackByTurn] = useState<Record<number, GrammarFeedback>>({});
  const [announcement, setAnnouncement] = useState('');
  const [keyStatus, setKeyStatus] = useState<{ provider: string; stored: boolean } | null>(null);
  const [viewport, setViewport] = useState<CSSProperties>({});
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);
  const [attachText, setAttachText] = useState(false);
  const [attachWords, setAttachWords] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const endRef = useRef<HTMLDivElement>(null);
  const model = settings.ai.provider === 'anthropic' ? settings.ai.anthropicModel : settings.ai.openRouterModel;
  const available = settings.ai.enabled && settings.ai.mode === 'own-key' && online && keyStatus?.provider === settings.ai.provider && keyStatus.stored;
  const currentText = texts.find(text => text.id === currentTextId);
  const hasText = !!currentText;

  // Roleplay is an explicit MODE of this dialog. Its session state is separate
  // from the tutor history and lives only while the component is mounted.
  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';
  const [mode, setMode] = useState<'tutor' | 'roleplay'>('tutor');
  const [rpSession, setRpSession] = useState<RoleplaySession | null>(null);
  const [rpScenarioId, setRpScenarioId] = useState<string | null>(null);
  const [rpLanguage, setRpLanguage] = useState(homeLanguage);
  const [rpLevel, setRpLevel] = useState('B1');
  const [rpCorrections, setRpCorrections] = useState(false);
  const [rpInput, setRpInput] = useState('');
  const [rpBusy, setRpBusy] = useState(false);
  const [rpError, setRpError] = useState<string | null>(null);
  const [rpConfirm, setRpConfirm] = useState<'end' | 'discard' | null>(null);
  const rpRequestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { rpRequestRef.current?.abort(); }, []);
  useEffect(() => {
    if (!open) {
      cancelRequest(requestRef);
      cancelRequest(rpRequestRef);
      setBusy(false);
      setRpBusy(false);
    }
  }, [open]);
  const rpScenario = ROLEPLAY_SCENARIOS.find(scenario => scenario.id === rpScenarioId) ?? null;

  const resolveScenario = (scenario: RoleplayScenario): ResolvedScenario => ({
    title: chrome(scenario.titleKey),
    situation: chrome(scenario.situationKey),
    aiRole: chrome(scenario.aiRoleKey),
    learnerRole: chrome(scenario.learnerRoleKey),
    objective: chrome(scenario.objectiveKey),
  });
  const rpErrorText = chrome(RP_ERROR_KEYS[rpError ?? ''] ?? 'aiRoleplay.error.generic');

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getAiKey(settings.ai.provider).then(key => {
      if (active) setKeyStatus({ provider: settings.ai.provider, stored: !!key });
    }).catch(() => { if (active) setKeyStatus({ provider: settings.ai.provider, stored: false }); });
    return () => { active = false; };
  }, [open, settings.ai.provider]);

  useEffect(() => {
    const visible = window.visualViewport;
    if (!open || !visible) return;
    const update = () => setViewport({
      '--chat-viewport-height': `${visible.height}px`,
      '--chat-viewport-bottom': `${Math.max(0, window.innerHeight - visible.height - visible.offsetTop)}px`,
    } as CSSProperties);
    update();
    visible.addEventListener('resize', update);
    visible.addEventListener('scroll', update);
    return () => { visible.removeEventListener('resize', update); visible.removeEventListener('scroll', update); };
  }, [open]);

  useEffect(() => {
    if (languages.length && !languages.some(l => l.id === rpLanguage)) setRpLanguage(homeLanguage);
  }, [languages, rpLanguage, homeLanguage]);

  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [turns, busy, rpSession?.turns.length, rpBusy]);
  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => { window.removeEventListener('online', updateOnline); window.removeEventListener('offline', updateOnline); };
  }, []);

  const send = async (prompt: string, history = turns) => {
    if (!available || !prompt.trim() || busy || requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    const next = [...history, { role: 'user' as const, content: prompt.trim() }];
    setTurns(next);
    setInput('');
    setError(null);
    setAnnouncement('');
    setBusy(true);
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || requestRef.current !== controller) return;
      // Only a real bounded excerpt is ever claimed as the passage; when the
      // text has no usable content, nothing is attached instead of sending
      // title-only metadata pretending to be the text.
      const attachedText = attachText ? texts.find(text => text.id === currentTextId) : undefined;
      const excerpt = attachedText ? currentTextExcerpt(attachedText, prompt.trim()) : '';
      const attachment = attachedText && excerpt ? { id: attachedText.id, title: attachedText.title, excerpt } : undefined;
      // Toggle OFF keeps today's request byte-for-byte: the same messages and
      // the same chatComplete options. Toggle ON swaps in one structured call.
      const messages = buildChatContext(next, attachWords ? vocabulary : {}, attachment);
      if (grammar) {
        const result = await requestGrammarReply(messages, { settings: settings.ai, apiKey: key, signal: controller.signal });
        if (controller.signal.aborted) return;
        const assistantTurn = next.length;
        setTurns([...next, { role: 'assistant', content: result.reply }]);
        setAnnouncement(result.reply);
        setFeedbackByTurn(previous => ({ ...previous, [assistantTurn]: result.feedback }));
        return;
      }
      const answer = await chatComplete(messages, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) return;
      setTurns([...next, { role: 'assistant', content: answer }]);
      setAnnouncement(answer);
    } catch (cause) {
      if (!controller.signal.aborted) setError({ code: cause instanceof AiClientError ? cause.code : undefined });
    } finally { if (finishRequest(requestRef, controller)) setBusy(false); }
  };

  const retry = () => {
    const last = turns.at(-1);
    if (!error || last?.role !== 'user') return;
    void send(last.content, turns.slice(0, -1));
  };

  // --- Roleplay -------------------------------------------------------------

  const resetRoleplay = () => {
    rpRequestRef.current?.abort();
    rpRequestRef.current = null;
    setRpSession(null);
    setRpConfirm(null);
    setRpError(null);
    setRpInput('');
    setRpBusy(false);
  };

  const closeEverything = () => {
    cancelRequest(requestRef);
    setBusy(false);
    resetRoleplay();
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) { onOpenChange(true); return; }
    if (mode === 'roleplay' && rpSession && rpSession.turns.length > 0) {
      setRpConfirm('discard');
      return;
    }
    closeEverything();
  };

  const switchMode = (nextMode: 'tutor' | 'roleplay') => {
    if (nextMode === mode) return;
    if (mode === 'tutor') {
      cancelRequest(requestRef);
      setBusy(false);
    } else {
      cancelRequest(rpRequestRef);
      setRpBusy(false);
      setRpConfirm(null);
    }
    setMode(nextMode);
  };

  const startRoleplay = () => {
    if (!rpScenarioId) return;
    setRpSession({
      id: (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`),
      scenarioId: rpScenarioId,
      language: rpLanguage,
      level: rpLevel,
      corrections: rpCorrections,
      turns: [],
      startedAt: Date.now(),
    });
    setRpError(null);
    setRpConfirm(null);
    setRpInput('');
  };

  const performRoleplayTurn = async (session: RoleplaySession) => {
    if (!rpScenario || rpBusy) return;
    const scenario = resolveScenario(rpScenario);
    const controller = new AbortController();
    rpRequestRef.current = controller;
    setRpBusy(true);
    setRpError(null);
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || rpRequestRef.current !== controller) return;
      if (!key) { setRpError('not-configured'); return; }
      const result = await requestRoleplayTurn(session, scenario, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) return;
      setRpSession(previous => {
        if (!previous) return previous;
        const withCorrection = result.correction ? setLastLearnerCorrection(previous, result.correction) : previous;
        return appendRoleplayTurn(withCorrection, { role: 'character', text: result.reply });
      });
      setAnnouncement(`${scenario.aiRole}: ${result.reply}`);
    } catch (cause) {
      if (!controller.signal.aborted) setRpError(cause instanceof AiClientError ? cause.code : 'unknown');
    } finally {
      if (finishRequest(rpRequestRef, controller)) setRpBusy(false);
    }
  };

  const sendRoleplay = () => {
    const text = rpInput.trim();
    if (!rpSession || rpBusy || !text || roleplayAtCap(rpSession)) return;
    const next = appendRoleplayTurn(rpSession, { role: 'learner', text });
    setRpSession(next);
    setRpInput('');
    void performRoleplayTurn(next);
  };

  // Retry resends the last learner turn that is already in the session: the
  // history is not extended, so the turn is never duplicated.
  const retryRoleplay = () => {
    if (!rpSession || rpBusy) return;
    void performRoleplayTurn(rpSession);
  };

  const requestEndRoleplay = () => {
    if (!rpSession) return;
    cancelRequest(rpRequestRef);
    setRpBusy(false);
    if (rpSession.turns.length === 0) { resetRoleplay(); return; }
    setRpConfirm('end');
  };

  const renderCharacterText = (text: string): ReactNode => text.split(/(\*[^*]+\*)/g).map((part, index) => (
    part.startsWith('*') && part.endsWith('*') && part.length > 2
      ? <em key={index} className="text-muted-foreground">{part.slice(1, -1)}</em>
      : <span key={index}>{part}</span>
  ));

  const roleplayBody = !rpSession ? <div className="space-y-4">
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="grid gap-2">
        <Label htmlFor="rp-language" className="text-sm font-medium">{chrome('aiRoleplay.language')}</Label>
        <Select value={rpLanguage} onValueChange={value => { if (value) setRpLanguage(value); }}>
          <SelectTrigger id="rp-language" className="w-full min-h-11"><SelectValue /></SelectTrigger>
          <SelectContent>{languages.map(lang => <SelectItem key={lang.id} value={lang.id}>{lang.name}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="rp-level" className="text-sm font-medium">{chrome('aiRoleplay.level')}</Label>
        <Select value={rpLevel} onValueChange={value => { if (value) setRpLevel(value); }}>
          <SelectTrigger id="rp-level" className="w-full min-h-11"><SelectValue /></SelectTrigger>
          <SelectContent>{ROLEPLAY_LEVELS.map(level => <SelectItem key={level} value={level}>{level}</SelectItem>)}</SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="rp-corrections" className="text-sm font-medium">{chrome('aiRoleplay.corrections')}</Label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Switch id="rp-corrections" checked={rpCorrections} onCheckedChange={setRpCorrections} />
          <span className="text-xs text-muted-foreground">{chrome('aiRoleplay.correctionsHint')}</span>
        </label>
      </div>
    </div>
    <div role="radiogroup" aria-label={chrome('aiRoleplay.scenarioLabel')} className="grid gap-2 sm:grid-cols-3">
      {ROLEPLAY_SCENARIOS.map(scenario => <button
        key={scenario.id}
        type="button"
        role="radio"
        aria-checked={rpScenarioId === scenario.id}
        onClick={() => setRpScenarioId(scenario.id)}
        className={cn(
          'flex min-h-[88px] flex-col items-start gap-1 rounded-control border p-3 text-left transition-colors',
          rpScenarioId === scenario.id ? 'border-primary bg-primary/10' : 'border-hairline bg-card hover:bg-muted/40',
        )}
      >
        <span className="text-lg leading-none" aria-hidden="true">{scenario.icon}</span>
        <span className="text-sm font-semibold">{chrome(scenario.titleKey)}</span>
        <span className="w-full truncate text-xs text-muted-foreground">{chrome(scenario.objectiveKey)}</span>
      </button>)}
    </div>
    <p className="text-xs leading-relaxed text-muted-foreground">{chrome('aiRoleplay.lifetimeNote', { count: ROLEPLAY_MAX_TURNS })}</p>
    {rpError && <p role="alert" className="text-sm text-destructive">{rpErrorText}</p>}
  </div> : rpScenario ? <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-control border border-hairline bg-muted/30 px-3 py-1.5">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold">{rpScenario.icon} {chrome('aiRoleplay.sessionHeader', { scenario: chrome(rpScenario.titleKey) })}</p>
        <p className="text-xs text-muted-foreground">
          {languages.find(l => l.id === rpSession.language)?.name ?? rpSession.language} · {rpSession.level} · {rpSession.corrections ? chrome('aiRoleplay.correctionsOn') : chrome('aiRoleplay.correctionsOff')} · {chrome('aiRoleplay.endsWhenLeaving')}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span aria-live="polite" className="font-mono text-xs text-muted-foreground">{Math.min(rpSession.turns.length, ROLEPLAY_MAX_TURNS)}/{ROLEPLAY_MAX_TURNS}</span>
        <Button type="button" variant="outline" className="min-h-11" onClick={requestEndRoleplay}>{chrome('aiRoleplay.end')}</Button>
      </div>
    </div>
    {rpSession.turns.map((turn, index) => turn.role === 'learner'
      ? <div key={index} className="space-y-1">
          <div className="ml-6 rounded-control border border-hairline bg-muted p-3 text-sm">
            <p className="mb-1 text-xs font-medium text-muted-foreground">{chrome('aiRoleplay.you')}</p>
            <p className="whitespace-pre-wrap break-words">{turn.text}</p>
          </div>
          {turn.correction && <details className="ml-6 rounded-control border border-hairline bg-secondary/60 p-2 text-xs">
            <summary className="cursor-pointer font-medium">
              {turn.correction.correct ? chrome('aiRoleplay.correctionNone') : chrome('aiRoleplay.correctionOne')}
            </summary>
            {turn.correction.correct
              ? <p className="mt-1 text-muted-foreground">{chrome('aiRoleplay.correctionCorrect')}</p>
              : <div className="mt-1 space-y-1">
                  <p className="whitespace-pre-wrap break-words">{turn.correction.corrected}</p>
                  {turn.correction.explanation && <p className="text-muted-foreground">{turn.correction.explanation}</p>}
                </div>}
          </details>}
        </div>
      : <div key={index} className="mr-6 rounded-control border border-hairline bg-card p-3 text-sm">
          <p className="mb-1 font-mono text-[11px] text-muted-foreground">{rpScenario.icon} {chrome(rpScenario.titleKey)} · {chrome(rpScenario.aiRoleKey)}</p>
          <p className="whitespace-pre-wrap break-words">{renderCharacterText(turn.text)}</p>
        </div>)}
    {rpBusy && <div role="status" className="mr-6 flex items-center gap-2 rounded-control border border-hairline bg-card p-3 text-sm text-muted-foreground">
      <span className="flex gap-1" aria-hidden="true"><span className="size-1.5 animate-bounce rounded-full bg-current" /><span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:120ms]" /><span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:240ms]" /></span>
      {chrome('aiRoleplay.replying', { role: chrome(rpScenario.aiRoleKey) })}
    </div>}
    {rpError && <div role="alert" className="flex flex-wrap items-center gap-2 border-t border-destructive/20 pt-2 text-sm text-destructive">
      <AlertCircle className="size-4 shrink-0" /><p className="min-w-0 flex-1">{rpErrorText}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={retryRoleplay} disabled={!available || rpBusy}>{chrome('aiRoleplay.retry')}</Button>
    </div>}
    {roleplayAtCap(rpSession) && <p className="text-sm text-muted-foreground">{chrome('aiRoleplay.sessionComplete')}</p>}
    <div ref={endRef} />
  </div> : null;

  const roleplayFooter = !rpSession ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
    <Button type="button" variant="outline" className="min-h-11" onClick={closeEverything}>{chrome('aiRoleplay.cancel')}</Button>
    <Button type="button" className="min-h-11" onClick={startRoleplay} disabled={!rpScenarioId || !available}><Sparkles className="size-4" />{chrome('aiRoleplay.start')}</Button>
  </div> : rpConfirm ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
    <div className="mr-auto min-w-0">
      <p className="text-sm font-medium">{chrome(rpConfirm === 'discard' ? 'aiRoleplay.discardTitle' : 'aiRoleplay.endTitle')}</p>
      <p className="text-xs text-muted-foreground">{chrome('aiRoleplay.endBody')}</p>
    </div>
    <Button type="button" variant="outline" className="min-h-11" onClick={() => setRpConfirm(null)}>{chrome('aiRoleplay.keepPractising')}</Button>
    <Button type="button" variant="destructive" className="min-h-11" onClick={() => { if (rpConfirm === 'discard') closeEverything(); else resetRoleplay(); }}>{chrome(rpConfirm === 'discard' ? 'aiRoleplay.discard' : 'aiRoleplay.endSession')}</Button>
  </div> : roleplayAtCap(rpSession) ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
    <Button type="button" variant="outline" className="min-h-11" onClick={resetRoleplay}>{chrome('aiRoleplay.startAnother')}</Button>
    <Button type="button" className="min-h-11" onClick={requestEndRoleplay}>{chrome('aiRoleplay.end')}</Button>
  </div> : <form onSubmit={event => { event.preventDefault(); sendRoleplay(); }} className="grid shrink-0 gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:gap-3 sm:p-6">
    <Textarea
      aria-label={chrome('aiRoleplay.replyPlaceholder')}
      className="max-h-32 min-h-16 resize-none bg-background"
      value={rpInput}
      onChange={event => setRpInput(event.target.value)}
      placeholder={chrome('aiRoleplay.replyPlaceholder')}
      disabled={!available || rpBusy}
      onKeyDown={event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
        if (event.shiftKey) return;
        const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
        if (coarse && !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        if (!available || rpBusy || !rpInput.trim()) return;
        sendRoleplay();
      }}
    />
    <p className="text-xs leading-relaxed text-muted-foreground">{chrome('aiRoleplay.noPersistence')}</p>
    <div className="flex flex-wrap items-center justify-end gap-2">
      <Button type="submit" className="min-h-11" disabled={!available || rpBusy || !rpInput.trim()}><Send className="size-4" />{chrome('aiRoleplay.send')}</Button>
    </div>
  </form>;

  return <Dialog open={open} onOpenChange={handleOpenChange}>
    <DialogContent showCloseButton={false} style={viewport} className="!left-0 !top-auto !bottom-[var(--chat-viewport-bottom,0px)] !flex !h-[min(700px,calc(var(--chat-viewport-height,100dvh)*.92))] !max-h-[var(--chat-viewport-height,100dvh)] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !gap-0 !overflow-hidden !p-0 !rounded-b-none !rounded-t-2xl border border-hairline bg-popover pb-[calc(1rem_+_var(--app-safe-bottom))] brick-shadow-lg sm:!left-1/2 sm:!top-1/2 sm:!bottom-auto sm:!h-[min(760px,85dvh)] sm:!max-h-[85dvh] sm:!max-w-[760px] sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-2xl sm:!pb-0">
      <DialogClose asChild><Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 min-h-11 min-w-11" aria-label={t('close')}><X className="size-4" /></Button></DialogClose>
      <div className="min-h-0 shrink overflow-y-auto overscroll-contain">
      <header className="shrink-0 border-b border-hairline bg-muted/30 px-4 py-3 pr-14 sm:px-6 sm:pr-14">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden size-9 shrink-0 items-center justify-center rounded-control border border-primary/20 bg-primary/10 text-primary sm:flex"><Sparkles className="size-4" /></span>
          <div className="min-w-0 flex-1"><DialogTitle className="truncate font-heading text-lg font-bold">{t('title')}</DialogTitle>
            <DialogDescription className="mt-0.5 truncate text-xs">{settings.ai.provider === 'anthropic' ? 'Anthropic' : 'OpenRouter'} · {t(!online ? 'offlineStatus' : !settings.ai.enabled ? 'disabledStatus' : available ? 'keyReady' : 'setupRequired')}</DialogDescription></div>
        </div>
        <div role="tablist" aria-label={chrome('aiRoleplay.modeLabel')} className="mt-2 flex w-fit gap-1 rounded-pill border border-hairline bg-card p-1">
            <Button type="button" role="tab" aria-selected={mode === 'tutor'} variant={mode === 'tutor' ? 'secondary' : 'ghost'} size="sm" className="min-h-9 rounded-pill px-3" onClick={() => switchMode('tutor')}>{chrome('aiRoleplay.modeTutor')}</Button>
            <Button type="button" role="tab" aria-selected={mode === 'roleplay'} variant={mode === 'roleplay' ? 'secondary' : 'ghost'} size="sm" className="min-h-9 rounded-pill px-3" onClick={() => switchMode('roleplay')}>{chrome('aiRoleplay.modeRoleplay')}</Button>
        </div>
      </header>
      {mode === 'tutor' && <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-hairline px-4 py-2 sm:px-5 sm:py-3" role="group" aria-label={t('context')}>
        <span className="mr-1 hidden shrink-0 font-mono text-xs uppercase tracking-wider text-muted-foreground sm:block">{t('context')}</span>
        {hasText && <Button type="button" variant={attachText ? 'secondary' : 'outline'} size="sm" className="min-h-11 max-w-full" aria-pressed={attachText} onClick={() => setAttachText(!attachText)}><BookOpen className="size-4 shrink-0" /><span className="truncate">{t('attachText')}: {currentText.title}</span></Button>}
        <Button type="button" variant={attachWords ? 'secondary' : 'outline'} size="sm" className="min-h-11 shrink-0" aria-pressed={attachWords} onClick={() => setAttachWords(!attachWords)}>{t('attachWords')}</Button>
        <Button type="button" variant={grammar ? 'secondary' : 'outline'} size="sm" className="min-h-11 min-w-11 shrink-0" aria-pressed={grammar} aria-label={t('grammarToggle')} title={t('grammarToggle')} disabled={busy} onClick={() => setGrammar(value => !value)}><CheckCircle2 className="size-4 shrink-0" /><span className="hidden sm:inline">{t('grammarToggle')}</span></Button>
        {turns.length > 0 && <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11 shrink-0 sm:ml-auto" aria-label={t('clear')} title={t('clear')} disabled={busy} onClick={() => { setTurns([]); setError(null); setAnnouncement(''); setFeedbackByTurn({}); }}><Plus className="size-4" /><span className="hidden sm:inline">{t('clear')}</span></Button>}
      </div>}
      </div>
      <div role="status" aria-atomic="true" className="sr-only">{announcement}</div>
      {mode === 'tutor' ? <>
      <div className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6" aria-busy={busy}>
        {!turns.length && <div className="flex min-h-52 flex-col items-center justify-center gap-3 py-5 text-center">
          <span className="flex size-14 items-center justify-center rounded-control border border-hairline bg-muted brick-shadow"><MessageCircle className="size-6 text-primary" /></span>
          <p className="font-heading text-xl font-bold">{t(available ? 'emptyTitle' : 'setupTitle')}</p>
          <p className="max-w-sm text-sm leading-relaxed text-muted-foreground">{t(available ? 'empty' : online ? 'setupBody' : 'offlineOnly')}</p>
          {!available && online && onConfigure && <Button type="button" className="min-h-11 mt-2" onClick={() => { onOpenChange(false); onConfigure(); }}>{t('configure')}</Button>}
          {available && <div className="mt-2 flex flex-wrap justify-center gap-2">{(['askReading', 'askWords'] as const).map(key => <Button key={key} type="button" variant="outline" className="min-h-11" onClick={() => setInput(t(key))}>{t(key)}</Button>)}</div>}
        </div>}
        {turns.map((turn, index) => {
          const feedback = feedbackByTurn[index];
          return <div key={index} className={`min-w-0 rounded-control border border-hairline p-3 text-sm ${turn.role === 'user' ? 'ml-6 bg-muted' : 'mr-6 bg-card'}`}>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{turn.role === 'user' ? t('you') : t('title')}</p>
          <p className="whitespace-pre-wrap break-words">{turn.content}</p>
          {turn.role === 'assistant' && feedback && (feedback.correct
            ? <p role="status" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-emerald-700"><CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />{t('grammarCorrect')}</p>
            : <div className="mt-2 rounded-control border border-hairline bg-muted/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('grammarCorrection')}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">{feedback.corrected}</p>
                {feedback.explanation && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{feedback.explanation}</p>}
                <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11" onClick={() => void navigator.clipboard.writeText(feedback.corrected ?? '').then(() => addToast(t('copyDone'))).catch(() => addToast(t('error'), 'error'))}><Copy className="size-3.5" />{t('copy')}</Button>
              </div>)}
          {turn.role === 'assistant' && <div className="mt-2 flex flex-wrap gap-2 border-t border-hairline pt-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setInput(value => value + turn.content)}>{t('insert')}</Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => void navigator.clipboard.writeText(turn.content).then(() => addToast(t('copyDone'))).catch(() => addToast(t('error'), 'error'))}><Copy className="size-3.5" />{t('copy')}</Button>
          </div>}
        </div>;
        })}
        {busy && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><span className="size-4 animate-spin rounded-full border-2 border-primary border-r-transparent" />{t('thinking')}</p>}
        <div ref={endRef} />
      </div>
      {error && <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-3 text-sm text-destructive"><AlertCircle className="h-4 w-4 shrink-0" /><p className="min-w-0 flex-1">{t(CHAT_ERROR_KEYS[error.code ?? ''] ?? 'error')}</p><Button type="button" variant="outline" className="min-h-11" onClick={retry} disabled={!available || busy}>{t('retry')}</Button></div>}
      {!available && turns.length > 0 && <div role="status" data-slot="chat-unavailable" className="space-y-2 border-t border-hairline bg-muted/30 px-5 py-3"><p className="text-sm text-muted-foreground">{t(online ? (keyStatus?.provider === settings.ai.provider && !keyStatus.stored ? 'keyMissing' : 'setupBody') : 'offlineOnly')}</p>{onConfigure && <Button type="button" variant="outline" className="min-h-11" onClick={() => { onOpenChange(false); onConfigure(); }}>{t('configure')}</Button>}</div>}
      {available && <form onSubmit={event => { event.preventDefault(); void send(input); }} className="grid shrink-0 gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:gap-3 sm:p-6">
        <Textarea aria-label={t('placeholder')} className="max-h-32 min-h-16 resize-none bg-background" value={input} onChange={event => setInput(event.target.value)} placeholder={t('placeholder')} disabled={!available || busy}
          onKeyDown={event => {
            // Enter sends; Shift+Enter (and Ctrl/⌘+Enter) stay explicit.
            // Touch keyboards have no Shift, so there Enter keeps adding a
            // line break and the Send button remains the way to submit.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (event.shiftKey) return;
            const coarse = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
            if (coarse && !(event.metaKey || event.ctrlKey)) return;
            event.preventDefault();
            if (!available || busy || !input.trim()) return;
            void send(input);
          }} />
        <p className="text-xs leading-relaxed text-muted-foreground">{t('privacyShort')}</p>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto hidden max-w-full truncate sm:block font-mono text-[10px] text-muted-foreground">{settings.ai.provider} · {model}</span>
          <Button type="submit" className="min-h-11" disabled={!available || busy || !input.trim()}><Send className="size-4" />{t('send')}</Button>
        </div>
      </form>}
      </> : <>
        <div className="min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 sm:py-4" aria-busy={rpBusy}>
          {roleplayBody}
        </div>
        {roleplayFooter}
      </>}
    </DialogContent>
  </Dialog>;
}

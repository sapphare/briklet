import { cancelRequest, finishRequest } from '../lib/ai/requestLifecycle';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { AlertCircle, BookOpen, Bookmark, CheckCircle2, Copy, MessageCircle, Plus, Send, Sparkles, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { useToast } from '../App';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from './ui/dialog';
import { Button } from './ui/button';
import { Label } from './ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';
import { Input } from './ui/input';
import { chatCompleteStream, AiClientError } from '../lib/ai/aiClient';
import { useAiReadiness } from '../lib/ai/useAiReadiness';
import { clearAiError, reportAiError } from '../lib/ai/readiness';
import type { AiMessage } from '../lib/ai/aiClient';
import { buildChatContext } from '../lib/ai/contextBuilder';
import type { ChatContextText } from '../lib/ai/contextBuilder';
import { requestGrammarReply } from '../lib/ai/grammar';
import type { GrammarFeedback } from '../lib/ai/grammar';
import { getAiKey } from '../lib/ai/secureKey';
import {
  ROLEPLAY_MAX_TURNS,
  ROLEPLAY_SCENARIOS,
  appendRoleplayTurn,
  learnerTurnCount,
  roleplayAtCap,
  setLastLearnerCorrection,
  requestRoleplayTurn,
} from '../lib/ai/roleplay';
import type { ResolvedScenario, RoleplayScenario, RoleplaySession } from '../lib/ai/roleplay';
import {
  cleanExpressionText,
  expressionKey,
  findExpression,
  initialExpression,
  saveExpressionToVocabulary,
} from '../lib/ai/saveExpression';
import { chatText } from '../locales/chat';
import { cn } from '../lib/utils';

const ROLEPLAY_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1'] as const;

// Tutor conversation store (§16): in-memory only (no storage migration,
// resets on reload). One history per scope — general, or reading:<textId>:
// <language> — shared by every dialog instance (shell buttons, reader), so
// closing or switching surfaces never loses or merges conversations.
// Starting over stays explicit via the Clear/New button.
/** Local tutor turn: an AiMessage plus the interrupted flag the Retry path
    needs (AI-03). The flag is stripped before any request is built, so it
    never reaches a provider payload. */
type ChatTurn = AiMessage & { interrupted?: boolean };

const EMPTY_TURNS: ChatTurn[] = [];
// Bumped by every clearAllAiSessions(): mounted dialogs subscribe to it so
// turn-scoped UI residue (sr-only announcement, drafts, errors) resets with
// the stores, and in-flight sends can tell their history went stale.
let sessionClearEpoch = 0;
const sessionTurnsByScope = new Map<string, ChatTurn[]>();
const sessionListeners = new Set<() => void>();
function subscribeChatSessions(listener: () => void) {
  sessionListeners.add(listener);
  return () => { sessionListeners.delete(listener); };
}
function setChatSessionTurns(scope: string, turns: ChatTurn[]) {
  sessionTurnsByScope.set(scope, turns);
  sessionListeners.forEach(listener => listener());
}

// Roleplay session store (§24/L2): same scoping and in-memory lifetime as
// the tutor store, so a session started in a book or in general chat
// survives closing the dialog and temporary navigation away from the
// reader (unmount), but never crosses into another scope. Explicit
// end/discard clears only its own scope entry; reload resets everything.
const roleplaySessionByScope = new Map<string, RoleplaySession>();
const roleplayListeners = new Set<() => void>();
function subscribeRoleplaySessions(listener: () => void) {
  roleplayListeners.add(listener);
  return () => { roleplayListeners.delete(listener); };
}
function setStoredRoleplaySession(scope: string, session: RoleplaySession | null) {
  if (session) roleplaySessionByScope.set(scope, session);
  else roleplaySessionByScope.delete(scope);
  roleplayListeners.forEach(listener => listener());
}

/** Drop every tutor + roleplay session (DATA-02 clear/import): both stores
    empty, then every subscriber is notified from a snapshot with throws
    isolated, so one broken listener can never block the clear or the
    remaining notifications. */
export function clearAllAiSessions(): void {
  sessionClearEpoch += 1;
  sessionTurnsByScope.clear();
  roleplaySessionByScope.clear();
  for (const listener of [...sessionListeners]) {
    try { listener(); } catch { /* a broken listener must not block the rest */ }
  }
  for (const listener of [...roleplayListeners]) {
    try { listener(); } catch { /* a broken listener must not block the rest */ }
  }
}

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

/** Safe assistant-text rendering (§19): paragraphs, simple lists and
    **bold** / *italic* / `code` spans only. No HTML, no links — unmatched
    markers stay literal text, so malformed model output can never inject
    markup or actions. */
function renderAssistantInline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={index}>{part.slice(1, -1)}</em>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={index} className="rounded bg-muted px-1 font-mono text-[0.9em]">{part.slice(1, -1)}</code>;
    return <span key={index}>{part}</span>;
  });
}

function renderAssistantText(text: string): ReactNode {
  const blocks = text.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
  return blocks.map((block, blockIndex) => {
    const lines = block.split('\n').map(line => line.trim()).filter(Boolean);
    if (lines.length > 0 && lines.every(line => /^[-*•]\s+/.test(line))) {
      return <ul key={blockIndex} className="list-disc space-y-1 pl-5">
        {lines.map((line, lineIndex) => <li key={lineIndex}>{renderAssistantInline(line.replace(/^[-*•]\s+/, ''))}</li>)}
      </ul>;
    }
    return <p key={blockIndex} className="whitespace-pre-wrap">
      {lines.map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 ? <br /> : null}{renderAssistantInline(line)}</span>)}
    </p>;
  });
}

export default function BrikkyChatDialog({ open, onOpenChange, currentTextId, readingContext, onConfigure }: { open: boolean; onOpenChange: (open: boolean) => void; currentTextId?: string | null; readingContext?: ChatContextText | null; onConfigure?: () => void }) {
  const { settings, vocabulary, texts, languages, saveWord } = useApp();
  const { addToast } = useToast();
  const { t: chrome } = useTranslation();
  const t = (key: Parameters<typeof chatText>[1]) => chatText(settings.uiLocale, key);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code?: string } | null>(null);
  // Grammar check: session-local, default off. Feedback is display-only and is
  // keyed by the assistant turn it belongs to (never persisted, never applied
  // to vocabulary or SRS).
  const [grammar, setGrammar] = useState(false);
  const [feedbackByTurn, setFeedbackByTurn] = useState<Record<number, GrammarFeedback>>({});
  const [announcement, setAnnouncement] = useState('');
  // Save-expression draft (§18/§24): one explicit editor at a time, keyed by
  // the turn it came from. Opening it saves nothing; only the confirm
  // button writes, locally through saveWord (no network, no XP), so the
  // action also works while offline. The press-time text selection (when
  // the learner selected part of the reply) seeds the expression field.
  const [saveDraft, setSaveDraft] = useState<{ id: string; word: string; translation: string; language: string; sourceText: string; baseWord: string; translationTouched: boolean; carryApproved: boolean } | null>(null);
  const saveSelectionRef = useRef<{ id: string; text: string }>({ id: '', text: '' });
  // Shared AI readiness (§12, bai13-core): advisory canRequest, no network
  // probe on mount. A stored-but-unverified key stays requestable; a
  // reported credential failure flips every surface to the same state.
  const { readiness } = useAiReadiness();
  const [viewport, setViewport] = useState<CSSProperties>({});
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => () => { requestRef.current?.abort(); }, []);
  const [attachText, setAttachText] = useState(false);
  const [attachWords, setAttachWords] = useState(false);
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const endRef = useRef<HTMLDivElement>(null);
  const model = settings.ai.provider === 'anthropic' ? settings.ai.anthropicModel : settings.ai.openRouterModel;
  const available = online && readiness.canRequest;
  const currentText = texts.find(text => text.id === currentTextId);
  const hasText = !!currentText;
  // F10: the text attachment is active only with a current, non-blank
  // reader capture. A book can exist while its capture is missing (the
  // chapter reader has not registered one, or the chapter has no text):
  // the toggle then stays disabled/unpressed and nothing is sent, instead
  // of showing "attached" over an empty request. Losing the capture also
  // releases any earlier opt-in, so reopening with a fresh capture never
  // re-activates attachment without a new press.
  const captureExcerpt = readingContext?.excerpt?.trim() ? readingContext.excerpt : undefined;
  const textAttachAvailable = hasText && !!captureExcerpt;
  const effectiveAttachText = attachText && textAttachAvailable;
  useEffect(() => { if (!textAttachAvailable) setAttachText(false); }, [textAttachAvailable]);

  // Roleplay is an explicit MODE of this dialog. Its session lives in the
  // scoped in-memory store above, separate from the tutor history.
  const homeLanguage = settings.homeLanguage && languages.some(l => l.id === settings.homeLanguage)
    ? settings.homeLanguage
    : languages[0]?.id ?? 'en';
  const scopeKey = currentTextId
    ? `reading:${currentTextId}:${currentText?.language ?? ''}`
    : `general:${homeLanguage}`;
  const turns = useSyncExternalStore(
    subscribeChatSessions,
    () => sessionTurnsByScope.get(scopeKey) ?? EMPTY_TURNS,
  );
  const setTurns = (next: ChatTurn[] | ((prev: ChatTurn[]) => ChatTurn[])) => {
    const prev = sessionTurnsByScope.get(scopeKey) ?? EMPTY_TURNS;
    setChatSessionTurns(scopeKey, typeof next === 'function' ? next(prev) : next);
  };
  // Grammar feedback is keyed by turn position within one conversation;
  // a different scope must never inherit another conversation's marks.
  useEffect(() => { setFeedbackByTurn({}); setSaveDraft(null); }, [scopeKey]);
  const [mode, setMode] = useState<'tutor' | 'roleplay'>('tutor');
  // L2: the session itself lives in the scoped store (above), so closing
  // the dialog or temporarily navigating away (unmount) preserves it for
  // the same scope; only explicit end/discard/start-another clears it.
  // The setter captures this scope, so a late completion writes back to
  // the scope that started it and cannot leak into a later scope.
  const rpSession = useSyncExternalStore(
    subscribeRoleplaySessions,
    () => roleplaySessionByScope.get(scopeKey) ?? null,
  );
  const setRpSession = (next: RoleplaySession | null | ((previous: RoleplaySession | null) => RoleplaySession | null)) => {
    const previous = roleplaySessionByScope.get(scopeKey) ?? null;
    setStoredRoleplaySession(scopeKey, typeof next === 'function' ? next(previous) : next);
  };
  const [rpScenarioId, setRpScenarioId] = useState<string | null>(null);
  const [rpLanguage, setRpLanguage] = useState(homeLanguage);
  const [rpLevel, setRpLevel] = useState('B1');
  const [rpCorrections, setRpCorrections] = useState(false);
  const [rpInput, setRpInput] = useState('');
  const [rpBusy, setRpBusy] = useState(false);
  const [rpError, setRpError] = useState<string | null>(null);
  const [rpConfirm, setRpConfirm] = useState<'end' | 'discard' | null>(null);
  // Transient roleplay prompts/errors belong to one scope only; a scope
  // switch must not inherit them (the stored session itself stays put).
  useEffect(() => { setRpConfirm(null); setRpError(null); }, [scopeKey]);
  const rpRequestRef = useRef<AbortController | null>(null);
  // Unmount (temporary navigation) aborts any in-flight roleplay/tutor
  // request, so a late response can never append after the learner left;
  // committed turns remain in the scoped stores for the return visit.
  useEffect(() => () => { rpRequestRef.current?.abort(); }, []);
  // External clear (backup import / Clear All Data while this dialog is
  // mounted): the scoped stores empty via clearAllAiSessions, but this
  // dialog's announcement/draft/error state is local — reset it all and
  // cancel in-flight requests so nothing from the wiped sessions lingers
  // (the sr-only live region included) or writes back afterwards.
  const clearEpoch = useSyncExternalStore(subscribeChatSessions, () => sessionClearEpoch);
  const prevClearEpochRef = useRef(clearEpoch);
  useEffect(() => {
    if (prevClearEpochRef.current === clearEpoch) return;
    prevClearEpochRef.current = clearEpoch;
    setAnnouncement('');
    setFeedbackByTurn({});
    setSaveDraft(null);
    setError(null);
    setRpError(null);
    setRpConfirm(null);
    cancelRequest(requestRef);
    cancelRequest(rpRequestRef);
    setBusy(false);
    setRpBusy(false);
  }, [clearEpoch]);
  useEffect(() => {
    if (!open) {
      cancelRequest(requestRef);
      cancelRequest(rpRequestRef);
      setBusy(false);
      setRpBusy(false);
    }
  }, [open]);
  // A restored session (after navigation) carries its scenario with it;
  // the local setup selection only applies before a session exists.
  const rpScenario = ROLEPLAY_SCENARIOS.find(scenario => scenario.id === (rpScenarioId ?? rpSession?.scenarioId)) ?? null;

  const resolveScenario = (scenario: RoleplayScenario): ResolvedScenario => ({
    title: chrome(scenario.titleKey),
    situation: chrome(scenario.situationKey),
    aiRole: chrome(scenario.aiRoleKey),
    learnerRole: chrome(scenario.learnerRoleKey),
    objective: chrome(scenario.objectiveKey),
  });
  const rpErrorText = chrome(RP_ERROR_KEYS[rpError ?? ''] ?? 'aiRoleplay.error.generic');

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
    // An external clear (import/reset) while this request is in flight
    // wipes the very history `next` was built from: never write turns back
    // into the cleared scope (the abort alone races the effect above).
    const startClearEpoch = sessionClearEpoch;
    const clearedDuringFlight = () => sessionClearEpoch !== startClearEpoch;
    requestRef.current = controller;
    const next = [...history, { role: 'user' as const, content: prompt.trim() }];
    setTurns(next);
    setInput('');
    setError(null);
    setAnnouncement('');
    setBusy(true);
    // Declared outside the try: the catch below needs the accumulated
    // stream to roll back a whitespace-only turn (whitespace-delta guard).
    let streamed = '';
    try {
      const key = await getAiKey(settings.ai.provider);
      if (controller.signal.aborted || requestRef.current !== controller) return;
      if (clearedDuringFlight()) return;
      // Reading capture only (§8, review F2): the reader supplies the
      // visible passage at open time, and that bounded excerpt is the
      // attachment. With no capture, nothing attaches — the old fallback
      // searched the whole book by question words and sent the opening
      // 700 chars to a learner deep in chapter 8.
      const attachment = effectiveAttachText && readingContext?.excerpt ? readingContext : undefined;
      // Toggle OFF keeps today's request byte-for-byte: the same messages and
      // the same chatComplete options. Toggle ON swaps in one structured call.
      // Both attachment flags are passed explicitly (§5 P0): omitting them
      // silently dropped the reading excerpt and the vocabulary subset even
      // while their toggles showed enabled.
      const messages = buildChatContext({
        // Strip local-only turn flags (interrupted) from the wire payload.
        history: next.map(turn => ({ role: turn.role, content: turn.content })),
        vocabulary: attachWords ? vocabulary : {},
        currentText: attachment,
        attachText: effectiveAttachText,
        attachWords,
        // One filtered subset for request and preview alike (§20, F1).
        vocabularyLanguage: currentText?.language ?? homeLanguage,
      });
      if (grammar) {
        const result = await requestGrammarReply(messages, { settings: settings.ai, apiKey: key, signal: controller.signal });
        if (controller.signal.aborted || clearedDuringFlight()) return;
        clearAiError(settings.ai);
        const assistantTurn = next.length;
        setTurns([...next, { role: 'assistant', content: result.reply }]);
        setAnnouncement(result.reply);
        setFeedbackByTurn(previous => ({ ...previous, [assistantTurn]: result.feedback }));
        return;
      }
      // Streaming tutor replies (§17, bai13-core contract): partial text
      // renders progressively (throttled to ~20 renders/s), Stop keeps the
      // completed portion, and providers without streaming fall back inside
      // chatCompleteStream to one plain request. Grammar mode above stays
      // structured/non-streaming because it needs validated JSON.
      let lastFlush = 0;
      const result = await chatCompleteStream(messages, {
        settings: settings.ai,
        apiKey: key,
        signal: controller.signal,
        onDelta: chunk => {
          streamed += chunk;
          const now = performance.now();
          if (now - lastFlush < 50) return;
          lastFlush = now;
          // Whitespace-only deltas never commit a blank assistant turn:
          // a stream that is nothing but padding must not leave an empty
          // bubble (or block Retry) when it later settles as an error.
          if (streamed.trim() && !controller.signal.aborted && !clearedDuringFlight() && requestRef.current === controller) {
            setTurns([...next, { role: 'assistant', content: streamed }]);
          }
        },
      });
      if (controller.signal.aborted) {
        // Stop (review L1): the last <50ms of streamed text sits in
        // result.text/streamed but was never flushed to turns (onDelta is
        // throttled). Commit that final slice before leaving, unless a
        // newer request has already taken the slot: appending the stale
        // history would overwrite the replacement conversation. A user
        // cancel still shows no error, exactly as before.
        const superseded = requestRef.current !== null && requestRef.current !== controller;
        if (!superseded && !clearedDuringFlight()) {
          const partial = result.text || streamed;
          if (partial.trim()) {
            setTurns([...next, { role: 'assistant', content: partial }]);
            setAnnouncement(partial);
          }
        }
        return;
      }
      if (clearedDuringFlight()) return;
      if (result.interrupted) {
        const partial = result.text || streamed;
        if (partial.trim()) {
          // Tag the dead partial so Retry can replace it (AI-03) instead of
          // leaving it in history ahead of a duplicated user turn.
          setTurns([...next, { role: 'assistant', content: partial, interrupted: true }]);
          setAnnouncement(partial);
        }
        const shownCode = result.errorCode ?? (result.finishReason === 'length' ? 'truncated' : undefined);
        if (shownCode) {
          reportAiError(settings.ai, { code: shownCode });
          setError({ code: shownCode });
        }
        return;
      }
      clearAiError(settings.ai);
      setTurns([...next, { role: 'assistant', content: result.text }]);
      setAnnouncement(result.text);
    } catch (cause) {
      if (!controller.signal.aborted && !clearedDuringFlight()) {
        // Whitespace-only stream that threw (invalid-response / truncated /
        // unavailable): roll turns back to just the user turn so no blank
        // assistant bubble remains and Retry stays usable (`canRetry`).
        if (requestRef.current === controller && !streamed.trim()) setTurns(next);
        reportAiError(settings.ai, cause);
        setError({ code: cause instanceof AiClientError ? cause.code : undefined });
      }
    } finally { if (finishRequest(requestRef, controller)) setBusy(false); }
  };

  const retry = () => {
    if (!error) return;
    const last = turns.at(-1);
    const prev = turns.at(-2);
    // AI-03: an interrupted partial assistant reply sits after the user
    // turn that asked for it. Resend that user turn from the history
    // before it, replacing the partial cleanly (no duplicate user turn,
    // no dead partial kept in history).
    if (last?.role === 'assistant' && last.interrupted && prev?.role === 'user') {
      void send(prev.content, turns.slice(0, -2));
      return;
    }
    if (last?.role === 'user') void send(last.content, turns.slice(0, -1));
  };

  const canRetry = !!error && (
    turns.at(-1)?.role === 'user'
    || (turns.at(-1)?.role === 'assistant' && turns.at(-1)?.interrupted === true && turns.at(-2)?.role === 'user')
  );

  // --- Save expression (§18/§24) -------------------------------------------
  // Explicit only: the button opens this one inline editor prefilled with
  // the tapped reply (or the learner's selection inside it) and, for a
  // duplicate, its stored translation. Nothing is written until confirm,
  // and confirming is a purely local saveWord call — no AI request, works
  // offline, earns no XP, and merges without touching status/SRS/notes.

  // F17: only a selection INSIDE the tapped reply (both anchor and focus
  // contained in that turn, matching its id) may seed its editor.
  // A selection left over in another reply, dragged across replies, or
  // left behind by an abandoned press cannot leak into another turn's draft.
  const captureSaveSelection = (event: React.PointerEvent<HTMLButtonElement>) => {
    const turnElement = event.currentTarget.closest('[data-save-expression-turn]');
    const turnId = turnElement?.getAttribute('data-save-expression-turn') ?? '';
    const selection = window.getSelection();
    const anchor = selection?.anchorNode;
    const focus = selection?.focusNode;
    saveSelectionRef.current =
      turnElement && turnId && anchor && focus && turnElement.contains(anchor) && turnElement.contains(focus)
        ? { id: turnId, text: selection?.toString() ?? '' }
        : { id: '', text: '' };
  };

  const openSaveExpression = (id: string, messageText: string, language: string) => {
    const seeded = saveSelectionRef.current.id === id ? saveSelectionRef.current.text : '';
    const word = initialExpression(messageText, seeded || undefined);
    saveSelectionRef.current = { id: '', text: '' };
    const existing = findExpression(vocabulary, word, language);
    setSaveDraft({
      id,
      word,
      translation: existing?.translation ?? '',
      language,
      sourceText: cleanExpressionText(messageText),
      baseWord: word,
      translationTouched: false,
      carryApproved: false,
    });
  };

  // Retargeting the editor: an UNTOUCHED prefilled translation follows the
  // new target entry (or clears for a new word), so it can never overwrite
  // another entry with the opening entry's translation. A deliberately
  // edited translation stays as typed, but carrying it into a DIFFERENT
  // existing entry needs the explicit approval checkbox (renderSaveEditor);
  // every word or translation edit resets that approval.
  const handleDraftWordChange = (value: string) => {
    setSaveDraft(draft => {
      if (!draft) return draft;
      const target = findExpression(vocabulary, value, draft.language);
      return {
        ...draft,
        word: value,
        translation: draft.translationTouched ? draft.translation : (target?.translation ?? ''),
        carryApproved: false,
      };
    });
  };

  const handleDraftTranslationChange = (value: string) => {
    setSaveDraft(draft => (draft ? { ...draft, translation: value, translationTouched: true, carryApproved: false } : draft));
  };

  const draftCarryNeedsApproval = (draft: NonNullable<typeof saveDraft>): boolean => {
    const cleaned = cleanExpressionText(draft.word);
    if (!cleaned || !draft.translationTouched) return false;
    const target = findExpression(vocabulary, cleaned, draft.language);
    if (!target) return false;
    const isOtherEntry = expressionKey(cleaned, draft.language) !== expressionKey(draft.baseWord, draft.language);
    return isOtherEntry && draft.translation.trim() !== target.translation;
  };

  const confirmSaveExpression = () => {
    if (!saveDraft || !cleanExpressionText(saveDraft.word)) return;
    if (draftCarryNeedsApproval(saveDraft) && !saveDraft.carryApproved) return;
    try {
      saveExpressionToVocabulary({
        vocabulary,
        word: saveDraft.word,
        language: saveDraft.language,
        translation: saveDraft.translation,
        sourceContext: saveDraft.sourceText,
        saveWord,
      });
      setSaveDraft(null);
      addToast(t('expressionSaved'));
    } catch {
      addToast(t('error'), 'error');
    }
  };

  const renderSaveEditor = () => {
    if (!saveDraft) return null;
    const cleanedWord = cleanExpressionText(saveDraft.word);
    const duplicate = cleanedWord ? findExpression(vocabulary, cleanedWord, saveDraft.language) : undefined;
    const carryNeedsApproval = draftCarryNeedsApproval(saveDraft);
    return <form
      onSubmit={event => { event.preventDefault(); confirmSaveExpression(); }}
      className="mt-2 space-y-2 rounded-control border border-hairline bg-muted/40 p-3"
      aria-label={t('saveExpressionTitle')}
    >
      <p className="text-xs font-semibold">{t('saveExpressionTitle')}</p>
      <div className="grid gap-2">
        <div className="grid gap-1">
          <Label htmlFor="save-expression-text" className="text-xs font-medium">{t('expressionLabel')}</Label>
          <Textarea
            id="save-expression-text"
            className="min-h-16 max-h-32 bg-background"
            value={saveDraft.word}
            maxLength={1000}
            onChange={event => handleDraftWordChange(event.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="save-expression-translation" className="text-xs font-medium">{t('expressionTranslationLabel')}</Label>
          <Input
            id="save-expression-translation"
            className="bg-background"
            value={saveDraft.translation}
            maxLength={500}
            onChange={event => handleDraftTranslationChange(event.target.value)}
          />
        </div>
      </div>
      {duplicate && <p role="status" className="text-xs leading-relaxed text-muted-foreground">{t('expressionAlreadySaved')}</p>}
      {carryNeedsApproval && <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-primary"
          checked={saveDraft.carryApproved}
          onChange={event => setSaveDraft(draft => (draft ? { ...draft, carryApproved: event.target.checked } : draft))}
        />
        <span className="min-w-0">{t('expressionCarryApproval')}</span>
      </label>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={() => setSaveDraft(null)}>{chrome('common.cancel')}</Button>
        <Button type="submit" className="min-h-11" disabled={!cleanedWord || !saveDraft.translation.trim() || (carryNeedsApproval && !saveDraft.carryApproved)}><Bookmark className="size-4" />{t('saveExpressionConfirm')}</Button>
      </div>
    </form>;
  };

  // --- Roleplay -------------------------------------------------------------

  const resetRoleplay = () => {
    rpRequestRef.current?.abort();
    rpRequestRef.current = null;
    setSaveDraft(draft => (draft?.id.startsWith('roleplay:') ? null : draft));
    setRpSession(null);
    setRpConfirm(null);
    setRpError(null);
    setRpInput('');
    setRpBusy(false);
  };

  // Closing the dialog preserves both scoped in-memory sessions (tutor
  // turns and any roleplay session), like temporary navigation away from
  // the reader. Only the explicit discard/end confirmations below call
  // resetRoleplay(); in-flight requests are aborted either way, so a late
  // response can never append after the close.
  const closeDialog = () => {
    cancelRequest(requestRef);
    setBusy(false);
    cancelRequest(rpRequestRef);
    setRpBusy(false);
    setRpConfirm(null);
    onOpenChange(false);
  };

  const handleOpenChange = (next: boolean) => {
    if (next) { onOpenChange(true); return; }
    if (mode === 'roleplay' && rpSession && rpSession.turns.length > 0) {
      setRpConfirm('discard');
      return;
    }
    closeDialog();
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
    setSaveDraft(null);
    setMode(nextMode);
  };

  const startRoleplay = () => {
    if (!rpScenarioId) return;
    const session: RoleplaySession = {
      id: (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`),
      scenarioId: rpScenarioId,
      language: rpLanguage,
      level: rpLevel,
      corrections: rpCorrections,
      turns: [],
      startedAt: Date.now(),
    };
    setRpSession(session);
    setSaveDraft(null);
    setRpError(null);
    setRpConfirm(null);
    setRpInput('');
    // §24: the character opens the scene; the learner never has to invent
    // the first line. An opening failure surfaces as the normal roleplay
    // error with its Retry (which resends the opening turn request).
    void performRoleplayTurn(session);
  };

  // F14: an opening request aborted before the character ever replied
  // leaves no committed turns worth preserving. Clearing that zero-turn
  // session (same id only) returns the learner to setup instead of a
  // stranded empty session with no opening and no retry affordance.
  const clearZeroTurnRoleplay = (sessionId: string) => {
    setRpSession(previous => (previous && previous.id === sessionId && previous.turns.length === 0 ? null : previous));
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
      if (controller.signal.aborted) { clearZeroTurnRoleplay(session.id); return; }
      if (rpRequestRef.current !== controller) return;
      if (!key) { setRpError('not-configured'); return; }
      const result = await requestRoleplayTurn(session, scenario, { settings: settings.ai, apiKey: key, signal: controller.signal });
      if (controller.signal.aborted) { clearZeroTurnRoleplay(session.id); return; }
      setRpSession(previous => {
        // Late-response guard: append only to the session that started
        // this request. An explicitly cleared (or replaced) session, and
        // any other scope's session, can never be resurrected or merged.
        if (!previous || previous.id !== session.id) return previous;
        const withCorrection = result.correction ? setLastLearnerCorrection(previous, result.correction) : previous;
        return appendRoleplayTurn(withCorrection, { role: 'character', text: result.reply });
      });
      setAnnouncement(`${scenario.aiRole}: ${result.reply}`);
    } catch (cause) {
      if (controller.signal.aborted) {
        clearZeroTurnRoleplay(session.id);
      } else {
        reportAiError(settings.ai, cause);
        setRpError(cause instanceof AiClientError ? cause.code : 'unknown');
      }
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
        <span aria-live="polite" className="font-mono text-xs text-muted-foreground">{Math.min(learnerTurnCount(rpSession), ROLEPLAY_MAX_TURNS)}/{ROLEPLAY_MAX_TURNS}</span>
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
            <summary className="min-h-11 cursor-pointer py-2 font-medium">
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
      : <div key={index} data-save-expression-turn={`roleplay:${index}`} className="mr-6 rounded-control border border-hairline bg-card p-3 text-sm">
          <p className="mb-1 font-mono text-[11px] text-muted-foreground">{rpScenario.icon} {chrome(rpScenario.titleKey)} · {chrome(rpScenario.aiRoleKey)}</p>
          <p className="whitespace-pre-wrap break-words">{renderCharacterText(turn.text)}</p>
          <div className="mt-2 flex flex-wrap gap-2 border-t border-hairline pt-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11" onPointerDown={captureSaveSelection} onClick={() => openSaveExpression(`roleplay:${index}`, turn.text, rpSession.language)}><Bookmark className="size-3.5" />{t('saveExpression')}</Button>
          </div>
          {saveDraft?.id === `roleplay:${index}` && renderSaveEditor()}
        </div>)}
    {rpSession.turns.length === 0 && !rpBusy && !rpError && <div className="mr-6 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <p className="min-w-0 flex-1">{chrome('aiRoleplay.openingRetry')}</p>
      <Button type="button" variant="outline" className="min-h-11" onClick={retryRoleplay} disabled={!available}>{chrome('aiRoleplay.retry')}</Button>
    </div>}
    {rpBusy && <div role="status" className="mr-6 flex flex-wrap items-center gap-2 rounded-control border border-hairline bg-card p-3 text-sm text-muted-foreground">
      <span className="flex gap-1" aria-hidden="true"><span className="size-1.5 animate-bounce rounded-full bg-current" /><span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:120ms]" /><span className="size-1.5 animate-bounce rounded-full bg-current [animation-delay:240ms]" /></span>
      {chrome('aiRoleplay.replying', { role: chrome(rpScenario.aiRoleKey) })}
      <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => { cancelRequest(rpRequestRef); setRpBusy(false); }}>{chrome('common.cancel')}</Button>
    </div>}
    {rpError && <div role="alert" className="space-y-2 border-t border-destructive/20 pt-2 text-sm text-destructive">
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0" />
        <p className="min-w-0 flex-1">{rpErrorText}</p>
      </div>
      <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={retryRoleplay} disabled={!available || rpBusy}>{chrome('aiRoleplay.retry')}</Button>
    </div>}
    {roleplayAtCap(rpSession) && <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{chrome('aiRoleplay.sessionComplete')}</p>
      {/* §24 completion summary assembled locally from session corrections:
          no extra AI request, nothing saved without the learner asking. */}
      {rpSession.turns.flatMap((turn, turnIndex) => turn.role === 'learner' && turn.correction && !turn.correction.correct && turn.correction.corrected
        ? <p key={turnIndex} className="rounded-control border border-hairline bg-secondary/60 p-2 text-xs">
            <span className="break-words">{turn.text}</span>
            {' → '}
            <span className="break-words font-medium">{turn.correction.corrected}</span>
          </p>
        : [])}
    </div>}
    <div ref={endRef} />
  </div> : null;

  const roleplayFooter = !rpSession ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
    <Button type="button" variant="outline" className="min-h-11" onClick={closeDialog}>{chrome('aiRoleplay.cancel')}</Button>
    <Button type="button" className="min-h-11" onClick={startRoleplay} disabled={!rpScenarioId || !available}><Sparkles className="size-4" />{chrome('aiRoleplay.start')}</Button>
  </div> : rpConfirm ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-hairline bg-muted/20 p-3 pb-[calc(.75rem_+_var(--app-safe-bottom))] sm:p-4 sm:pb-4">
    <div className="mr-auto min-w-0">
      <p className="text-sm font-medium">{chrome(rpConfirm === 'discard' ? 'aiRoleplay.discardTitle' : 'aiRoleplay.endTitle')}</p>
      <p className="text-xs text-muted-foreground">{chrome('aiRoleplay.endBody')}</p>
    </div>
    <Button type="button" variant="outline" className="min-h-11" onClick={() => setRpConfirm(null)}>{chrome('aiRoleplay.keepPractising')}</Button>
    <Button type="button" variant="destructive" className="min-h-11" onClick={() => { if (rpConfirm === 'discard') { resetRoleplay(); closeDialog(); } else resetRoleplay(); }}>{chrome(rpConfirm === 'discard' ? 'aiRoleplay.discard' : 'aiRoleplay.endSession')}</Button>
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
    <DialogContent showCloseButton={false} style={viewport} className="!left-0 !top-auto !bottom-[var(--chat-viewport-bottom,0px)] !flex !h-[min(700px,calc(var(--chat-viewport-height,100dvh)*.92))] !max-h-[var(--chat-viewport-height,100dvh)] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !gap-0 !overflow-hidden !p-0 !rounded-b-none !rounded-t-2xl border border-border bg-popover pb-[calc(1rem_+_var(--app-safe-bottom))] brick-shadow-lg sm:!left-1/2 sm:!top-1/2 sm:!bottom-auto sm:!h-[min(760px,85dvh)] sm:!max-h-[85dvh] sm:!max-w-[760px] sm:!-translate-x-1/2 sm:!-translate-y-1/2 sm:!rounded-2xl sm:!pb-0">
      <DialogClose asChild><Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 min-h-11 min-w-11" aria-label={t('close')}><X className="size-4" /></Button></DialogClose>
      <div className="min-h-0 shrink overflow-y-auto overscroll-contain">
      <header className="shrink-0 border-b border-hairline bg-muted/30 px-4 py-3 pr-14 sm:px-6 sm:pr-14">
        <div className="flex min-w-0 items-center gap-3">
          <span className="hidden size-9 shrink-0 items-center justify-center rounded-control border border-primary/20 bg-primary/10 text-primary sm:flex"><Sparkles className="size-4" /></span>
          <div className="min-w-0 flex-1"><DialogTitle className="truncate font-heading text-lg font-bold">{t('title')}</DialogTitle>
            <DialogDescription className="mt-0.5 truncate text-xs">{settings.ai.provider === 'anthropic' ? 'Anthropic' : 'OpenRouter'} · {t(!online ? 'offlineStatus' : !settings.ai.enabled ? 'disabledStatus' : available ? 'keyReady' : 'setupRequired')}</DialogDescription></div>
        </div>
        <div role="tablist" aria-label={chrome('aiRoleplay.modeLabel')} className="mt-2 flex w-fit gap-1 rounded-pill border border-hairline bg-card p-1">
            <Button type="button" role="tab" aria-selected={mode === 'tutor'} variant={mode === 'tutor' ? 'secondary' : 'ghost'} size="sm" className="min-h-11 rounded-pill px-3" onClick={() => switchMode('tutor')}>{chrome('aiRoleplay.modeTutor')}</Button>
            <Button type="button" role="tab" aria-selected={mode === 'roleplay'} variant={mode === 'roleplay' ? 'secondary' : 'ghost'} size="sm" className="min-h-11 rounded-pill px-3" onClick={() => switchMode('roleplay')}>{chrome('aiRoleplay.modeRoleplay')}</Button>
        </div>
      </header>
      {mode === 'tutor' && <>
      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-hairline px-4 py-2 sm:px-5 sm:py-3" role="group" aria-label={t('context')}>
        <span className="mr-1 hidden shrink-0 font-mono text-xs uppercase tracking-wider text-muted-foreground sm:block">{t('context')}</span>
        {hasText && <Button type="button" variant={effectiveAttachText ? 'secondary' : 'outline'} size="sm" className="min-h-11 max-w-full" aria-pressed={effectiveAttachText} disabled={!textAttachAvailable} onClick={() => setAttachText(!attachText)}><BookOpen className="size-4 shrink-0" /><span className="min-w-0 truncate text-start">{t('attachText')}: <bdi dir="auto">{currentText.title}</bdi></span></Button>}
        <Button type="button" variant={attachWords ? 'secondary' : 'outline'} size="sm" className="min-h-11 shrink-0" aria-pressed={attachWords} onClick={() => setAttachWords(!attachWords)}>{t('attachWords')}</Button>
        <Button type="button" variant={grammar ? 'secondary' : 'outline'} size="sm" className="min-h-11 min-w-11 shrink-0" aria-pressed={grammar} aria-label={t('grammarToggle')} title={t('grammarToggle')} disabled={busy} onClick={() => setGrammar(value => !value)}><CheckCircle2 className="size-4 shrink-0" /><span className="hidden sm:inline">{t('grammarToggle')}</span></Button>
        {turns.length > 0 && <Button type="button" variant="ghost" size="sm" className="min-h-11 min-w-11 shrink-0 sm:ml-auto" aria-label={t('clear')} title={t('clear')} disabled={busy} onClick={() => { setTurns([]); setError(null); setAnnouncement(''); setFeedbackByTurn({}); setSaveDraft(null); }}><Plus className="size-4" /><span className="hidden sm:inline">{t('clear')}</span></Button>}
      </div>
      {/* Attachment transparency (§20): the toggles above must show what the
          next request will actually carry — the captured passage preview
          and the bounded vocabulary count — using existing copy only. */}
      {(effectiveAttachText && captureExcerpt) && <p className="shrink-0 border-b border-hairline bg-muted/20 px-4 py-2 text-xs leading-relaxed text-muted-foreground sm:px-5">
        <span className="font-medium text-foreground"><bdi dir="auto">{readingContext?.title}</bdi>{readingContext?.chapterTitle ? <> · <bdi dir="auto">{readingContext.chapterTitle}</bdi></> : ''}:</span>{' '}
        <span className="line-clamp-2 break-words">{captureExcerpt.slice(0, 160)}</span>
      </p>}
      {attachWords && <p className="shrink-0 border-b border-hairline bg-muted/20 px-4 py-2 text-xs text-muted-foreground sm:px-5">
        {t('attachWords')}: {Math.min(20, Object.values(vocabulary).filter(w => w.language === (currentText?.language ?? homeLanguage)).length)}
      </p>}
      </>}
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
          return <div key={index} data-save-expression-turn={`tutor:${index}`} className={`min-w-0 rounded-control border border-hairline p-3 text-sm ${turn.role === 'user' ? 'ml-6 bg-muted' : 'mr-6 bg-card'}`}>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{turn.role === 'user' ? t('you') : t('title')}</p>
          {turn.role === 'assistant'
            ? <div className="space-y-2 break-words">{renderAssistantText(turn.content)}</div>
            : <p className="whitespace-pre-wrap break-words">{turn.content}</p>}
          {turn.role === 'assistant' && feedback && (feedback.correct
            ? <p role="status" className="mt-2 flex items-center gap-1.5 text-sm font-medium text-[color:var(--status-known-fg)]"><CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />{t('grammarCorrect')}</p>
            : <div className="mt-2 rounded-control border border-hairline bg-muted/40 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{t('grammarCorrection')}</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm">{feedback.corrected}</p>
                {feedback.explanation && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{feedback.explanation}</p>}
                <Button type="button" size="sm" variant="outline" className="mt-2 min-h-11" onClick={() => void navigator.clipboard.writeText(feedback.corrected ?? '').then(() => addToast(t('copyDone'))).catch(() => addToast(t('error'), 'error'))}><Copy className="size-3.5" />{t('copy')}</Button>
              </div>)}
          {turn.role === 'assistant' && <div className="mt-2 flex flex-wrap gap-2 border-t border-hairline pt-2">
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => setInput(value => value + turn.content)}>{t('insert')}</Button>
            <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => void navigator.clipboard.writeText(turn.content).then(() => addToast(t('copyDone'))).catch(() => addToast(t('error'), 'error'))}><Copy className="size-3.5" />{t('copy')}</Button>
            {/* The still-streaming last turn has no final text to save yet;
                saving is local, so offline does not disable it. */}
            {!(busy && index === turns.length - 1) && <Button type="button" size="sm" variant="outline" className="min-h-11" onPointerDown={captureSaveSelection} onClick={() => openSaveExpression(`tutor:${index}`, turn.content, currentText?.language ?? homeLanguage)}><Bookmark className="size-3.5" />{t('saveExpression')}</Button>}
          </div>}
          {turn.role === 'assistant' && saveDraft?.id === `tutor:${index}` && renderSaveEditor()}
        </div>;
        })}
        {busy && <div className="flex flex-wrap items-center gap-2">
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><span className="size-4 animate-spin rounded-full border-2 border-primary border-r-transparent" />{t('thinking')}</p>
          <Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => { cancelRequest(requestRef); setBusy(false); }}>{chrome('common.cancel')}</Button>
        </div>}
        <div ref={endRef} />
      </div>
      {error && <div role="alert" className="shrink-0 space-y-2 px-5 pb-3 text-sm text-destructive">
        <div className="flex items-start gap-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="min-w-0 flex-1">{t(CHAT_ERROR_KEYS[error.code ?? ''] ?? 'error')}</p>
        </div>
        <Button type="button" variant="outline" className="min-h-11 w-full sm:w-auto" onClick={retry} disabled={!available || busy || !canRetry}>{t('retry')}</Button>
      </div>}
      {!available && turns.length > 0 && <div role="status" data-slot="chat-unavailable" className="space-y-2 border-t border-hairline bg-muted/30 px-5 py-3"><p className="text-sm text-muted-foreground">{t(online ? (readiness.code === 'key-missing' ? 'keyMissing' : 'setupBody') : 'offlineOnly')}</p>{onConfigure && <Button type="button" variant="outline" className="min-h-11" onClick={() => { onOpenChange(false); onConfigure(); }}>{t('configure')}</Button>}</div>}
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

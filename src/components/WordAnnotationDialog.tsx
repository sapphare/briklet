import { useState, useEffect, useMemo, useRef } from 'react';
import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from './ui/dialog';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { Label } from './ui/label';
import {
  ExternalLink,
  ChevronDown,
  Check,
  X,
  Circle,
  CircleDot,
  Star,
  CheckCircle2,
  EyeOff,
  Info,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/utils';
import { openExternalUrl } from '../lib/storage';
import { statusDotColors, statusLabelKey } from '../lib/status';
import AnnotationImage from './AnnotationImage';
import ParentWordPicker from './ParentWordPicker';
import { useApp } from '../context/AppContext';
import { translateWord } from '../lib/ai/aiClient';
import { getAiKey } from '../lib/ai/secureKey';
import { useAiReadiness } from '../lib/ai/useAiReadiness';
import { clearAiError, reportAiError } from '../lib/ai/readiness';
import { chatText } from '../locales/chat';
import { resolveTranslationTarget } from '../lib/ai/translation';
import { buildFamilyIndex, findVocabularyMatch, resolveRecognizedWord, wouldCreateParentCycle, type SaveWordAnnotation } from '../lib/vocab';
import { reviewPolicyForLanguage } from '../lib/reviewQueue';
import { foldForLookup } from '../lib/fold';
import { isForbiddenExpression, isValidExpression, normalizeExpressionForSave } from '../lib/readerSelection';
import type { LanguageConfig, LearningStatus, WordAnnotation, TextContent } from '../types';

/** Extract a sentence/snippet around the word from the text content. */
function extractUsageContext(textContent: string, word: string): string {
  // Simple approach: find the word in the text and return surrounding context
  // (up to ~200 chars before and after)
  const lowerText = textContent.toLowerCase();
  const lowerWord = word.toLowerCase();
  const index = lowerText.indexOf(lowerWord);
  if (index === -1) return '';

  const contextRadius = 150;
  const start = Math.max(0, index - contextRadius);
  const end = Math.min(textContent.length, index + word.length + contextRadius);

  let context = textContent.slice(start, end).trim();

  // Try to expand to sentence boundaries
  const beforePeriod = context.lastIndexOf('.');
  const afterPeriod = context.indexOf('.');
  if (beforePeriod > 0 && beforePeriod < context.length / 2) {
    context = context.slice(beforePeriod + 1).trim();
  }
  if (afterPeriod > 0 && afterPeriod > context.length / 2) {
    context = context.slice(0, afterPeriod + 1).trim();
  }

  // Clean up: remove excessive whitespace
  context = context.replace(/\s+/g, ' ');

  return context.length > 300 ? context.slice(0, 300) + '…' : context;
}

interface WordAnnotationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  word: string | null;
  langConfig?: LanguageConfig;
  vocabulary: Record<string, WordAnnotation>;
  language: string;
  onSave: (word: string, annotation: Partial<WordAnnotation>) => void;
  /** Short context label under the language, e.g. "from current text" (readers only). */
  contextLabel?: string;
  /** The text the dialog was opened from — the context label is only shown
      when it is true for the word being edited (no fake source info). */
  sourceTextId?: string;
  /** All texts, used to extract usage context from the source text. */
  texts?: TextContent[];
  /** Exact sentence/snippet around the tapped occurrence, computed by the
      reader opener (bai13-word §10). Wins over first-occurrence extraction
      for both the usage-context field and the autotranslate request, so
      polysemous words translate from the sense actually tapped. */
  occurrenceContext?: string;
  /** Open already translating the word (the 'ai-translate' double-tap action). */
  autoTranslateOnOpen?: boolean;
  /** BRK-01 expression mode (RECONCILED D2): `word` is the initial editable
      expression; saving writes exactly one entry for it and never any
      component words, and no parent vocabulary field is shown. */
  expressionMode?: boolean;
  /** Which field takes initial focus in expression mode. */
  focusField?: 'translation' | 'expression';
  /** Fired after a successful expression-mode save (before close) so the
      host reader can toast saved-vs-updated and clear its selection. */
  onSaved?: (info: { updated: boolean }) => void;
}

interface EditingState {
  translation: string;
  definition: string;
  imageUrl: string;
  tags: string[];
  status: LearningStatus;
  parentWord: string;
  /** Explicit parent entry id; null = explicitly cleared, undefined = legacy/custom text only. */
  parentId: string | null | undefined;
  usageContext: string;
}

const emptyState = (): EditingState => ({
  translation: '',
  definition: '',
  imageUrl: '',
  tags: [],
  status: 'new',
  parentWord: '',
  parentId: undefined,
  usageContext: '',
});

/** Learning status options in display order. 'new' stays the not-yet-seen
    default — it is not offered as a category here. */
const STATUS_OPTIONS: { status: LearningStatus; icon: LucideIcon }[] = [
  { status: 'learning-1', icon: Circle },
  { status: 'learning-2', icon: CircleDot },
  { status: 'learning-3', icon: Star },
  { status: 'known', icon: CheckCircle2 },
  { status: 'ignore', icon: EyeOff },
];

/** Selected-state styling per status — the canonical ladder, identical hue
    assignment to src/lib/status.ts (Familiar orange / Learning yellow / Solid
    lime [greenish yellow] / Known green / Ignore muted). Unselected stays
    uniform. */
const STATUS_SELECTED: Record<LearningStatus, string> = {
  // 'new' is the not-yet-seen default — never selectable here, but the
  // Record type requires the key.
  'new': 'border-transparent bg-muted text-foreground',
  'learning-1': 'border-transparent bg-[#E36F1C] text-[#141412]',
  'learning-2': 'border-transparent bg-yellow-400 text-yellow-950 dark:bg-yellow-500 dark:text-yellow-950',
  'learning-3': 'border-transparent bg-lime-400 text-lime-950 dark:bg-lime-500 dark:text-lime-950',
  'known': 'border-transparent bg-green-500 text-green-950 dark:bg-green-400 dark:text-green-950',
  'ignore': 'border-transparent bg-muted text-muted-foreground',
};

/** §11: error kind -> actionable localized copy (keys in locales chat.*,
    Khoshbin lane). Unknown kinds keep the generic translationFailed text. */
const AI_ERROR_CHAT_KEYS: Record<string, Parameters<typeof chatText>[1]> = {
  'offline': 'aiErrorOffline',
  'unauthorized': 'aiErrorUnauthorized',
  'forbidden': 'aiErrorForbidden',
  'rate-limited': 'aiErrorRateLimited',
  'provider-busy': 'aiErrorRateLimited',
  'credits': 'aiErrorCredits',
  'timeout': 'aiErrorTimeout',
  'model-unavailable': 'aiErrorModel',
  'bad-request': 'aiErrorModel',
  'not-configured': 'aiErrorNotConfigured',
  'unavailable': 'aiErrorUnavailable',
  'invalid-response': 'aiErrorUnavailable',
  'truncated': 'aiErrorUnavailable',
};
const aiErrorChatKey = (kind: string): Parameters<typeof chatText>[1] => AI_ERROR_CHAT_KEYS[kind] ?? 'translationFailed';

export default function WordAnnotationDialog({
  open,
  onOpenChange,
  word,
  langConfig,
  vocabulary,
  language,
  onSave,
  contextLabel,
  sourceTextId,
  texts,
  occurrenceContext,
  autoTranslateOnOpen = false,
  expressionMode = false,
  focusField,
  onSaved,
}: WordAnnotationDialogProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<EditingState>(emptyState);
  const [expressionText, setExpressionText] = useState('');
  const expressionRef = useRef('');
  expressionRef.current = expressionText;
  // Fields the learner typed into since open: duplicate prefill may only
  // follow the target into fields that are still untouched.
  const dirtyRef = useRef({ translation: false, status: false, more: false });
  const prefilledKeyRef = useRef<string | null>(null);
  const initialAttachedParentIdRef = useRef<string | null>(null);
  const [saveMode, setSaveMode] = useState<'attach' | 'separate'>('attach');
  const [moreOpen, setMoreOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');

  const { settings, languages, saveEncounteredForm, detachEncounteredForm } = useApp();

  // Autotranslation: optional AI assist for the translation field. Runs only
  // through the aiClient policy gates; never overwrites a manual edit while it
  // is in flight; cancelled when the dialog closes or a different word opens.
  const [aiTranslating, setAiTranslating] = useState(false);
  // §11: failure KIND (AiClientError code), not just a boolean — the UI can
  // distinguish offline/key/rate-limit/credits/timeout, and cancelled is
  // never recorded here at all.
  const [aiErrorKind, setAiErrorKind] = useState<string | null>(null);
  const translateCancelRef = useRef<AbortController | null>(null);
  // §6: request-sequence ownership. Every start bumps the sequence; only
  // the latest sequence may settle loading or write the field. Cleanup
  // (close/word-switch) bumps it too, so a superseded request's finally
  // can never strand `aiTranslating=true` (the old clear-before-finally
  // bug) or overwrite the new word.
  const translateSeqRef = useRef(0);
  const preTranslateRef = useRef<{ word: string | null; translation: string }>({ word: null, translation: '' });
  // The auto-triggered translation can run before React has re-rendered with
  // the new word's populated state; read the live editing state from a ref so
  // it never compares against the previous word's values.
  const editingRef = useRef(editing);
  editingRef.current = editing;

  // P2-2: shared AI readiness, like every other AI dialog. `readinessRef`
  // keeps the auto-translate-on-open and click paths reading the freshest
  // verdict (a report from Brikky/Settings updates this dialog live, and
  // this dialog's own failures/successes update the shared cache).
  const { readiness } = useAiReadiness();
  const readinessRef = useRef(readiness);
  readinessRef.current = readiness;

  const handleAutotranslate = async () => {
    if (!word) return;
    // P2-2: a hard readiness block (no key, rejected key, AI off/unconfigured)
    // must not fire a network request the shared state already forbids. The
    // 'checking' transient stays requestable, as in every other dialog.
    if (readinessRef.current.code !== 'checking' && !readinessRef.current.canRequest) return;
    // Take over from any in-flight request: abort it and claim a new
    // sequence. The superseded request settles silently (its finally sees
    // a stale sequence and does nothing).
    const mySeq = ++translateSeqRef.current;
    translateCancelRef.current?.abort();
    const controller = new AbortController();
    translateCancelRef.current = controller;
    // Expression mode translates the learner's edited expression text.
    const requestedWord = expressionMode
      ? normalizeExpressionForSave(expressionRef.current) || word
      : word;
    preTranslateRef.current = { word: requestedWord, translation: editingRef.current.translation };
    setAiErrorKind(null);
    setAiTranslating(true);
    try {
      const aiKey = await getAiKey(settings.ai.provider);
      const translation = await translateWord(
        requestedWord,
        language || 'en',
        resolveTranslationTarget(settings.ai.translationTarget, settings.homeLanguage, languages),
        { settings: settings.ai, apiKey: aiKey, signal: controller.signal },
        occurrenceContext?.trim() || editingRef.current.usageContext.trim(),
      );
      if (controller.signal.aborted || translateSeqRef.current !== mySeq) return;
      // P2-2: a real success is evidence the configured path works — clear
      // the shared last error so every surface sees the recovery live.
      clearAiError(settings.ai);
      // Settle into the field only when it is still the same word and the
      // user has not typed a translation meanwhile.
      setEditing(prev => {
        const before = preTranslateRef.current;
        const untouched = before.word === requestedWord && prev.translation.trim() === before.translation.trim();
        return untouched ? { ...prev, translation } : prev;
      });
    } catch (error) {
      // Aborted/superseded requests are NOT failures. Anything else is
      // recorded by kind (§11) for an actionable message.
      if (!controller.signal.aborted && translateSeqRef.current === mySeq) {
        const code = (error as { code?: string } | null)?.code;
        setAiErrorKind(code && code !== 'cancelled' ? code : 'unavailable');
        // P2-2: publish the failure to the shared readiness cache so
        // Brikky/cards/story/cloze (and this dialog on its next render)
        // see the same state immediately.
        reportAiError(settings.ai, error);
      }
    } finally {
      if (translateSeqRef.current === mySeq) {
        if (translateCancelRef.current === controller) translateCancelRef.current = null;
        setAiTranslating(false);
      }
    }
  };

  // Per open/word lifecycle: fresh state, and cancel a superseded request.
  useEffect(() => {
    if (!open) return;
    setAiErrorKind(null);
    return () => {
      // Invalidate + abort + settle loading synchronously, so closing or
      // switching words can never leave a stale spinner/disabled button
      // behind for the next open (regression: clearing the controller ref
      // before the request's finally ran skipped the loading reset).
      translateSeqRef.current += 1;
      translateCancelRef.current?.abort();
      translateCancelRef.current = null;
      setAiTranslating(false);
    };
  }, [open, word]);

  // Populate from the existing annotation whenever a (new) word is opened.
  // Expression mode resolves duplicates by folded match (Turkish/NFC/case).
  useEffect(() => {
    if (!open || !word) return;
    dirtyRef.current = { translation: false, status: false, more: false };
    prefilledKeyRef.current = null;
    if (expressionMode) setExpressionText(word);
    const recognized = !expressionMode
      ? resolveRecognizedWord(vocabulary, word, language)
      : undefined;
    const existing = expressionMode
      ? findVocabularyMatch(vocabulary, word, language)?.entry
      : (vocabulary[`${word.toLowerCase()}_${language}`]
        ?? (recognized && !recognized.viaForm ? recognized.entry : undefined));
    const attachedParent = !expressionMode && !existing && recognized?.viaForm
      ? recognized.entry
      : undefined;
    if (attachedParent) {
      initialAttachedParentIdRef.current = attachedParent.id;
      const foldedWord = foldForLookup(word, language);
      const matchedForm = attachedParent.forms?.find(
        f => f && typeof f.form === 'string' && foldForLookup(f.form, language) === foldedWord,
      );
      setEditing({
        translation: attachedParent.translation || '',
        definition: '',
        imageUrl: '',
        tags: [],
        status: attachedParent.status || 'new',
        parentWord: attachedParent.word,
        parentId: attachedParent.id,
        usageContext: matchedForm?.context || '',
      });
      setSaveMode('attach');
      setMoreOpen(false);
      setTagInput('');
      return;
    }
    initialAttachedParentIdRef.current = null;
    setEditing({
      translation: existing?.translation || '',
      definition: existing?.definition || '',
      imageUrl: existing?.imageUrl || '',
      tags: existing?.tags || [],
      status: existing?.status || 'new',
      parentWord: existing?.parentWord || '',
      parentId: existing?.parentId ?? undefined,
      usageContext: existing?.usageContext || '',
    });
    setSaveMode('attach');
    // Collapsed by default for a new annotation; auto-opened when editing an
    // existing one that already has advanced data (so nothing hides silently).
    setMoreOpen(!!(existing && (
      existing.definition ||
      existing.imageUrl ||
      (existing.tags?.length ?? 0) > 0
    )));
    setTagInput('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, word, language]);

  // 'ai-translate' double-tap: translate as soon as the dialog has populated,
  // but never overwrite an existing translation. Deferred by a tick so the
  // populate effect above has committed the new word's state.
  useEffect(() => {
    if (!open || !word || !autoTranslateOnOpen) return;
    const resolved = !expressionMode
      ? resolveRecognizedWord(vocabulary, word, language)
      : undefined;
    const existing = expressionMode
      ? findVocabularyMatch(vocabulary, word, language)?.entry
      : resolved?.entry;
    if (existing?.translation?.trim()) return;
    const id = window.setTimeout(() => { void handleAutotranslate(); }, 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, word, language, autoTranslateOnOpen]);

  // Auto-fill EMPTY translation/status from the parent item when it changes
  // (child-first: a non-empty own translation is never overwritten).
  useEffect(() => {
    const parent = editing.parentWord.trim();
    if (!parent && !editing.parentId) return;
    const parentEntry = editing.parentId
      ? Object.values(vocabulary).find(v => v?.id === editing.parentId && v.language === language)
      : findVocabularyMatch(vocabulary, parent, language)?.entry;
    if (parentEntry) {
      setEditing(prev => {
        const updates: Partial<EditingState> = {};
        // Only auto-fill translation if the user hasn't entered one yet
        if (!prev.translation.trim() && parentEntry.translation) {
          updates.translation = parentEntry.translation;
        }
        // Only auto-fill status if the user hasn't explicitly chosen one yet (still 'new')
        if (prev.status === 'new' && parentEntry.status !== 'new') {
          updates.status = parentEntry.status;
        }
        // Auto-fill usage context if parent has it and current is empty
        if (!prev.usageContext.trim() && parentEntry.usageContext) {
          updates.usageContext = parentEntry.usageContext;
        }
        return Object.keys(updates).length > 0 ? { ...prev, ...updates } : prev;
      });
    }
  }, [editing.parentWord, editing.parentId, vocabulary, language]);

  // Extract usage context from source text for new annotations.
  useEffect(() => {
    if (!open || !word || !sourceTextId || !texts) return;
    const existing = vocabulary[`${word.toLowerCase()}_${language}`];
    // Only auto-fill from source text for NEW annotations (no existing entry)
    if (existing) return;
    const sourceText = texts.find(t => t.id === sourceTextId);
    if (!sourceText) return;
    // Exact tapped occurrence (§10) wins; first-occurrence extraction is
    // only the fallback when the opener could not supply it.
    const context = occurrenceContext?.trim() || extractUsageContext(sourceText.content, word);
    if (context) {
      setEditing(prev => {
        if (!prev.usageContext.trim()) {
          return { ...prev, usageContext: context };
        }
        return prev;
      });
    }
  }, [open, word, sourceTextId, texts, vocabulary, language]);

  // BRK-01 expression mode: live duplicate detection. When the typed
  // expression folds to an existing entry, untouched fields follow that
  // entry (mirroring the Brikky editor's "untouched follows target" rule);
  // the primary action becomes Update and never creates a second entry.
  const normalizedExpression = expressionMode ? normalizeExpressionForSave(expressionText) : '';
  const expressionValid = expressionMode && isValidExpression(expressionText);
  const duplicateMatch = (expressionMode && expressionValid)
    ? findVocabularyMatch(vocabulary, normalizedExpression, language)
    : undefined;
  const duplicateKey = duplicateMatch?.key ?? null;
  useEffect(() => {
    if (!expressionMode || !duplicateMatch || duplicateKey === prefilledKeyRef.current) return;
    prefilledKeyRef.current = duplicateKey;
    const entry = duplicateMatch.entry;
    setEditing(prev => {
      const updates: Partial<EditingState> = {};
      if (!dirtyRef.current.translation && entry.translation) updates.translation = entry.translation;
      if (!dirtyRef.current.status && entry.status && entry.status !== 'new') updates.status = entry.status;
      if (!dirtyRef.current.more) {
        if (entry.definition) updates.definition = entry.definition;
        if (entry.imageUrl) updates.imageUrl = entry.imageUrl;
        if (entry.tags?.length) updates.tags = entry.tags;
        if (entry.usageContext && !prev.usageContext.trim()) updates.usageContext = entry.usageContext;
      }
      return Object.keys(updates).length > 0 ? { ...prev, ...updates } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressionMode, duplicateKey]);

  // §11: the translation target is visible next to the AI action (the
  // global preference resolved the same way the request resolves it).
  const aiTargetId = resolveTranslationTarget(settings.ai.translationTarget, settings.homeLanguage, languages);
  const aiTargetName = languages.find(l => l.id === aiTargetId)?.name ?? aiTargetId;

  // P2-2: this attempt's own failure kind wins; otherwise surface the shared
  // readiness verdict (missing/rejected key, or the last recorded provider
  // error) so a state learned elsewhere is visible — and truthful — here.
  const effectiveAiError = aiErrorKind ?? (readiness.code === 'key-missing'
    ? 'not-configured'
    : readiness.code === 'invalid-key'
      ? 'unauthorized'
      : readiness.code === 'key-forbidden'
        ? 'forbidden'
        : readiness.errorCode ?? null);

  const recognizedEntry = word && !expressionMode
    ? resolveRecognizedWord(vocabulary, word, language)
    : undefined;
  const existing = word
    ? (vocabulary[`${word.toLowerCase()}_${language}`]
      ?? (recognizedEntry && !recognizedEntry.viaForm ? recognizedEntry.entry : undefined))
    : undefined;

  // Subtitle: language + truthful context. "from current text" is only shown
  // when the word has no source yet (it will be saved to this text) or was
  // actually created from the current text.
  const showContext = !!sourceTextId && (
    !existing || !existing.sourceTextId || existing.sourceTextId === sourceTextId
  );
  const subtitle = [
    langConfig?.name,
    showContext ? contextLabel : null,
  ].filter(Boolean).join(' · ');

  const openDictionary = () => {
    if (langConfig?.dictionaryUrlTemplate && word) {
      const url = langConfig.dictionaryUrlTemplate.replace('{word}', encodeURIComponent(word.toLowerCase()));
      openExternalUrl(url);
    }
  };

  // A typed/picked parent must resolve to a REAL vocabulary entry — never
  // just an unconnected string. Show whether it links to an existing entry
  // or will be auto-created when the annotation is saved.
  const parent = editing.parentWord.trim();
  const parentEntryResolved = editing.parentId
    ? Object.values(vocabulary).find(v => v?.id === editing.parentId && v.language === language)
    : parent
      ? findVocabularyMatch(vocabulary, parent, language)?.entry
      : undefined;
  const parentState: 'linked' | 'new' | null = !parent
    ? null
    : parentEntryResolved
      ? 'linked'
      : 'new';
  const parentIsCycle = !!(word && parentEntryResolved && wouldCreateParentCycle(
    vocabulary,
    `${word.toLowerCase()}_${language}`,
    `${parentEntryResolved.word.toLowerCase()}_${language}`,
  ));
  // New encountered form + a distinct parent: offer attach-vs-separate.
  // Editing an already-saved entry always edits that entry directly.
  const showSaveMode = !!word && !existing && !!parent
    && foldForLookup(parent, language) !== foldForLookup(word, language);
  const selfChildrenCount = useMemo(() => {
    if (!word) return 0;
    return buildFamilyIndex(vocabulary).childrenOf.get(`${word.toLowerCase()}_${language}`)?.length ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vocabulary, word, language]);
  const policyLangName = langConfig?.name ?? languages.find(l => l.id === language)?.name ?? language;
  const policy = reviewPolicyForLanguage(settings, language);
  const policyHint = policy === 'parents-only'
    ? (parent
      ? t('dialogs.policyHintParents', { language: policyLangName, parent })
      : t('dialogs.policyHintParentsStandalone', { language: policyLangName }))
    : policy === 'forms-only'
      ? t('dialogs.policyHintForms', { language: policyLangName })
      : parent
        ? t('dialogs.policyHintBoth', { language: policyLangName })
        : t('dialogs.policyHintBothStandalone', { language: policyLangName });

  // Save validation: a learning status must be chosen (the default 'new' is
  // not a category — it means "not yet seen"), UNLESS attaching to an already
  // existing parent item (whose status/translation are preserved as-is). A
  // translation is mandatory for every status EXCEPT Ignore — ignored words
  // (names, typos, things you'll never learn) need no translation, so they
  // save as-is. A cyclic parent selection blocks the save.
  const attachingToExistingParent = !expressionMode && showSaveMode && saveMode === 'attach' && !!parentEntryResolved;
  const canSave = (
    attachingToExistingParent
    || (editing.status !== 'new' && (editing.translation.trim().length > 0 || editing.status === 'ignore'))
  )
    && !parentIsCycle
    // BRK-01: whitespace/punctuation-only or forbidden-key expressions never save.
    && (!expressionMode || (expressionValid && !isForbiddenExpression(expressionText, language)));

  /** Commit any pending tag input, then save the annotation. Enter in the
      primary fields submits the form; the tags input intercepts Enter to
      create a tag instead (see its onKeyDown). */
  const handleSave = (e?: FormEvent) => {
    e?.preventDefault();
    if (!word || !canSave) return;
    const finalTags = tagInput.trim()
      ? [...editing.tags, ...tagInput.split(',').map(t => t.trim()).filter(Boolean)]
      : editing.tags;
    const annotationPayload: SaveWordAnnotation = {
      translation: editing.translation,
      definition: editing.definition,
      imageUrl: editing.imageUrl,
      tags: finalTags,
      status: editing.status,
      parentWord: editing.parentWord,
      ...(editing.parentId !== undefined ? { parentId: editing.parentId } : {}),
      usageContext: editing.usageContext.slice(0, 300),
    };
    if (expressionMode) {
      // BRK-01: ONE save for the whole expression — never component words,
      // never a parent link (independent expressions have none).
      const normalized = normalizeExpressionForSave(expressionText);
      if (!isValidExpression(normalized) || isForbiddenExpression(normalized, language)) return;
      onSave(normalized, {
        translation: editing.translation,
        definition: editing.definition,
        imageUrl: editing.imageUrl,
        tags: finalTags,
        status: editing.status,
        usageContext: editing.usageContext.slice(0, 300),
      } as unknown as Partial<WordAnnotation>);
      onSaved?.({ updated: !!duplicateMatch });
      onOpenChange(false);
      return;
    }
    if (showSaveMode) {
      // BRK-04 §2.8: the encountered form and the vocabulary item are saved
      // as one choice — attach to the parent entry by default, or explicitly
      // also keep the form as a separate linked card. When attaching to an
      // existing parent, omit untouched/empty parent fields so existing parent
      // metadata is never overwritten.
      const attachPayload: SaveWordAnnotation =
        saveMode === 'attach' && parentEntryResolved
          ? {
              ...(dirtyRef.current.translation ? { translation: editing.translation } : {}),
              ...(dirtyRef.current.status ? { status: editing.status } : {}),
              ...(editing.definition.trim() ? { definition: editing.definition } : {}),
              ...(editing.imageUrl.trim() ? { imageUrl: editing.imageUrl } : {}),
              ...(finalTags.length > 0 ? { tags: finalTags } : {}),
              usageContext: editing.usageContext.slice(0, 300),
              ...(sourceTextId ? { sourceTextId } : {}),
            }
          : {
              ...annotationPayload,
              ...(sourceTextId ? { sourceTextId } : {}),
            };
      saveEncounteredForm(word, parent, language, attachPayload, {
        separateCard: saveMode === 'separate',
        previousParentId: initialAttachedParentIdRef.current ?? undefined,
      });
    } else {
      if (initialAttachedParentIdRef.current) {
        detachEncounteredForm(word, language, initialAttachedParentIdRef.current);
      }
      onSave(word, annotationPayload as unknown as Partial<WordAnnotation>);
    }
    onOpenChange(false);
  };

  /** Add tags from a comma/Enter-separated string; returns whether any were added. */
  const addTagsFromInput = (value: string): boolean => {
    const parts = value.split(',').map(t => t.trim()).filter(Boolean);
    if (parts.length === 0) return false;
    const merged = [...editing.tags];
    for (const p of parts) if (!merged.includes(p)) merged.push(p);
    setEditing(prev => ({ ...prev, tags: merged }));
    return true;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          // Mobile: bottom sheet (rounded top, fills most of the viewport).
          // Desktop (sm+): centered modal, wide enough to never feel cramped.
          "top-auto bottom-0 left-0 right-0 max-w-full max-h-[92dvh] translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl p-0 gap-0 overflow-hidden flex flex-col",
          "sm:top-1/2 sm:left-1/2 sm:bottom-auto sm:translate-x-[-50%] sm:translate-y-[-50%] sm:max-w-[900px] sm:max-h-[85dvh] sm:rounded-2xl",
        )}
      >
        <form
          onSubmit={handleSave}
          onKeyDown={(e) => {
            // Enter = Save in the primary fields. Deterministic handler (not
            // relying on implicit form submission): any text input except the
            // tags field — which owns Enter to create a tag — saves. The
            // textarea keeps Enter as newline; buttons keep their own click.
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement && e.target.id !== 'tags') {
              e.preventDefault();
              handleSave();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {/* Header — word prominent, language secondary. Dictionary sits BELOW
              the metadata, never in the top-right corner: the dialog's absolute
              close × owns that corner, and a flowed button there collided with
              it at tablet/narrow widths (the redesign spec allows the Dictionary
              button below the metadata). Right-aligned on the mobile sheet,
              left-aligned under the word on desktop. */}
          <div className="flex shrink-0 flex-col items-start gap-3 border-b border-hairline px-4 pb-4 pt-4 sm:px-6 sm:pb-5 sm:pt-5">
            <div className="min-w-0 pr-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {expressionMode ? t('dialogs.expressionField') : t('dialogs.encounteredForm')}
              </p>
              <DialogTitle className="break-words font-heading text-2xl font-semibold leading-tight tracking-tight">
                <span className="text-start"><bdi dir="auto">{expressionMode ? (normalizedExpression || word) : word}</bdi></span>
              </DialogTitle>
              <DialogDescription className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                <span
                  className={cn('size-2 shrink-0 rounded-full', statusDotColors[editing.status])}
                  aria-hidden="true"
                />
                {subtitle && <span>{subtitle}</span>}
                {subtitle && <span aria-hidden="true">·</span>}
                <span>{t(`common.status.${statusLabelKey[editing.status]}`)}</span>
              </DialogDescription>
            </div>
            {langConfig?.dictionaryUrlTemplate && (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 gap-1.5 self-end sm:self-start"
                onClick={openDictionary}
              >
                <ExternalLink className="h-3 w-3" />
                {t('common.dictionary')}
              </Button>
            )}
          </div>

          {/* Primary fields — the whole quick-annotation flow. */}
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
            {/* BRK-01 expression field (expression mode only): fully editable,
                direction follows the text itself, capped at 500 chars. */}
            {expressionMode && (
              <div className="grid gap-2">
                <Label htmlFor="expression" className="text-sm font-semibold text-foreground">
                  {t('dialogs.expressionField')}
                </Label>
                <Input
                  id="expression"
                  data-slot="dialogs-expression-input"
                  dir="auto"
                  maxLength={500}
                  value={expressionText}
                  onChange={(e) => setExpressionText(e.target.value)}
                  autoFocus={focusField !== 'translation'}
                  className="h-12 px-3.5 text-base shadow-sm"
                />
                <p className="text-xs text-muted-foreground">{t('dialogs.expressionHelp')}</p>
                {!expressionValid && (
                  <p role="alert" className="text-xs text-primary-text">{t('dialogs.expressionEmpty')}</p>
                )}
                {duplicateMatch && (
                  <p
                    role="status"
                    data-slot="dialogs-expression-duplicate"
                    className="flex items-center gap-1.5 text-[15px] text-muted-foreground"
                  >
                    <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{t('dialogs.expressionAlreadySaved')}</span>
                  </p>
                )}
              </div>
            )}
            {/* Translation — first, strongest input */}
            <div className="grid gap-2">
              <Label htmlFor="translation" className="text-sm font-semibold text-foreground">
                {t('dialogs.translation')}
              </Label>
              <Input
                id="translation"
                placeholder={t('dialogs.translationPlaceholder')}
                value={editing.translation}
                onChange={(e) => { dirtyRef.current.translation = true; setEditing({ ...editing, translation: e.target.value }); }}
                autoFocus={!expressionMode || focusField === 'translation'}
                className="h-12 px-3.5 text-base shadow-sm"
              />
              {settings.ai.enabled && (
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={handleAutotranslate}
                    disabled={aiTranslating || !word || (readiness.code !== 'checking' && !readiness.canRequest)}
                  >
                    {aiTranslating
                      ? chatText(settings.uiLocale, 'translating')
                      : chatText(settings.uiLocale, 'autotranslate')}
                  </Button>
                  <span data-slot="ai-translate-target" className="text-xs text-muted-foreground">
                    {'\u2192'} {aiTargetName}
                  </span>
                  {effectiveAiError && (
                    <span role="status" data-slot="ai-translate-error" data-error-kind={effectiveAiError} className="text-xs text-muted-foreground">
                      {chatText(settings.uiLocale, aiErrorChatKey(effectiveAiError))}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Learning status — single-choice segmented control */}
            <div className="grid gap-2">
              <Label className="text-sm font-semibold text-foreground">{t('dialogs.learningStatus')}</Label>
              <div className="grid grid-cols-6 gap-2 sm:grid-cols-5">
                {STATUS_OPTIONS.map(({ status, icon: Icon }, i) => {
                  const selected = editing.status === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => { dirtyRef.current.status = true; setEditing({ ...editing, status }); }}
                      className={cn(
                        "flex h-11 items-center justify-center gap-1.5 rounded-full border px-2 text-xs font-medium transition-colors",
                        // 3 + 2 balanced rows on mobile; five equal columns on desktop
                        i < 3 ? "col-span-2 sm:col-span-1" : "col-span-3 sm:col-span-1",
                        selected
                          ? STATUS_SELECTED[status]
                          : "border-hairline bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{t(`common.status.${statusLabelKey[status]}`)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Parent vocabulary item — always visible directly under
                Learning status (never hidden in More details), BRK-04.
                Expression mode has no parent field (independent entries). */}
            {!expressionMode && (
            <div className="grid gap-2">
              <Label className="text-sm font-semibold text-foreground">
                {t('dialogs.parentVocabularyItem')}
              </Label>
              <ParentWordPicker
                value={editing.parentWord}
                parentId={editing.parentId ?? undefined}
                onChange={(parentWord) => setEditing(prev => ({ ...prev, parentWord }))}
                onSelectParent={(entry, customWord) => {
                  if (entry) {
                    setEditing(prev => ({ ...prev, parentWord: entry.word, parentId: entry.id }));
                  } else if (customWord !== undefined) {
                    setEditing(prev => ({ ...prev, parentWord: customWord, parentId: undefined }));
                  } else {
                    setEditing(prev => ({ ...prev, parentWord: '', parentId: null }));
                  }
                }}
                vocabulary={vocabulary}
                language={language}
                selfWord={word}
                selfEntryId={existing?.id ?? null}
              />
              {parent ? (
                parentState === 'linked' && parentEntryResolved ? (
                  <p className="text-xs text-muted-foreground">
                    {t('dialogs.parentLinkedTo', { parent: parentEntryResolved.word })}
                  </p>
                ) : (
                  <p className="text-xs text-primary-text">
                    {t('dialogs.parentWillCreate', { parent })}
                  </p>
                )
              ) : (
                <p className="text-xs text-muted-foreground">{t('dialogs.parentNone')}</p>
              )}
              {selfChildrenCount > 0 && (
                <p className="text-xs text-muted-foreground">
                  {t('dialogs.parentOfCount', { count: selfChildrenCount })}
                </p>
              )}
              {!!parentEntryResolved && (
                <p className="text-xs text-muted-foreground">{t('dialogs.parentAutofillHint')}</p>
              )}
              <p className="text-xs text-muted-foreground">{t('dialogs.parentHelp')}</p>
              {parentIsCycle && (
                <p role="alert" className="text-xs text-primary-text">{t('dialogs.parentCycleError')}</p>
              )}
              <p data-slot="dialogs-policy-hint" className="text-xs text-muted-foreground">
                {policyHint}
              </p>
              {showSaveMode && (
                <div className="grid gap-2 rounded-xl border border-hairline bg-muted/20 p-3" data-slot="dialogs-save-mode">
                  <p className="text-sm font-semibold text-foreground">{t('dialogs.saveModeLabel')}</p>
                  <div role="radiogroup" aria-label={t('dialogs.saveModeLabel')} className="grid gap-2">
                    {([
                      { mode: 'attach' as const, labelKey: 'dialogs.saveModeAttach', descKey: 'dialogs.saveModeAttachDesc' },
                      { mode: 'separate' as const, labelKey: 'dialogs.saveModeSeparate', descKey: 'dialogs.saveModeSeparateDesc' },
                    ]).map(option => {
                      const selected = saveMode === option.mode;
                      return (
                        <button
                          key={option.mode}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-save-mode={option.mode}
                          onClick={() => setSaveMode(option.mode)}
                          className={cn(
                            'flex min-h-11 items-start gap-2 rounded-lg border px-3 py-2.5 text-left transition-colors',
                            selected ? 'border-primary bg-primary/5' : 'border-hairline hover:bg-muted/40',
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
                            <span className="block text-sm font-semibold">{t(option.labelKey)}</span>
                            <span className="mt-0.5 block text-xs leading-5 text-muted-foreground">{t(option.descKey)}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            )}

            {/* More details — collapsible; secondary fields never dominate */}
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setMoreOpen(v => !v)}
                aria-expanded={moreOpen}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-control border border-hairline bg-muted/30 px-4 py-2.5 text-left transition-colors hover:bg-muted/50"
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold tracking-tight-apple">
                    {t('dialogs.moreDetails')} <span className="font-normal text-muted-foreground">({t('common.optional').toLowerCase()})</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {t('dialogs.moreDetailsHint')}
                  </span>
                </span>
                <ChevronDown
                  className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", moreOpen && "rotate-180")}
                />
              </button>

              {moreOpen && (
                <div className="space-y-5 pt-1">
                  {/* Definition — multiline, full width */}
                  <div className="grid gap-2">
                    <Label htmlFor="definition" className="text-sm font-semibold text-foreground">
                      {t('dialogs.definition')}
                    </Label>
                    <Textarea
                      id="definition"
                      placeholder={t('dialogs.definitionPlaceholder')}
                      value={editing.definition}
                      onChange={(e) => { dirtyRef.current.more = true; setEditing({ ...editing, definition: e.target.value }); }}
                    />
                  </div>

                  {/* Image URL (the parent field now lives above, under
                      Learning status — it is no longer part of More details). */}
                  <div className="grid gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="imageUrl" className="text-sm font-semibold text-foreground">
                        {t('dialogs.imageUrl')}
                      </Label>
                      <Input
                        id="imageUrl"
                        placeholder="https://..."
                        value={editing.imageUrl}
                        onChange={(e) => { dirtyRef.current.more = true; setEditing({ ...editing, imageUrl: e.target.value }); }}
                      />
                      {/* Live preview: renders while the URL is valid (https/data: image)
                          and hides itself if it fails to load. Editing the field retries. */}
                      <AnnotationImage
                        url={editing.imageUrl}
                        className="mt-1 max-h-40 w-full rounded-lg border border-hairline bg-muted/40 object-contain"
                      />
                    </div>
                  </div>

                  {/* Tags — chips, Enter or comma adds, X removes */}
                  <div className="grid gap-2">
                    <Label htmlFor="tags" className="text-sm font-semibold text-foreground">
                      {t('dialogs.tags')}
                    </Label>
                    {editing.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {editing.tags.map(tag => (
                          <span
                            key={tag}
                            className="inline-flex items-center gap-1 rounded-full border border-hairline bg-muted px-2.5 py-1 text-xs"
                          >
                            {tag}
                            <button
                              type="button"
                              aria-label={t('dialogs.removeTagAria', { tag })}
                              onClick={() => setEditing(prev => ({ ...prev, tags: prev.tags.filter(t => t !== tag) }))}
                              className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted-foreground/15 hover:text-foreground"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <Input
                      id="tags"
                      placeholder={t('dialogs.tagsPlaceholder')}
                      value={tagInput}
                      onChange={(e) => {
                        const v = e.target.value;
                        // A comma commits the pending tags immediately
                        if (v.includes(',')) {
                          addTagsFromInput(v);
                          setTagInput('');
                        } else {
                          setTagInput(v);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault(); // Enter creates a tag here, not Save
                          if (tagInput.trim()) {
                            addTagsFromInput(tagInput);
                            setTagInput('');
                          }
                        } else if (e.key === 'Backspace' && !tagInput && editing.tags.length > 0) {
                          setEditing(prev => ({ ...prev, tags: prev.tags.slice(0, -1) }));
                        }
                      }}
                    />
<p className="text-xs text-muted-foreground">{t('dialogs.tagsHelp')}</p>
                   </div>

                   {/* Usage context — where/how the word was used */}
                   <div className="grid gap-2">
                     <Label htmlFor="usageContext" className="text-sm font-semibold text-foreground">
                       {t('dialogs.usageContext')}
                     </Label>
                     <Textarea
                       id="usageContext"
                       placeholder={t('dialogs.usageContextPlaceholder')}
                       value={editing.usageContext}
                       onChange={(e) => { dirtyRef.current.more = true; setEditing({ ...editing, usageContext: e.target.value }); }}
                       rows={2}
                     />
                     <p className="text-xs text-muted-foreground">
                       {t('dialogs.usageContextHelp')}
                     </p>
                   </div>
                 </div>
               )}
             </div>
          </div>

          {/* Sticky footer — always visible; Save dominant (orange, most width on mobile) */}
          <div className="flex shrink-0 items-center gap-3 border-t border-hairline bg-muted/40 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:justify-end sm:px-6 sm:pb-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="h-11 flex-1 sm:flex-none sm:px-6"
            >
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={!canSave}
              className="h-11 flex-[1.8] gap-2 sm:flex-none sm:px-6"
            >
              <Check className="h-4 w-4" />
              {expressionMode
                ? (duplicateMatch ? t('dialogs.expressionUpdate') : t('dialogs.expressionSave'))
                : t('dialogs.saveAnnotation')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

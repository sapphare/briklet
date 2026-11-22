import { useState, useEffect, useRef } from 'react';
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
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../lib/utils';
import { openExternalUrl } from '../lib/storage';
import { statusLabelKey } from '../lib/status';
import AnnotationImage from './AnnotationImage';
import ParentWordPicker from './ParentWordPicker';
import { useApp } from '../context/AppContext';
import { translateWord } from '../lib/ai/aiClient';
import { getAiKey } from '../lib/ai/secureKey';
import { chatText } from '../locales/chat';
import { resolveTranslationTarget } from '../lib/ai/translation';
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
  /** Open already translating the word (the 'ai-translate' double-tap action). */
  autoTranslateOnOpen?: boolean;
}

interface EditingState {
  translation: string;
  definition: string;
  imageUrl: string;
  tags: string[];
  status: LearningStatus;
  parentWord: string;
  usageContext: string;
}

const emptyState = (): EditingState => ({
  translation: '',
  definition: '',
  imageUrl: '',
  tags: [],
  status: 'new',
  parentWord: '',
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
  'learning-1': 'border-transparent bg-[#E36F1C] text-white',
  'learning-2': 'border-transparent bg-yellow-400 text-yellow-950 dark:bg-yellow-500/40 dark:text-yellow-100',
  'learning-3': 'border-transparent bg-lime-400 text-lime-950 dark:bg-lime-500/40 dark:text-lime-100',
  'known': 'border-transparent bg-green-500 text-white',
  'ignore': 'border-transparent bg-muted text-muted-foreground',
};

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
  autoTranslateOnOpen = false,
}: WordAnnotationDialogProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<EditingState>(emptyState);
  const [moreOpen, setMoreOpen] = useState(false);
  const [tagInput, setTagInput] = useState('');

  const { settings, languages } = useApp();

  // Autotranslation: optional AI assist for the translation field. Runs only
  // through the aiClient policy gates; never overwrites a manual edit while it
  // is in flight; cancelled when the dialog closes or a different word opens.
  const [aiTranslating, setAiTranslating] = useState(false);
  const [aiFailed, setAiFailed] = useState(false);
  const translateCancelRef = useRef<AbortController | null>(null);
  const preTranslateRef = useRef<{ word: string | null; translation: string }>({ word: null, translation: '' });
  // The auto-triggered translation can run before React has re-rendered with
  // the new word's populated state; read the live editing state from a ref so
  // it never compares against the previous word's values.
  const editingRef = useRef(editing);
  editingRef.current = editing;

  const handleAutotranslate = async () => {
    if (!word || aiTranslating) return;
    setAiFailed(false);
    translateCancelRef.current?.abort();
    const controller = new AbortController();
    translateCancelRef.current = controller;
    const requestedWord = word;
    preTranslateRef.current = { word: requestedWord, translation: editingRef.current.translation };
    setAiTranslating(true);
    try {
      const aiKey = await getAiKey(settings.ai.provider);
      const translation = await translateWord(
        requestedWord,
        language || 'en',
        resolveTranslationTarget(settings.ai.translationTarget, settings.homeLanguage, languages),
        { settings: settings.ai, apiKey: aiKey, signal: controller.signal },
        editingRef.current.usageContext.trim(),
      );
      if (controller.signal.aborted) return;
      // Settle into the field only when it is still the same word and the
      // user has not typed a translation meanwhile.
      setEditing(prev => {
        const before = preTranslateRef.current;
        const untouched = before.word === requestedWord && prev.translation.trim() === before.translation.trim();
        return untouched ? { ...prev, translation } : prev;
      });
    } catch (error) {
      if (!controller.signal.aborted) setAiFailed(true);
    } finally {
      if (translateCancelRef.current === controller) {
        translateCancelRef.current = null;
        setAiTranslating(false);
      }
    }
  };

  // Per open/word lifecycle: fresh state, and cancel a superseded request.
  useEffect(() => {
    if (!open) return;
    setAiFailed(false);
    return () => {
      translateCancelRef.current?.abort();
      translateCancelRef.current = null;
    };
  }, [open, word]);

  // Populate from the existing annotation whenever a (new) word is opened.
  useEffect(() => {
    if (!open || !word) return;
    const existing = vocabulary[`${word.toLowerCase()}_${language}`];
    setEditing({
      translation: existing?.translation || '',
      definition: existing?.definition || '',
      imageUrl: existing?.imageUrl || '',
      tags: existing?.tags || [],
      status: existing?.status || 'new',
      parentWord: existing?.parentWord || '',
      usageContext: existing?.usageContext || '',
    });
    // Collapsed by default for a new annotation; auto-opened when editing an
    // existing one that already has advanced data (so nothing hides silently).
    setMoreOpen(!!(existing && (
      existing.definition ||
      existing.imageUrl ||
      (existing.tags?.length ?? 0) > 0 ||
      existing.parentWord
    )));
    setTagInput('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, word, language]);

  // 'ai-translate' double-tap: translate as soon as the dialog has populated,
  // but never overwrite an existing translation. Deferred by a tick so the
  // populate effect above has committed the new word's state.
  useEffect(() => {
    if (!open || !word || !autoTranslateOnOpen) return;
    const existing = vocabulary[`${word.toLowerCase()}_${language}`];
    if (existing?.translation?.trim()) return;
    const id = window.setTimeout(() => { void handleAutotranslate(); }, 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, word, language, autoTranslateOnOpen]);

  // Auto-fill translation and status from parent word when it changes.
  useEffect(() => {
    const parent = editing.parentWord.trim();
    if (!parent) return;
    const parentKey = `${parent.toLowerCase()}_${language}`;
    const parentEntry = vocabulary[parentKey];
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
  }, [editing.parentWord, vocabulary, language]);

  // Extract usage context from source text for new annotations.
  useEffect(() => {
    if (!open || !word || !sourceTextId || !texts) return;
    const existing = vocabulary[`${word.toLowerCase()}_${language}`];
    // Only auto-fill from source text for NEW annotations (no existing entry)
    if (existing) return;
    const sourceText = texts.find(t => t.id === sourceTextId);
    if (!sourceText) return;
    // Extract a sentence or snippet around the word from the text content
    const context = extractUsageContext(sourceText.content, word);
    if (context) {
      setEditing(prev => {
        if (!prev.usageContext.trim()) {
          return { ...prev, usageContext: context };
        }
        return prev;
      });
    }
  }, [open, word, sourceTextId, texts, vocabulary, language]);

  const existing = word ? vocabulary[`${word.toLowerCase()}_${language}`] : undefined;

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

  // A typed parent must resolve to a REAL vocabulary entry — never just an
  // unconnected string. Show whether it links to an existing entry or will be
  // auto-created (inheriting this word's status) when the annotation is saved.
  const parent = editing.parentWord.trim();
  const parentKey = parent ? `${parent.toLowerCase()}_${language}` : null;
  const parentState: 'linked' | 'new' | null = parentKey
    ? (vocabulary[parentKey] ? 'linked' : 'new')
    : null;

  // Save validation: a learning status must be chosen (the default 'new' is
  // not a category — it means "not yet seen"). A translation is mandatory for
  // every status EXCEPT Ignore — ignored words (names, typos, things you'll
  // never learn) need no translation, so they save as-is.
  const canSave = editing.status !== 'new' && (editing.translation.trim().length > 0 || editing.status === 'ignore');

  /** Commit any pending tag input, then save the annotation. Enter in the
      primary fields submits the form; the tags input intercepts Enter to
      create a tag instead (see its onKeyDown). */
  const handleSave = (e?: FormEvent) => {
    e?.preventDefault();
    if (!word || !canSave) return;
    const finalTags = tagInput.trim()
      ? [...editing.tags, ...tagInput.split(',').map(t => t.trim()).filter(Boolean)]
      : editing.tags;
    onSave(word, { ...editing, tags: finalTags });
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
          "sm:top-1/2 sm:left-1/2 sm:translate-x-[-50%] sm:translate-y-[-50%] sm:max-w-[900px] sm:max-h-[85dvh] sm:rounded-xl",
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
              <DialogTitle className="text-2xl font-semibold tracking-tight-apple leading-tight break-words">
                {word}
              </DialogTitle>
              {subtitle && (
                <DialogDescription className="mt-1 text-sm text-muted-foreground">
                  {subtitle}
                </DialogDescription>
              )}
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
            {/* Translation — first, strongest input */}
            <div className="grid gap-2">
              <Label htmlFor="translation" className="text-sm font-semibold text-foreground">
                {t('dialogs.translation')}
              </Label>
              <Input
                id="translation"
                placeholder={t('dialogs.translationPlaceholder')}
                value={editing.translation}
                onChange={(e) => setEditing({ ...editing, translation: e.target.value })}
                autoFocus
                className="h-12 px-3.5 text-base shadow-sm"
              />
              {settings.ai.enabled && (
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={handleAutotranslate}
                    disabled={aiTranslating || !word}
                  >
                    {aiTranslating
                      ? chatText(settings.uiLocale, 'translating')
                      : chatText(settings.uiLocale, 'autotranslate')}
                  </Button>
                  {aiFailed && (
                    <span role="status" className="text-xs text-muted-foreground">
                      {chatText(settings.uiLocale, 'translationFailed')}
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
                      onClick={() => setEditing({ ...editing, status })}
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
                      onChange={(e) => setEditing({ ...editing, definition: e.target.value })}
                    />
                  </div>

                  {/* Parent word + Image URL — 2 columns where space allows.
                      items-start: the two cells have different natural heights
                      (the parent field's helper text); without it, the shorter
                      cell stretches and its rows inflate (12px taller inputs). */}
                  <div className="grid items-start gap-4 sm:grid-cols-2">
                    <div className="grid gap-2">
                      <Label className="text-sm font-semibold text-foreground">
                        {t('dialogs.parentWord')}
                      </Label>
                      <ParentWordPicker
                        value={editing.parentWord}
                        onChange={(parentWord) => setEditing({ ...editing, parentWord })}
                        vocabulary={vocabulary}
                        language={language}
                        selfWord={word}
                      />
                      {parentState && (
                        <p className={cn("text-xs", parentState === 'new' ? "text-primary" : "text-muted-foreground")}>
                          {parentState === 'new'
                            ? t('dialogs.parentNotLinked')
                            : t('dialogs.parentLinked')}
                        </p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {t('dialogs.parentHelp')}
                      </p>
                    </div>

                    <div className="grid gap-2">
                      <Label htmlFor="imageUrl" className="text-sm font-semibold text-foreground">
                        {t('dialogs.imageUrl')}
                      </Label>
                      <Input
                        id="imageUrl"
                        placeholder="https://..."
                        value={editing.imageUrl}
                        onChange={(e) => setEditing({ ...editing, imageUrl: e.target.value })}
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
                       onChange={(e) => setEditing({ ...editing, usageContext: e.target.value })}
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
              {t('dialogs.saveAnnotation')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

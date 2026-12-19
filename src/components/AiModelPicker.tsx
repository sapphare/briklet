import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, RefreshCw } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { useApp } from '../context/AppContext';
import { chatText } from '../locales/chat';
import { cn } from '../lib/utils';
import {
  filterModels,
  loadModelCatalog,
  modelDisplayName,
} from '../lib/ai/modelCatalog';
import type { OpenRouterModel } from '../lib/ai/modelCatalog';

type CatalogStatus = 'idle' | 'loading' | 'ok' | 'error' | 'disabled' | 'offline';

/**
 * OpenRouter model picker. The catalog is public and loaded once per session;
 * manual ids remain available as an explicit fallback for ids the catalog does
 * not list yet (free variants, private gateways).
 */
export default function AiModelPicker({ onManualEntry }: { onManualEntry: () => void }) {
  const { settings, updateSettings } = useApp();
  const t = (key: Parameters<typeof chatText>[1]) => chatText(settings.uiLocale, key);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [status, setStatus] = useState<CatalogStatus>('idle');
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const listRef = useRef<HTMLUListElement>(null);
  const value = settings.ai.openRouterModel;
  const displayName = modelDisplayName(models, value);

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => { window.removeEventListener('online', updateOnline); window.removeEventListener('offline', updateOnline); };
  }, []);

  const load = async () => {
    if (!online) { setStatus('offline'); return; }
    setStatus('loading');
    const result = await loadModelCatalog({ enabled: settings.ai.enabled, provider: settings.ai.provider });
    setModels(result.models);
    setStatus(result.status);
  };

  useEffect(() => {
    if (!open || status !== 'idle') return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, status]);

  const visible = useMemo(() => filterModels(models, query), [models, query]);
  const pinned: OpenRouterModel | null = value && !models.some(model => model.id === value)
    ? { id: value, name: displayName ?? value, pricingFree: false }
    : null;
  const rows = useMemo(() => [
    ...(pinned ? [pinned] : []),
    ...visible,
  ], [pinned, visible]);

  useEffect(() => { setHighlight(0); }, [query, open]);
  useEffect(() => {
    const node = listRef.current?.querySelector<HTMLElement>(`[data-row-index="${highlight}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [highlight, rows.length]);

  const choose = (model: OpenRouterModel) => {
    updateSettings({ ai: { ...settings.ai, openRouterModel: model.id } });
    setOpen(false);
    setQuery('');
  };

  const close = () => { setOpen(false); setQuery(''); };

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight(index => Math.min(index + 1, Math.max(0, rows.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight(index => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const model = rows[highlight];
      if (model) choose(model);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  return <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setQuery(''); }}>
    <PopoverTrigger asChild>
      {/* Same surface as the neighbouring `ui/select` trigger (height, radius,
          border, focus ring, chevron) so both dropdowns in the AI section read
          as one control family. The visible "Model" label is associated through
          `aria-labelledby` (id set on the label in SettingsView); long ids
          truncate on one line and stay available in full via `title`. */}
      <Button
        type="button"
        variant="outline"
        title={value || undefined}
        className="h-12 min-h-11 w-full min-w-0 justify-between gap-2 rounded-control border-input bg-transparent px-3 text-left font-normal focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:h-10 dark:bg-input/30"
        aria-label={t('chooseModel')}
        aria-labelledby="ai-model-label"
      >
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-sm', displayName ? 'font-medium' : 'font-mono text-[13px]')}>
            {displayName ?? (value || t('chooseModel'))}
          </span>
          {displayName && displayName !== value && <span className="block truncate font-mono text-[10px] text-muted-foreground">{value}</span>}
        </span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="start" sideOffset={4} className="w-[min(92vw,26rem)] max-w-[calc(100vw-1rem)] p-2">
      <div className="flex flex-col gap-2">
        <Input
          autoFocus
          role="combobox"
          aria-expanded={open}
          aria-controls="ai-model-list"
          aria-autocomplete="list"
          aria-activedescendant={status === 'ok' && rows[highlight] ? `ai-model-option-${highlight}` : undefined}
          value={query}
          onChange={event => setQuery(event.target.value)}
          onKeyDown={onSearchKeyDown}
          placeholder={t('searchModels')}
          className="min-h-11"
        />
        {status === 'loading' ? <div className="space-y-1.5" aria-hidden="true">
          {Array.from({ length: 4 }).map((_, index) => <div key={index} className="h-10 w-full animate-pulse rounded-control bg-muted" />)}
          <p role="status" className="text-xs text-muted-foreground">{t('loadingModels')}</p>
        </div> : status === 'disabled' ? <p className="rounded-control border border-hairline bg-muted/40 p-3 text-xs text-muted-foreground">{t('modelsDisabled')}</p>
          : status === 'offline' ? <p className="rounded-control border border-hairline bg-muted/40 p-3 text-xs text-muted-foreground">{t('modelsOffline')}</p>
            : status === 'error' ? <div className="space-y-2 rounded-control border border-hairline bg-muted/40 p-3">
                <p role="alert" className="text-xs text-muted-foreground">{t('modelsError')}</p>
                <Button type="button" variant="outline" size="sm" className="min-h-9" onClick={() => void load()}><RefreshCw className="size-3.5" />{t('retry')}</Button>
              </div>
              : <ul id="ai-model-list" role="listbox" ref={listRef} aria-label={t('chooseModel')} className="max-h-[min(60vh,340px)] min-w-0 overflow-y-auto">
                  {rows.map((model, index) => {
                    const selected = model.id === value;
                    const isPinned = pinned?.id === model.id;
                    return <li key={`${isPinned ? 'current-' : ''}${model.id}`} role="option" id={`ai-model-option-${index}`} aria-selected={selected} data-row-index={index} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => choose(model)}
                        onMouseEnter={() => setHighlight(index)}
                        tabIndex={-1}
                        title={model.id}
                        className={`flex min-h-10 w-full min-w-0 items-center gap-2 rounded-control px-2 py-2 text-left ${index === highlight ? 'bg-muted' : ''}`}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{model.name}</span>
                          {model.name !== model.id && <span className="block truncate font-mono text-[10px] text-muted-foreground">{model.id}</span>}
                        </span>
                        {isPinned && <span className="shrink-0 rounded-pill border border-hairline bg-muted px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-muted-foreground">{t('currentModel')}</span>}
                        {model.pricingFree && <span className="shrink-0 rounded-pill border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-primary-text">{t('freeBadge')}</span>}
                        {selected && <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />}
                      </button>
                    </li>;
                  })}
                  {rows.length === 0 && <li className="px-2 py-6 text-center text-xs text-muted-foreground">{t('noModelMatches')}</li>}
                </ul>}
        <button
          type="button"
          onClick={() => { close(); onManualEntry(); }}
          className="self-start text-xs font-semibold text-primary-text underline-offset-2 hover:underline"
        >
          {t('manualEntry')}
        </button>
      </div>
    </PopoverContent>
  </Popover>;
}

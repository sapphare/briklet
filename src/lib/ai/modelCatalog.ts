/** OpenRouter's public model catalog: no key is sent, 10 s abort like
 *  checkOpenRouterModel, and the result is cached for the whole session. */

export interface OpenRouterModel {
  id: string;
  name: string;
  contextLength?: number;
  /** OpenRouter marks free variants with a `:free` id suffix. */
  pricingFree: boolean;
}

export type ModelCatalogStatus = 'disabled' | 'ok' | 'error';

export interface ModelCatalogResult {
  status: ModelCatalogStatus;
  models: OpenRouterModel[];
}

const MODELS_URL = 'https://openrouter.ai/api/v1/models';
const TIMEOUT_MS = 10_000;

let catalogCache: OpenRouterModel[] | null = null;

/** Tests share the module-level cache deliberately; reset between cases. */
export function resetModelCatalogCacheForTests(): void {
  catalogCache = null;
}

/** Maps the provider payload to the picker rows. Entries without a usable id
 *  are dropped; a missing name falls back to the id rather than an empty row. */
export function mapOpenRouterModels(payload: unknown): OpenRouterModel[] {
  const data = (payload as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data)) return [];
  const models: OpenRouterModel[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== 'object') continue;
    const id = (entry as { id?: unknown }).id;
    if (typeof id !== 'string' || !id.trim()) continue;
    const rawName = (entry as { name?: unknown }).name;
    const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : id.trim();
    const rawContext = (entry as { context_length?: unknown }).context_length;
    const contextLength = typeof rawContext === 'number' && Number.isFinite(rawContext) && rawContext > 0
      ? rawContext
      : undefined;
    models.push({
      id: id.trim(),
      name,
      contextLength,
      pricingFree: id.trim().toLowerCase().endsWith(':free'),
    });
  }
  return models;
}

/** Case-insensitive search over both the id and the display name. */
export function filterModels(models: OpenRouterModel[], query: string, freeOnly = false): OpenRouterModel[] {
  const needle = query.trim().toLowerCase();
  return models.filter(model => {
    if (freeOnly && !model.pricingFree) return false;
    if (!needle) return true;
    return model.id.toLowerCase().includes(needle) || model.name.toLowerCase().includes(needle);
  });
}

/** One catalog request with the same timeout/abort contract as the model check. */
export async function fetchOpenRouterModels(fetchImpl?: typeof fetch): Promise<OpenRouterModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await (fetchImpl ?? fetch)(MODELS_URL, { signal: controller.signal });
    if (!response.ok) throw new Error(`catalog ${response.status}`);
    return mapOpenRouterModels(await response.json());
  } finally {
    clearTimeout(timer);
  }
}

/** Session-cached load used by the picker. Never touches the network when AI is
 *  off or the provider is Anthropic; failures degrade to an error state, not a
 *  thrown exception. */
export async function loadModelCatalog(
  settings: { enabled: boolean; provider: 'openrouter' | 'anthropic' },
  fetchImpl?: typeof fetch,
): Promise<ModelCatalogResult> {
  if (!settings.enabled || settings.provider !== 'openrouter') return { status: 'disabled', models: [] };
  if (catalogCache) return { status: 'ok', models: catalogCache };
  try {
    const models = await fetchOpenRouterModels(fetchImpl);
    catalogCache = models;
    return { status: 'ok', models };
  } catch {
    return { status: 'error', models: [] };
  }
}

/** Display name for an id (or null when the catalog does not know it). */
export function modelDisplayName(models: OpenRouterModel[], id: string): string | null {
  return models.find(model => model.id === id)?.name ?? null;
}

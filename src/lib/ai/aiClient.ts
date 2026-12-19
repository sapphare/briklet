import type { AiSettings } from '../../types.ts';
import { redactSecrets } from './privacy.ts';

export type AiRole = 'system' | 'user' | 'assistant';
export interface AiMessage { role: AiRole; content: string }
/** Public error codes. Existing codes keep their meaning exactly; the new ones
    (`forbidden`, `provider-busy`, `model-unavailable`, `truncated`) are
    additive, so a consumer that switches on a subset keeps compiling and falls
    back to its own generic message. */
export type AiErrorCode =
  | 'disabled'
  | 'not-configured'
  | 'cancelled'
  /** 401 — the credential itself is rejected. */
  | 'unauthorized'
  /** 403 — the credential was accepted, the account/region/policy is not:
      provider policy, moderation, region block, or no access to the model. */
  | 'forbidden'
  /** Local throttle, or an account-level 429 (quota, free-model daily cap). */
  | 'rate-limited'
  /** 429 raised upstream of OpenRouter (provider overloaded/capacity). */
  | 'provider-busy'
  /** 400/422 — malformed request or an unknown/unsupported model id. */
  | 'bad-request'
  /** 404 — the model id has no endpoints ("no endpoints found"). */
  | 'model-unavailable'
  /** 402 — insufficient credits. */
  | 'credits'
  | 'offline'
  | 'timeout'
  /** The reply hit the output cap (finish_reason "length"), after one retry at
      a higher budget. Distinct from `invalid-response`, which means the model
      answered but the shape could not be parsed/validated. */
  | 'truncated'
  | 'unavailable'
  | 'invalid-response';

export class AiClientError extends Error {
  readonly code: AiErrorCode;
  /** Provider-supplied explanation, when it sent one (safe: no key material). */
  readonly detail?: string;
  constructor(code: AiErrorCode, detail?: string) { super(code); this.code = code; this.detail = detail ? redactSecrets(detail) : detail; this.name = 'AiClientError'; }
}

/** Shape of an error body from OpenRouter or Anthropic. Both nest the useful
    fields under `error`; OpenRouter adds `metadata.provider_name`/`raw` when the
    failure happened upstream of it rather than in the account. */
interface ProviderErrorInfo {
  message?: string;
  status?: number;
  code?: number | string;
  providerName?: string;
  raw?: string;
}

/** Best-effort provider error text. Never includes the request or the key. */
async function providerErrorInfo(response: Response, signal?: AbortSignal): Promise<ProviderErrorInfo> {
  try {
    const body = await response.json() as {
      error?: { message?: string; status?: number; code?: number | string; metadata?: { provider_name?: string; raw?: string } } | string;
      message?: string;
    };
    const nested = typeof body?.error === 'object' && body.error !== null ? body.error : undefined;
    const message = typeof body?.error === 'string' ? body.error : nested?.message ?? body?.message;
    return {
      message: typeof message === 'string' && message.trim() ? redactSecrets(message.trim()).slice(0, 200) : undefined,
      status: typeof nested?.status === 'number' ? nested.status : undefined,
      code: typeof nested?.code === 'number' || typeof nested?.code === 'string' ? nested.code : undefined,
      providerName: typeof nested?.metadata?.provider_name === 'string' ? nested.metadata.provider_name : undefined,
      raw: typeof nested?.metadata?.raw === 'string' ? redactSecrets(nested.metadata.raw).slice(0, 400) : undefined,
    };
  } catch (error) {
    if (signal?.aborted) throw error;
    return {};
  }
}

/** Extract a ProviderErrorInfo from one already-parsed error envelope value
    (HTTP-200 `{error}` bodies and mid-stream error events share this shape).
    Message/raw are secret-scrubbed here, before any classifier or detail
    can carry credential-shaped text out of the module (PRIV-01). */
function envelopeInfo(envelope: unknown): ProviderErrorInfo {
  if (typeof envelope === 'string') {
    return { message: redactSecrets(envelope).slice(0, 200) };
  }
  const nested = (envelope ?? {}) as {
    message?: unknown;
    status?: unknown;
    code?: unknown;
    metadata?: { provider_name?: unknown; raw?: unknown };
  };
  return {
    message: typeof nested.message === 'string' ? redactSecrets(nested.message).slice(0, 200) : undefined,
    status: typeof nested.status === 'number' ? nested.status : undefined,
    code: typeof nested.code === 'number' || typeof nested.code === 'string' ? nested.code : undefined,
    providerName: typeof nested.metadata?.provider_name === 'string' ? nested.metadata.provider_name : undefined,
    raw: typeof nested.metadata?.raw === 'string' ? redactSecrets(nested.metadata.raw).slice(0, 400) : undefined,
  };
}

/** True when a 429 body blames the upstream provider instead of this account. */
function isUpstreamLimit(info: ProviderErrorInfo): boolean {
  const text = [info.message, info.providerName, info.raw].filter(Boolean).join(' ');
  return Boolean(info.providerName) || /upstream|provider returned|overloaded|capacity|temporarily unavailable/i.test(text);
}

/** True when a 429 is a daily/credit quota. Such a cap does not clear within
    the retry window, so retrying only delays the honest error. */
function isQuotaLimit(info: ProviderErrorInfo): boolean {
  const text = [info.message, info.raw].filter(Boolean).join(' ');
  return /daily|per[- ]?day|quota|free[- ]models|credit/i.test(text);
}

function isRateLimitEnvelope(info: ProviderErrorInfo): boolean {
  return (info.status ?? (typeof info.code === 'number' ? info.code : undefined)) === 429
    || (typeof info.code === 'string' && /rate.?limit|too.?many.?requests/i.test(info.code));
}

/** HTTP status → public code. 401 and 403 must never collapse: OpenRouter uses
    403 for policy/region/moderation/model access while the key is valid. */
function codeForStatus(status: number): AiErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 402) return 'credits';
  if (status === 403) return 'forbidden';
  if (status === 429) return 'rate-limited';
  if (status === 404) return 'model-unavailable';
  if (status === 400 || status === 422) return 'bad-request';
  return 'unavailable';
}

/** A 200 body that still carries `{error:{…}}` (OpenRouter does this for some
    upstream failures). Classify by the embedded status, then by wording. */
function codeForEnvelope(info: ProviderErrorInfo): AiErrorCode {
  const embeddedStatus = info.status ?? (typeof info.code === 'number' ? info.code : undefined);
  if (embeddedStatus === 429) return isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited';
  if (embeddedStatus && embeddedStatus !== 200) {
    const mapped = codeForStatus(embeddedStatus);
    if (mapped !== 'unavailable') return mapped;
  }
  if (typeof info.code === 'string') {
    if (/unauthori[sz]ed|invalid.?api.?key/i.test(info.code)) return 'unauthorized';
    if (/forbidden|access.?denied/i.test(info.code)) return 'forbidden';
    if (/rate.?limit|too.?many.?requests/i.test(info.code)) return 'rate-limited';
    if (/no.?endpoints|model.?not.?found/i.test(info.code)) return 'model-unavailable';
  }
  const text = [info.message, info.raw].filter(Boolean).join(' ');
  if (/no endpoints|not a valid model|model[^.]{0,40}not found|unknown model/i.test(text)) return 'model-unavailable';
  if (/rate limit|too many requests/i.test(text)) return isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited';
  if (/insufficient|credit/i.test(text)) return 'credits';
  if (/unauthori|invalid[^.]{0,20}key|api key/i.test(text)) return 'unauthorized';
  return 'unavailable';
}

export interface AiOptions {
  settings: AiSettings;
  apiKey?: string | null;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  maxTokens?: number;
  /** Ask OpenRouter for a JSON object response. Set only by
      requestStructuredAi; Anthropic stays instruction-based. */
  jsonMode?: boolean;
  /** Internal: skip the local token bucket because the same user action
      already paid one token. Set only by chatCompleteStream's fallback, so a
      stream-rejected request costs one local allowance, not two (§F8). */
  skipThrottle?: boolean;
}

/** Default output budget when a caller does not pass one. */
export const DEFAULT_MAX_TOKENS = 512;
const TIMEOUT_BASE_MS = 20_000;
/** Generation time grows with the output budget: 512 tokens no longer abort a
    reasoning model that is still producing a valid answer. */
const TIMEOUT_MS_PER_TOKEN = 40;
const TIMEOUT_MAX_MS = 120_000;
const RATE_LIMIT_WAIT_DEFAULT_MS = 1_000;
const RATE_LIMIT_WAIT_MAX_MS = 5_000;
const RETRY_ESCALATION_CAP = 8_192;
/** Optional extra room for models that bill reasoning tokens to max_tokens. */
const REASONING_HEADROOM_MIN = 256;

/** Wall-clock budget for one provider request, derived from its token budget. */
export function requestTimeoutMs(maxTokens: number = DEFAULT_MAX_TOKENS): number {
  const tokens = Number.isFinite(maxTokens) && maxTokens > 0 ? maxTokens : DEFAULT_MAX_TOKENS;
  return Math.min(TIMEOUT_MAX_MS, TIMEOUT_BASE_MS + Math.round(tokens) * TIMEOUT_MS_PER_TOKEN);
}

/** OpenRouter reasoning-capable model ids (family names, not a model list). */
const REASONING_MODEL_RE = /(?:^|[/:_-])(reasoning|thinking|think|r1|o1|o3|o4|qwq)(?:$|[/:_-])/i;

export function isReasoningModel(modelId: string): boolean {
  return REASONING_MODEL_RE.test(modelId.trim()) || /^nvidia\/nemotron-3-ultra-550b-a55b(?::free)?$/i.test(modelId.trim());
}

/** OpenRouter counts reasoning tokens inside max_tokens, so a 512-token grammar
    or roleplay call on a reasoning model can return empty content. Add headroom
    for those models only; the model itself is never swapped. */
export function requestTokenBudget(requested: number, modelId: string): number {
  const budget = Number.isFinite(requested) && requested > 0 ? Math.round(requested) : DEFAULT_MAX_TOKENS;
  if (!isReasoningModel(modelId)) return budget;
  return budget + Math.max(REASONING_HEADROOM_MIN, Math.round(budget / 2));
}

/** Retry-After in milliseconds (seconds or HTTP date), when the provider sent
    one. Capped by the caller, so a hostile header cannot stall the UI. */
function retryAfterMs(response: Response): number | undefined {
  const headers = (response as { headers?: { get?: (name: string) => string | null } }).headers;
  const raw = headers?.get?.('retry-after');
  if (!raw) return undefined;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(raw);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

/** Add bounded positive jitter after Retry-After (or the default delay), so
    clients do not retry in lockstep and never retry earlier than requested. */
function retryWaitMs(response: Response): number {
  const base = Math.min(retryAfterMs(response) ?? RATE_LIMIT_WAIT_DEFAULT_MS, RATE_LIMIT_WAIT_MAX_MS);
  const jitterWindow = Math.min(Math.ceil(Math.max(base, 250) * 0.25), RATE_LIMIT_WAIT_MAX_MS - base);
  return base + Math.floor(Math.random() * (jitterWindow + 1));
}

/** Abortable wait between the single permitted retry. */
function waitForRetry(ms: number, controller: AbortController): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(new Error('aborted')); };
    const timer = setTimeout(() => { controller.signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    controller.signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Shared token-bucket throttle: ~20 provider requests/minute. */
const TOKEN_BUCKET_CAPACITY = 20;
const TOKEN_BUCKET_REFILL_RATE = 20 / 60; // tokens per second
const tokenBucket = {
  tokens: TOKEN_BUCKET_CAPACITY,
  lastRefill: Date.now(),
};

function refillTokenBucket() {
  const now = Date.now();
  // Clock rollback (user adjusting the OS clock, or a test mock restoring the
  // real clock after advancing) must clamp the refill anchor, or the bucket
  // refills nothing ever again.
  if (now < tokenBucket.lastRefill) {
    tokenBucket.lastRefill = now;
    return;
  }
  const elapsed = (now - tokenBucket.lastRefill) / 1000;
  tokenBucket.tokens = Math.min(TOKEN_BUCKET_CAPACITY, tokenBucket.tokens + elapsed * TOKEN_BUCKET_REFILL_RATE);
  tokenBucket.lastRefill = now;
}

function consumeToken(): boolean {
  refillTokenBucket();
  if (tokenBucket.tokens >= 1) {
    tokenBucket.tokens -= 1;
    return true;
  }
  return false;
}

/** Translate cache keyed by every input that changes the prompt — including
    provider and active model, so a result never leaks across a provider or
    model switch. */
const translateCache = new Map<string, { result: string; timestamp: number }>();
const TRANSLATE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
/** Hard cap so a long session cannot grow the map without bound: expired
    entries are only dropped when the same key is requested again. */
const TRANSLATE_CACHE_MAX_ENTRIES = 200;
/** Bumped whenever the translation prompt changes, so a shipped prompt edit
    invalidates answers produced by the previous wording instead of serving
    them for up to five minutes (or across an app update). */
const TRANSLATION_PROMPT_VERSION = 2;

function activeModel(settings: AiSettings): string {
  return settings.provider === 'anthropic' ? settings.anthropicModel : settings.openRouterModel;
}

/** Everything that can change the returned translation is part of the key.
    The word keeps its exact spelling: "Polish" (the language) and "polish"
    (to polish) are different questions and must not share a result. */
function cacheKey(word: string, sourceLang: string, targetLang: string, opts: AiOptions, context: string): string {
  return JSON.stringify([
    TRANSLATION_PROMPT_VERSION,
    word,
    sourceLang,
    targetLang,
    opts.settings.provider,
    activeModel(opts.settings),
    context.slice(0, 300),
  ]);
}

/** Drops every cached translation. Called when the credential changes (a
    different account/model access can answer differently) and available to
    tests; keyed invalidation is impossible once the key is thrown away. */
export function invalidateTranslationCache(): void {
  translateCache.clear();
}

function evictOldestTranslation(): void {
  if (translateCache.size < TRANSLATE_CACHE_MAX_ENTRIES) return;
  const oldest = translateCache.keys().next();
  if (!oldest.done) translateCache.delete(oldest.value);
}

/** Debounce + abort in-flight requests for translateWord. */
const inFlightTranslates = new Map<string, AbortController>();
const DEBOUNCE_MS = 300;

function cancelInFlight(key: string) {
  const controller = inFlightTranslates.get(key);
  if (controller) {
    controller.abort();
    inFlightTranslates.delete(key);
  }
}

/** Test hook: the throttle bucket, translate cache and in-flight map are
    module-global by design (shared policy across the app), so suites reset
    them between sections instead of depending on call ordering or leaked
    fake-clock state. */
export function resetAiStateForTests(): void {
  tokenBucket.tokens = TOKEN_BUCKET_CAPACITY;
  tokenBucket.lastRefill = Date.now();
  translateCache.clear();
  inFlightTranslates.clear();
}

/** Response extraction must never reach the network-error mapping: a successful
    HTTP response whose body does not contain usable text is an
    `invalid-response`, not an offline device. */
function readChatResultSafely(data: unknown, anthropic: boolean): ChatResult {
  try {
    return readChatResult(data, anthropic);
  } catch {
    throw new AiClientError('invalid-response');
  }
}

/** One logical provider request: retries a 429 once (honouring Retry-After),
    and returns the raw answer plus the metadata the structured path needs.
    `retry.used` is shared by every attempt of one user action, so a JSON-mode
    fallback, a 429 backoff and a truncation escalation cannot stack: a request
    is retried at most once, whatever the reason. */
interface ChatResult { text: string; finishReason?: string; reasoning?: string }
interface RetryBudget { used: boolean }

/** One step up in output budget for a retry, capped so escalation cannot run away. */
function normalizedOutputBudget(requested: number): number {
  const valid = Number.isFinite(requested) && requested > 0
    ? Math.max(1, Math.round(requested))
    : DEFAULT_MAX_TOKENS;
  return Math.min(valid, RETRY_ESCALATION_CAP);
}

function escalatedBudget(requested: number): number {
  const base = normalizedOutputBudget(requested);
  return Math.min(base + Math.max(DEFAULT_MAX_TOKENS, base), RETRY_ESCALATION_CAP);
}

function readChatResult(data: unknown, anthropic: boolean): ChatResult {
  if (anthropic) {
    const payload = data as { content?: { type?: string; text?: string }[]; stop_reason?: string };
    const text = Array.isArray(payload?.content)
      ? payload.content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text as string).join('\n')
      : '';
    return { text, finishReason: payload?.stop_reason === 'max_tokens' ? 'length' : payload?.stop_reason };
  }
  const choice = (data as {
    choices?: { message?: { content?: unknown; reasoning?: unknown; reasoning_content?: unknown }; finish_reason?: string }[];
  })?.choices?.[0];
  const message = choice?.message;
  let text = '';
  if (typeof message?.content === 'string') text = message.content;
  else if (Array.isArray(message?.content)) {
    // Some OpenRouter providers return content parts instead of a string.
    text = message.content
      .map(part => typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : '')
      .filter(Boolean)
      .join('');
  }
  const reasoning = typeof message?.reasoning === 'string'
    ? message.reasoning
    : typeof message?.reasoning_content === 'string' ? message.reasoning_content : undefined;
  return { text, finishReason: choice?.finish_reason, reasoning };
}

async function completeChat(messages: AiMessage[], opts: AiOptions, retry: RetryBudget = { used: false }): Promise<ChatResult> {
  const { settings, apiKey } = opts;
  if (!settings.enabled) throw new AiClientError('disabled');
  if (settings.mode !== 'own-key' || !apiKey) throw new AiClientError('not-configured');
  // A caller cancellation (user cancel / superseded request) is not a timeout
  // and never reaches the network.
  if (opts.signal?.aborted) throw new AiClientError('cancelled');
  // skipThrottle is only set by the streaming fallback, which already paid for
  // this user action before the provider rejected the stream request.
  if (!opts.skipThrottle && !consumeToken()) throw new AiClientError('rate-limited');
  const anthropic = settings.provider === 'anthropic';
  const requested = normalizedOutputBudget(opts.maxTokens ?? DEFAULT_MAX_TOKENS);
  const model = activeModel(settings);
  const budget = Math.min(RETRY_ESCALATION_CAP, requestTokenBudget(requested, anthropic ? '' : model));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), requestTimeoutMs(budget));
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  if (opts.signal?.aborted) controller.abort();
  const body = anthropic
    ? {
        model: settings.anthropicModel,
        max_tokens: budget,
        system: messages.filter(m => m.role === 'system').map(m => m.content).join('\n'),
        messages: messages.filter(m => m.role !== 'system'),
      }
    : {
        model,
        messages,
        max_tokens: budget,
        // Structured calls ask for a JSON object so the provider itself keeps
        // prose and fences out. Providers that ignore the hint still work: the
        // parser tolerates fences and surrounding prose.
        ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
      };
  try {
    for (let attempt = 1; ; attempt++) {
      const response = await (opts.fetchImpl ?? fetch)(
        anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://openrouter.ai/api/v1/chat/completions',
        {
          method: 'POST',
          headers: anthropic
            ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
            : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        },
      );
      if (!response.ok) {
        const info = await providerErrorInfo(response, controller.signal);
        if (response.status === 429) {
          // A daily/credit quota does not clear in seconds: report it now.
          // Otherwise one bounded retry, honouring Retry-After — never a second
          // one on the same user action.
          if (!isQuotaLimit(info) && attempt === 1 && !retry.used) {
            retry.used = true;
            await waitForRetry(
              retryWaitMs(response),
              controller,
            );
            continue;
          }
          throw new AiClientError(isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited', info.message);
        }
        throw new AiClientError(codeForStatus(response.status), info.message);
      }
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        if (controller.signal.aborted) throw new Error('response body read aborted');
        throw new AiClientError('invalid-response');
      }
      // HTTP 200 with an error envelope is a failure, not an answer.
      const envelope = (data as { error?: unknown })?.error;
      if (envelope !== undefined && envelope !== null) {
        const info = envelopeInfo(envelope);
        if (isRateLimitEnvelope(info)) {
          if (!isQuotaLimit(info) && attempt === 1 && !retry.used) {
            retry.used = true;
            await waitForRetry(
              retryWaitMs(response),
              controller,
            );
            continue;
          }
          throw new AiClientError(isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited', info.message);
        }
        throw new AiClientError(codeForEnvelope(info), info.message);
      }
      return readChatResultSafely(data, anthropic);
    }
  } catch (error) {
    if (error instanceof AiClientError) throw error;
    if (controller.signal.aborted) {
      // A caller abort (user cancel / superseded request) is not a timeout.
      throw new AiClientError(opts.signal?.aborted ? 'cancelled' : 'timeout');
    }
    // fetch() reports transport failures (DNS, refused, CORS, offline) as a
    // TypeError. That is the only case that is honestly "offline".
    if (error instanceof TypeError) throw new AiClientError('offline');
    // Anything else happened after a response arrived, or inside our own
    // parsing: the provider answered, so do not blame the network.
    throw new AiClientError('unavailable');
  } finally {
    clearTimeout(timeout);
    opts.signal?.removeEventListener('abort', onAbort);
  }
}

/** The only network boundary for text AI. Disabled and unconfigured states exit before fetch,
    as do pre-aborted signals.

    A prose reply cut by the output cap is retried once at a higher budget, then
    reported as `truncated`. Returning the half sentence would silently present
    an incomplete answer as complete. */
export async function chatComplete(messages: AiMessage[], opts: AiOptions): Promise<string> {
  const retry: RetryBudget = { used: false };
  let result = await completeChat(messages, opts, retry);
  const cut = result.finishReason === 'length' || (!result.text.trim() && Boolean(result.reasoning));
  if (cut && !retry.used) {
    if (opts.signal?.aborted) throw new AiClientError('cancelled');
    const escalated = escalatedBudget(normalizedOutputBudget(opts.maxTokens ?? DEFAULT_MAX_TOKENS));
    if (escalated <= normalizedOutputBudget(opts.maxTokens ?? DEFAULT_MAX_TOKENS)) {
      throw new AiClientError('truncated', 'output budget ceiling reached');
    }
    retry.used = true;
    result = await completeChat(messages, { ...opts, maxTokens: escalated }, retry);
  }
  const text = result.text.trim();
  if (text && result.finishReason !== 'length') return text;
  // Empty content has two honest explanations, neither is "bad response":
  // the model ran out of output budget, or it spent that budget on reasoning.
  if (result.finishReason === 'length') throw new AiClientError('truncated', 'output budget exhausted');
  if (result.reasoning) throw new AiClientError('truncated', 'reasoning used the whole output budget');
  throw new AiClientError('invalid-response');
}

/** Streaming tutor replies (§17). Same gates, headers and token budget as
    chatComplete, but tokens reach `onDelta` as they arrive.

    Contract (consumed by BrikkyChatDialog):
    - Throws before any token for disabled / not-configured / cancelled /
      unauthorized / credits / offline / rate-limited: the UI shows the same
      actionable state it already shows for a failed chat.
    - Once at least one token arrived, a cancellation, timeout, provider
      failure or output cap resolves `{ interrupted: true }` with the partial
      text instead of throwing: completed text is never thrown away.
    - A provider that rejects `stream: true` (400/422 naming stream) or answers
      with plain JSON falls back to one non-streaming request, delivered as a
      single onDelta call. No other automatic retry is added here.
    - `finishReason: 'length'` sets interrupted: the answer is visibly cut.
    - Callers stop generation with their own AbortController via `opts.signal`. */
export interface AiStreamOptions extends AiOptions {
  onDelta?: (chunk: string) => void;
  /** Abort when no event arrives for this long. Default 45 s. */
  idleTimeoutMs?: number;
}

export interface AiStreamResult {
  text: string;
  /** True when the reply is not a clean, complete stop. */
  interrupted: boolean;
  finishReason: 'stop' | 'length' | 'cancelled' | 'error';
  /** Set when the stream failed after some text was already delivered. */
  errorCode?: AiErrorCode;
}

const STREAM_IDLE_TIMEOUT_MS = 45_000;

/** First blank-line-separated block boundary, LF or CRLF. */
function eventBoundary(buffer: string): { index: number; length: number } {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (lf === -1 && crlf === -1) return { index: -1, length: 0 };
  if (crlf !== -1 && (lf === -1 || crlf < lf)) return { index: crlf, length: 4 };
  return { index: lf, length: 2 };
}

/** One SSE block → its joined `data:` payload, or '' for comments/keepalives. */
function eventPayload(block: string): string {
  const lines = block.split('\n');
  const data: string[] = [];
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line.startsWith('data:')) continue;
    data.push(line.slice(5).replace(/^ /, ''));
  }
  return data.join('\n');
}

function streamTokenBudget(opts: AiOptions, anthropic: boolean): number {
  const requested = normalizedOutputBudget(opts.maxTokens ?? DEFAULT_MAX_TOKENS);
  return Math.min(RETRY_ESCALATION_CAP, requestTokenBudget(requested, anthropic ? '' : activeModel(opts.settings)));
}

/** Anthropic's mid-stream error event and OpenRouter's error envelope both
    carry a type/status; reuse the non-streaming classifier so codes agree. */
function streamErrorCode(providerType: string | undefined, message: string | undefined): AiErrorCode {
  if (providerType) {
    if (/authentication/i.test(providerType)) return 'unauthorized';
    if (/permission/i.test(providerType)) return 'forbidden';
    if (/rate.?limit|too.?many/i.test(providerType)) return 'rate-limited';
    if (/overloaded|capacity/i.test(providerType)) return 'provider-busy';
    if (/invalid.?request/i.test(providerType)) return 'bad-request';
  }
  const text = message ?? '';
  if (/rate limit|too many requests/i.test(text)) return 'rate-limited';
  if (/overload|capacity|unavailable/i.test(text)) return 'provider-busy';
  if (/insufficient|credit/i.test(text)) return 'credits';
  if (/unauthori|invalid[^.]{0,20}key/i.test(text)) return 'unauthorized';
  return 'unavailable';
}

/** Parses one provider event into text/finish info. Returns false only for the
    OpenRouter `[DONE]` sentinel. Malformed events are skipped: a keepalive or
    a provider-specific frame must not break the answer. */
function consumeStreamEvent(
  payload: string,
  anthropic: boolean,
  emit: (chunk: string) => void,
  state: { finishReason?: string; errorCode?: AiErrorCode; sawDone?: boolean; errorDetail?: string },
): boolean {
  if (!payload) return true;
  if (payload === '[DONE]') { state.sawDone = true; return false; }
  let parsed: unknown;
  try { parsed = JSON.parse(payload); } catch { return true; }
  if (!parsed || typeof parsed !== 'object') return true;
  const event = parsed as Record<string, unknown>;
  if (anthropic) {
    const type = typeof event.type === 'string' ? event.type : '';
    if (type === 'content_block_delta') {
      const delta = event.delta as { type?: string; text?: unknown } | undefined;
      if (delta?.type === 'text_delta' && typeof delta.text === 'string') emit(delta.text);
      return true;
    }
    if (type === 'message_delta') {
      const delta = event.delta as { stop_reason?: unknown } | undefined;
      if (typeof delta?.stop_reason === 'string') state.finishReason = delta.stop_reason;
      return true;
    }
    if (type === 'message_stop') {
      state.sawDone = true;
      return true;
    }
    if (type === 'error') {
      const error = event.error as { type?: unknown; message?: unknown } | undefined;
      const message = typeof error?.message === 'string' ? redactSecrets(error.message) : undefined;
      state.errorCode = streamErrorCode(
        typeof error?.type === 'string' ? error.type : undefined,
        message,
      );
      state.errorDetail = message ? message.slice(0, 200) : undefined;
      return false;
    }
    return true;
  }
  // OpenRouter / OpenAI-compatible
  const envelope = event.error;
  if (envelope !== undefined && envelope !== null) {
    const info = envelopeInfo(envelope);
    const mapped = codeForEnvelope(info);
    state.errorCode = mapped === 'unavailable' ? streamErrorCode(undefined, info.message) : mapped;
    state.errorDetail = info.message;
    return false;
  }
  const choice = (event.choices as { delta?: { content?: unknown }; finish_reason?: unknown }[] | undefined)?.[0];
  if (!choice) return true;
  const content = choice.delta?.content;
  if (typeof content === 'string') emit(content);
  else if (Array.isArray(content)) {
    for (const part of content) {
      if (typeof part === 'string') emit(part);
      else if (part && typeof (part as { text?: unknown }).text === 'string') emit((part as { text: string }).text);
    }
  }
  if (typeof choice.finish_reason === 'string') state.finishReason = choice.finish_reason;
  return true;
}

export async function chatCompleteStream(messages: AiMessage[], opts: AiStreamOptions): Promise<AiStreamResult> {
  const { settings, apiKey } = opts;
  if (!settings.enabled) throw new AiClientError('disabled');
  if (settings.mode !== 'own-key' || !apiKey) throw new AiClientError('not-configured');
  if (opts.signal?.aborted) throw new AiClientError('cancelled');
  if (!consumeToken()) throw new AiClientError('rate-limited');
  const anthropic = settings.provider === 'anthropic';
  const model = activeModel(settings);
  const budget = streamTokenBudget(opts, anthropic);
  const body = anthropic
    ? {
        model: settings.anthropicModel,
        max_tokens: budget,
        system: messages.filter(m => m.role === 'system').map(m => m.content).join('\n'),
        messages: messages.filter(m => m.role !== 'system'),
        stream: true,
      }
    : { model, messages, max_tokens: budget, stream: true };

  const controller = new AbortController();
  let timedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const resetIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { timedOut = true; controller.abort(); }, opts.idleTimeoutMs ?? STREAM_IDLE_TIMEOUT_MS);
  };
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  let text = '';
  const emit = (chunk: string) => {
    if (!chunk) return;
    text += chunk;
    try { opts.onDelta?.(chunk); } catch { /* a unmounted listener must not break the stream */ }
  };
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let finalizing = false;

  /** Partial-text settlement: never discard what the learner already saw. */
  const partial = (finishReason: AiStreamResult['finishReason'], errorCode?: AiErrorCode): AiStreamResult => ({
    text,
    interrupted: true,
    finishReason,
    ...(errorCode ? { errorCode } : {}),
  });

  /** One non-streaming request for providers that reject streaming. */
  const nonStreaming = async (): Promise<AiStreamResult> => {
    // The stream attempt already consumed one local token; do not charge the
    // same user action twice (§F8).
    const answer = await chatComplete(messages, { ...opts, signal: controller.signal, jsonMode: false, skipThrottle: true });
    emit(answer);
    return { text, interrupted: false, finishReason: 'stop' };
  };

  try {
    resetIdle();
    // One bounded 429 retry before any token (same budget as chatComplete);
    // a 429 never produced visible text, so retrying cannot duplicate output.
    let response: Awaited<ReturnType<typeof fetch>>;
    for (let attempt = 1; ; attempt++) {
      response = await (opts.fetchImpl ?? fetch)(
        anthropic ? 'https://api.anthropic.com/v1/messages' : 'https://openrouter.ai/api/v1/chat/completions',
        {
          method: 'POST',
          headers: anthropic
            ? { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
            : { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(body),
          signal: controller.signal,
        },
      );
      if (response.ok) break;
      const info = await providerErrorInfo(response, controller.signal);
      if (response.status === 429 && attempt === 1 && !isQuotaLimit(info)) {
        await waitForRetry(retryWaitMs(response), controller);
        continue;
      }
      if (response.status === 429) {
        // Same settlement as completeChat: quota-immediate or post-retry,
        // upstream overload is provider-busy, never a generic unavailable.
        throw new AiClientError(isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited', info.message);
      }
      // Only the stream parameter being rejected is retried; everything else
      // is the caller's error to show (no token cost, no second attempt).
      const streamRejected = (response.status === 400 || response.status === 422) && /stream/i.test(info.message ?? '');
      if (streamRejected) return await nonStreaming();
      throw new AiClientError(codeForStatus(response.status), info.message);
    }
    const contentType = (response as { headers?: { get?: (name: string) => string | null } }).headers?.get?.('content-type') ?? '';
    if (!response.body || !/event-stream/i.test(contentType)) {
      // Provider ignored the stream flag: parse the ordinary JSON body once.
      let data: unknown;
      try { data = await response.json(); } catch { throw new AiClientError('invalid-response'); }
      // HTTP 200 with an error envelope is a failure, not an answer — same
      // classification as completeChat, before parsing any text out of it.
      const envelope = (data as { error?: unknown })?.error;
      if (envelope !== undefined && envelope !== null) {
        const info = envelopeInfo(envelope);
        if (isRateLimitEnvelope(info)) {
          throw new AiClientError(isUpstreamLimit(info) ? 'provider-busy' : 'rate-limited', info.message);
        }
        throw new AiClientError(codeForEnvelope(info), info.message);
      }
      const result = readChatResultSafely(data, anthropic);
      const complete = result.text.trim();
      if (!complete) {
        throw new AiClientError(result.finishReason === 'length' ? 'truncated' : 'invalid-response');
      }
      emit(complete);
      const length = result.finishReason === 'length';
      return { text: complete, interrupted: length, finishReason: length ? 'length' : 'stop' };
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const state: { finishReason?: string; errorCode?: AiErrorCode; sawDone?: boolean; errorDetail?: string } = {};
    let ended = false;
    const handleBlock = (block: string): boolean => {
      if (!consumeStreamEvent(eventPayload(block), anthropic, emit, state)) return false;
      return true;
    };
    while (!ended) {
      const chunk = await reader.read();
      resetIdle();
      if (chunk.done) {
        // Flush any multibyte tail the streaming decoder held back, so a
        // trailing block is processed whole below instead of truncated.
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      for (;;) {
        const boundary = eventBoundary(buffer);
        if (boundary.index === -1) break;
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary.length);
        if (!handleBlock(block)) { ended = true; break; }
      }
      if (state.errorCode) ended = true;
    }
    if (!ended && buffer.trim()) handleBlock(buffer);
    // Termination settlement, in order (AI-01): an explicit provider error
    // first, then abrupt EOF (neither [DONE]/message_stop nor any
    // finish_reason), then output-cap, then a clean stop. Empty or
    // whitespace-only completions are failures, never a silent empty "stop"
    // or a blank interrupted bubble.
    finalizing = true;
    const hasVisibleText = text.trim().length > 0;
    if (state.errorCode) {
      if (hasVisibleText) return partial('error', state.errorCode);
      throw new AiClientError(state.errorCode, state.errorDetail);
    }
    if (!state.sawDone && !state.finishReason) {
      if (hasVisibleText) return partial('error', 'unavailable');
      throw new AiClientError('unavailable');
    }
    const length = state.finishReason === 'length' || state.finishReason === 'max_tokens';
    if (length) {
      if (hasVisibleText) return { text, interrupted: true, finishReason: 'length' };
      throw new AiClientError('truncated');
    }
    if (!hasVisibleText) throw new AiClientError('invalid-response');
    return { text, interrupted: false, finishReason: 'stop' };
  } catch (error) {
    const hasVisibleText = text.trim().length > 0;
    if (error instanceof AiClientError) {
      // Mid-stream envelope errors and pre-token HTTP failures share this
      // catch: keep visible text when it exists, otherwise surface the real
      // code (never convert terminal-settlement throws into partials).
      if (hasVisibleText && !finalizing) return partial('error', error.code);
      throw error;
    }
    if (controller.signal.aborted) {
      const cancelled = Boolean(opts.signal?.aborted) && !timedOut;
      const code: AiErrorCode = cancelled ? 'cancelled' : 'timeout';
      if (hasVisibleText) return partial(cancelled ? 'cancelled' : 'error', code);
      throw new AiClientError(code);
    }
    if (error instanceof TypeError) {
      if (hasVisibleText) return partial('error', 'offline');
      throw new AiClientError('offline');
    }
    if (hasVisibleText) return partial('error', 'unavailable');
    throw new AiClientError('unavailable');
  } finally {
    clearTimeout(idleTimer);
    opts.signal?.removeEventListener('abort', onAbort);
    try { await reader?.cancel(); } catch { /* already closed */ }
  }
}


/** Drops a leading BOM and, when the reply contains a ```json fence, returns
    the first fenced body that actually starts with JSON. Providers habitually
    wrap structured answers in fences and add prose around them. */
function structuredCandidate(text: string): string {
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  const fence = /```[ \t]*(?:json|JSON)?[ \t]*\r?\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(trimmed)) !== null) {
    const body = match[1].trim();
    if (body.startsWith('{') || body.startsWith('[')) return body;
  }
  return trimmed;
}

/** Outermost `{…}` / `[…]` slice starting at `start`, or null when the value
    never closes from there (truncated output). String-aware, so braces inside
    string literals do not affect the depth count. */
function balancedSliceAt(text: string, start: number): string | null {
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === open) depth++;
    else if (char === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Parses the first JSON object/array anywhere in the reply. Prose can contain
    stray brackets ("[note] …", "Use {curly} braces: …"), so candidate starts
    are tried in order until one parses — at most 20, so a hostile or very
    noisy answer cannot make this quadratic. A truncated value closes nowhere,
    so no candidate parses and the helper reports invalid-response. */
const MAX_JSON_CANDIDATES = 20;
function parseStructuredJson(text: string): unknown {
  let from = 0;
  for (let attempt = 0; attempt < MAX_JSON_CANDIDATES; attempt++) {
    const offset = text.slice(from).search(/[{[]/);
    if (offset === -1) return null;
    const start = from + offset;
    const slice = balancedSliceAt(text, start);
    if (slice !== null) {
      try {
        const parsed: unknown = JSON.parse(slice);
        if (parsed !== null && typeof parsed === 'object') return parsed;
      } catch {
        // Not JSON from this bracket (prose such as "[note]"): try the next one.
      }
    }
    from = start + 1;
  }
  return null;
}

/** Structured-output boundary: extract + parse the outermost JSON value and let
    the caller's type guard validate the shape (fields, types, string and array
    caps). Model output is never eval()'d.

    A reply cut by the output cap (`finish_reason: "length"`, or empty content
    with a reasoning payload) is retried exactly once at a higher budget, then
    reported as `truncated` — not `invalid-response`, which would blame the
    model's shape and look like a broken feature. Parse/validation failures on a
    complete answer stay `invalid-response`.

    Models that do not advertise `response_format`/`structured_outputs` reject
    the hint with a 400/422; that is retried once without it, and one user action
    never spends more than one retry in total. Callers pass an explicit
    `maxTokens` for their feature. */
export async function requestStructuredAi<T>(
  messages: AiMessage[],
  validate: (value: unknown) => value is T,
  opts: AiOptions,
): Promise<T> {
  const requested = normalizedOutputBudget(opts.maxTokens ?? DEFAULT_MAX_TOKENS);
  const retry: RetryBudget = { used: false };
  let jsonMode = true;
  const interpret = (result: ChatResult): { value?: T; retryable: boolean } => {
    const text = result.text;
    // A length finish reason means the provider says the answer is incomplete,
    // even when the visible prefix happens to satisfy the caller's schema.
    if (result.finishReason === 'length') return { retryable: true };
    if (text.trim()) {
      const parsed = parseStructuredJson(structuredCandidate(text));
      if (parsed !== null && validate(parsed)) return { value: parsed, retryable: false };
    }
    return { retryable: result.finishReason === 'length' || (!text.trim() && Boolean(result.reasoning)) };
  };
  const call = (maxTokens: number) => completeChat(messages, { ...opts, maxTokens, jsonMode }, retry);

  let result: ChatResult;
  try {
    result = await call(requested);
  } catch (error) {
    // response_format is an OpenRouter hint, not every model supports it. One
    // fallback without it; fences/prose are parsed exactly as before.
    const hintRejected = error instanceof AiClientError
      && error.code === 'bad-request'
      && jsonMode
      && opts.settings.provider !== 'anthropic'
      && /response_format|json/i.test(error.detail ?? '');
    if (!hintRejected || retry.used) throw error;
    retry.used = true;
    jsonMode = false;
    result = await call(requested);
  }

  const first = interpret(result);
  if (first.value !== undefined) return first.value;

  if (first.retryable) {
    if (retry.used) throw new AiClientError('truncated', 'output budget exhausted after one retry');
    if (opts.signal?.aborted) throw new AiClientError('cancelled');
    const escalated = escalatedBudget(requested);
    if (escalated <= requested) throw new AiClientError('truncated', 'output budget ceiling reached');
    retry.used = true;
    const second = interpret(await call(escalated));
    if (second.value !== undefined) return second.value;
    if (second.retryable) throw new AiClientError('truncated', `output budget (${escalated} tokens) exhausted`);
  }
  throw new AiClientError('invalid-response');
}

export type AiKeyCheckCode = 'unauthorized' | 'forbidden' | 'rate-limited' | 'offline' | 'timeout' | 'unavailable';
export interface AiKeyCheckResult { ok: boolean; code?: AiKeyCheckCode; }

/** Credential check that costs no tokens: OpenRouter's /key and Anthropic's
    /models both authenticate with the key alone. Deliberately independent of
    settings.enabled and of the chat throttle — the point is to tell the user
    whether the key itself works before they rely on it.

    Only 401 means "this key is rejected". A 403 here is the account/region/
    policy answer and must not be rendered as a bad key: a credential that
    chats fine would otherwise be reported as rejected by the checker. */
export async function verifyKey(settings: AiSettings, apiKey: string, fetchImpl?: typeof fetch): Promise<AiKeyCheckResult> {
  const key = apiKey.trim();
  if (!key) return { ok: false, code: 'unauthorized' };
  const anthropic = settings.provider === 'anthropic';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await (fetchImpl ?? fetch)(
      anthropic ? 'https://api.anthropic.com/v1/models?limit=1' : 'https://openrouter.ai/api/v1/key',
      {
        method: 'GET',
        headers: anthropic
          ? { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }
          : { Authorization: `Bearer ${key}` },
        signal: controller.signal,
      },
    );
    if (response.status === 401) return { ok: false, code: 'unauthorized' };
    if (response.status === 403) return { ok: false, code: 'forbidden' };
    // A throttled key is still a valid key; the provider accepted it.
    if (response.status === 429) return { ok: true };
    if (!response.ok) return { ok: false, code: 'unavailable' };
    return { ok: true };
  } catch {
    return { ok: false, code: controller.signal.aborted ? 'timeout' : 'offline' };
  } finally {
    clearTimeout(timer);
  }
}

export interface ModelCheckResult {
  /** ok = the id exists; missing = the catalog has no such id; unchecked = the catalog could not be read. */
  status: 'ok' | 'missing' | 'unchecked';
  /** Closest catalog entry, when the input looks like a pasted display name. */
  suggestion?: { id: string; name: string };
}

/** Normalizes a model id or display name for comparison: drops the vendor
    prefix ("NVIDIA: "), punctuation and case, so a pasted display name can be
    matched back to its catalog entry. */
const normModelText = (value: string) => value
  .toLowerCase()
  .replace(/^[^:]{1,40}:\s*/, '')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

/** Validates an OpenRouter model id against the public catalog. The catalog
    needs no key, so this works independently of provider access. Catches the
    common mistake of pasting a display name ("Nemotron 3 Nano Omni (free)")
    into the model field, which the API rejects with a bare 400. */
export async function checkOpenRouterModel(modelId: string, fetchImpl?: typeof fetch): Promise<ModelCheckResult> {
  const wanted = modelId.trim();
  if (!wanted) return { status: 'missing' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await (fetchImpl ?? fetch)('https://openrouter.ai/api/v1/models', { signal: controller.signal });
    if (!response.ok) return { status: 'unchecked' };
    const body = await response.json() as { data?: { id?: string; name?: string }[] };
    const catalog = (body.data ?? []).filter((entry): entry is { id: string; name?: string } => typeof entry?.id === 'string');
    const lower = wanted.toLowerCase();
    if (catalog.some(entry => entry.id.toLowerCase() === lower)) return { status: 'ok' };
    const target = normModelText(wanted);
    const byName = catalog.find(entry => entry.name && normModelText(entry.name) === target)
      ?? catalog.find(entry => entry.name && normModelText(entry.name).replace(/ free$/, '') === target.replace(/ free$/, ''))
      ?? (target.length >= 8
        ? catalog.find(entry => entry.name && normModelText(entry.name).replace(/ free$/, '').includes(target.replace(/ free$/, '')))
        : undefined);
    return { status: 'missing', suggestion: byName ? { id: byName.id, name: byName.name ?? byName.id } : undefined };
  } catch {
    return { status: 'unchecked' };
  } finally {
    clearTimeout(timer);
  }
}

export async function translateWord(word: string, sourceLanguage: string, targetLanguage: string, opts: AiOptions, context = ''): Promise<string> {
  // Policy gate FIRST — a cached result must never bypass disabled/unconfigured.
  if (opts.signal?.aborted) throw new AiClientError('cancelled');
  if (!opts.settings.enabled) throw new AiClientError('disabled');
  if (opts.settings.mode !== 'own-key' || !opts.apiKey) throw new AiClientError('not-configured');

  const cacheKeyStr = cacheKey(word, sourceLanguage, targetLanguage, opts, context);
  const cached = translateCache.get(cacheKeyStr);
  if (cached && Date.now() - cached.timestamp < TRANSLATE_CACHE_TTL) {
    return cached.result;
  }
  if (cached) translateCache.delete(cacheKeyStr); // expired entry

  // Cancel any in-flight request for the same word (debounce + abort on new input)
  cancelInFlight(cacheKeyStr);

  const controller = new AbortController();
  inFlightTranslates.set(cacheKeyStr, controller);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Supersession and caller cancellation settle the caller promptly.
  const onCancelled = () => rejectCancelled?.(new AiClientError('cancelled'));
  let rejectCancelled: ((error: AiClientError) => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    rejectCancelled = (error: AiClientError) => reject(error);
    controller.signal.addEventListener('abort', onCancelled, { once: true });
  });

  try {
    if (opts.signal?.aborted) controller.abort();
    await Promise.race([
      new Promise<void>(resolve => { timer = setTimeout(resolve, DEBOUNCE_MS); }),
      cancelled,
    ]);
    // chatComplete charges the shared request allowance only after debounce.
    // The race makes a cancellation or replacement abort settle this caller
    // immediately, and a late response of a cancelled request never
    // populates the cache (the line below only runs when the result won).
    const result = await Promise.race([chatComplete([
      { role: 'system', content: 'Translate the word accurately. Reply with only the translation.' },
      { role: 'user', content: `Word: ${word}\nFrom: ${sourceLanguage}\nTo: ${targetLanguage}${context ? `\nContext: ${context.slice(0, 300)}` : ''}` },
    ], { ...opts, signal: controller.signal, maxTokens: 80 }), cancelled]);

    evictOldestTranslation();
    translateCache.set(cacheKeyStr, { result, timestamp: Date.now() });
    return result;
  } finally {
    clearTimeout(timer);
    // The SAME listener reference, or it is never removed.
    controller.signal.removeEventListener('abort', onCancelled);
    opts.signal?.removeEventListener('abort', onAbort);
    // An older caller must never remove its replacement's controller.
    if (inFlightTranslates.get(cacheKeyStr) === controller) inFlightTranslates.delete(cacheKeyStr);
  }
}

export function suggestDefinition(word: string, language: string, opts: AiOptions): Promise<string> {
  return chatComplete([{ role: 'user', content: `Give a concise dictionary definition of ${word} in ${language}.` }], opts);
}

export function explainGrammar(question: string, opts: AiOptions): Promise<string> {
  return chatComplete([{ role: 'user', content: `Explain this grammar concisely: ${question}` }], opts);
}

export function generateText(topic: string, level: string, language: string, opts: AiOptions): Promise<string> {
  return chatComplete([{ role: 'user', content: `Write a short ${level} graded reading passage in ${language} about ${topic}.` }], opts);
}

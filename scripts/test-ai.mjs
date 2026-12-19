import { cancelRequest, finishRequest } from '../src/lib/ai/requestLifecycle.ts';
import { assert } from './test-helpers.mjs';
import { mock } from 'node:test';
import { readFileSync } from 'node:fs';
import { chatComplete, chatCompleteStream, AiClientError, resetAiStateForTests, requestStructuredAi, translateWord, invalidateTranslationCache, suggestDefinition, explainGrammar, generateText, verifyKey, checkOpenRouterModel, requestTimeoutMs, requestTokenBudget, isReasoningModel } from '../src/lib/ai/aiClient.ts';
import { buildChatContext, buildTranslationContext, listDueWords, sentenceAroundOffset, excerptAroundOffset, excerptFromOffset } from '../src/lib/ai/contextBuilder.ts';
import { isGrammarChatResult, buildGrammarMessages, requestGrammarReply } from '../src/lib/ai/grammar.ts';
import { resolveTranslationTarget } from '../src/lib/ai/translation.ts';
import { isStoryDraft, countWords, selectStoryWords, buildStoryMessages, requestStoryDraft, storyTextPayload } from '../src/lib/ai/story.ts';
import { isCardDraft, isCardSetResponse, cardKey, cardAnnotation, annotateExisting, buildCardsMessages, requestCardSet, saveCardDrafts } from '../src/lib/ai/cards.ts';
import { isClozeExercise, isClozeSetResponse, isClozeAnswerCorrect, isNearMiss, selectClozeWords, buildClozeMessages, requestClozeSet } from '../src/lib/ai/cloze.ts';
import { ROLEPLAY_MAX_TURNS, ROLEPLAY_MAX_TOKENS, ROLEPLAY_SCENARIOS, buildRoleplayMessages, requestRoleplayTurn, appendRoleplayTurn, setLastLearnerCorrection, roleplayAtCap, learnerTurnCount } from '../src/lib/ai/roleplay.ts';
import { mapOpenRouterModels, filterModels, fetchOpenRouterModels, loadModelCatalog, modelDisplayName, resetModelCatalogCacheForTests } from '../src/lib/ai/modelCatalog.ts';
import { boundedDueLimit, isAllowlistedTool } from '../src/lib/ai/tools.ts';
import { cleanExpressionText, initialExpression, findExpression, buildExpressionAnnotation, saveExpressionToVocabulary } from '../src/lib/ai/saveExpression.ts';

const settings = { enabled: true, mode: 'own-key', provider: 'openrouter', openRouterModel: 'test-model', anthropicModel: 'test-anthropic' };
const message = [{ role: 'user', content: 'Hello' }];
let calls = 0;
const mockedFetch = async (url, options) => {
  calls++;
  assert(url === 'https://openrouter.ai/api/v1/chat/completions', 'OpenRouter URL');
  assert(options.signal, 'abort signal supplied');
  assert(JSON.parse(options.body).model === 'test-model', 'model supplied');
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '  Hi  ' } }] }) };
};
assert(await chatComplete(message, { settings, apiKey: 'test', fetchImpl: mockedFetch }) === 'Hi', 'response trimmed');
assert(calls === 1, 'one request');
try { await chatComplete(message, { settings: { ...settings, enabled: false }, apiKey: 'test', fetchImpl: mockedFetch }); assert(false, 'disabled rejects'); }
catch (error) { assert(error instanceof AiClientError && error.code === 'disabled', 'disabled error'); }
assert(calls === 1, 'disabled makes zero network requests');
try { await chatComplete(message, { settings, fetchImpl: mockedFetch }); assert(false, 'missing key rejects'); }
catch (error) { assert(error.code === 'not-configured', 'missing key error'); }
assert(calls === 1, 'missing key makes zero network requests');
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => ({ ok: false, status: 401 }) }); assert(false, 'HTTP error rejects'); }
catch (error) { assert(error.code === 'unauthorized', '401 mapped'); }
let rateLimitAttempts = 0;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    rateLimitAttempts++;
    return { ok: false, status: 429, headers: { get: name => name === 'retry-after' ? '0' : null } };
  } });
  assert(false, 'HTTP error rejects');
} catch (error) { assert(error.code === 'rate-limited', '429 mapped'); }
assert(rateLimitAttempts === 2, '429 is retried exactly once');
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => { throw new TypeError('network'); } }); assert(false, 'network rejects'); }
catch (error) { assert(error.code === 'offline', 'offline mapped'); }
const originalSetTimeout = globalThis.setTimeout;
let timeoutMs;
globalThis.setTimeout = (callback, ms) => { timeoutMs = ms; return originalSetTimeout(callback, 0); };
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }) });
  assert(false, 'timeout rejects');
} catch (error) { assert(error.code === 'timeout' && timeoutMs === requestTimeoutMs(512), 'timeout scales with the 512-token budget'); }
finally { globalThis.setTimeout = originalSetTimeout; }
await translateWord('chat', 'French', 'English', { settings, apiKey: 'test', fetchImpl: mockedFetch });

// Controlled time: no wall-clock sleeps or real provider requests.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
const observe = promise => promise.then(value => ({ value }), error => ({ error }));
const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
const advanceDebounce = async () => { mock.timers.tick(300); await flush(); };
const options = { settings, apiKey: 'test', fetchImpl: mockedFetch };
try {
  const before = calls;
  const burst = Array.from({ length: 25 }, () => observe(translateWord('burst', 'French', 'English', options)));
  await flush();
  for (const earlier of burst.slice(0, -1)) {
    assert((await earlier).error?.code === 'cancelled', 'superseded debounce caller settles');
  }
  assert(calls === before, 'debounce has not fetched');
  await advanceDebounce();
  assert((await burst.at(-1)).value === 'Hi', 'latest debounce caller succeeds without exhausting throttle');
  assert(calls === before + 1, 'same-key burst sends exactly one fetch');
  // Same spelling (case is part of the question, see the cache-identity section below).
  assert(await translateWord('burst', 'French', 'English', options) === 'Hi' && calls === before + 1, 'cache hit skips debounce and fetch');

  const contextualFetch = async (_url, init) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.parse(init.body).messages.at(-1).content.includes('Context: bank') ? 'financial' : 'river' } }] }) });
  const contextualOptions = { ...options, fetchImpl: contextualFetch };
  const bank = observe(translateWord('bank', 'English', 'Russian', contextualOptions, 'bank'));
  await advanceDebounce();
  assert((await bank).value === 'financial', 'first context translation');
  const river = observe(translateWord('bank', 'English', 'Russian', contextualOptions, 'river'));
  await advanceDebounce();
  assert((await river).value === 'river', 'different context cannot reuse cached translation');
  assert(await translateWord('bank', 'English', 'Russian', contextualOptions, 'river') === 'river', 'same context reuses cache');

  const external = new AbortController();
  const pending = observe(translateWord('cancel-debounce', 'French', 'English', { ...options, signal: external.signal }));
  external.abort();
  assert((await pending).error?.code === 'cancelled', 'external cancellation settles during debounce');
  await advanceDebounce();
  assert(calls === before + 1, 'cancelled debounce never fetches');
  const preAborted = observe(translateWord('pre-aborted', 'French', 'English', { ...options, signal: external.signal }));
  assert((await preAborted).error?.code === 'cancelled', 'already aborted caller settles');

  const signals = [];
  const activeOptions = { ...options, fetchImpl: async (_url, init) => {
    signals.push(init.signal);
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  } };
  const first = observe(translateWord('active', 'French', 'English', activeOptions));
  await advanceDebounce();
  assert(signals.length === 1, 'first request is in flight');
  const second = observe(translateWord('active', 'French', 'English', activeOptions));
  assert((await first).error?.code === 'cancelled' && signals[0].aborted, 'replacement aborts actual in-flight fetch and settles caller');
  await advanceDebounce();
  assert(signals.length === 2, 'replacement starts after debounce');
  const third = observe(translateWord('active', 'French', 'English', options));
  assert((await second).error?.code === 'cancelled' && signals[1].aborted, 'old cleanup preserves replacement controller');
  await advanceDebounce();
  assert((await third).value === 'Hi', 'latest replacement succeeds');
  const activeAbort = new AbortController();
  const externalActive = observe(translateWord('external-active', 'French', 'English', { ...activeOptions, signal: activeAbort.signal }));
  await advanceDebounce();
  activeAbort.abort();
  assert((await externalActive).error?.code === 'cancelled' && signals[2].aborted, 'external cancellation aborts actual in-flight fetch');

  let finishStale;
  const abort = new AbortController();
  const stale = observe(translateWord('stale', 'French', 'English', { ...options, signal: abort.signal, fetchImpl: async () => new Promise(resolve => { finishStale = resolve; }) }));
  await advanceDebounce();
  abort.abort();
  assert((await stale).error?.code === 'cancelled', 'caller settles even when transport ignores abort');
  finishStale({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'stale value' } }] }) });
  await flush();
  const fresh = observe(translateWord('stale', 'French', 'English', options));
  await advanceDebounce();
  assert((await fresh).value === 'Hi', 'cancelled late response never populates cache');

  const quotaCalls = calls;
  const quota = Array.from({ length: 25 }, (_, i) => observe(translateWord(`quota-${i}`, 'French', 'English', options)));
  await advanceDebounce();
  const results = await Promise.all(quota);
  assert(results.some(result => result.error?.code === 'rate-limited'), 'network throttle still rejects excess requests');
  assert(calls - quotaCalls === results.filter(result => result.value).length, 'throttled calls never fetch');
  mock.timers.tick(60_000);
  const refilled = observe(translateWord('refilled', 'French', 'English', options));
  await advanceDebounce();
  assert((await refilled).value === 'Hi', 'network allowance refills over time');
  mock.timers.tick(5 * 60_000);
  const beforeExpired = calls;
  const expired = observe(translateWord('burst', 'French', 'English', options));
  await advanceDebounce();
  assert((await expired).value === 'Hi' && calls === beforeExpired + 1, 'five-minute cache expiry fetches a fresh translation');

  mock.timers.tick(60_000);
  const directCalls = [
    chatComplete(message, options),
    suggestDefinition('word', 'English', options),
    explainGrammar('What is a noun?', options),
    generateText('books', 'beginner', 'English', options),
  ];
  assert((await Promise.all(directCalls)).every(value => value === 'Hi'), 'all direct AI entry points use provider boundary');
  const directBurst = await Promise.all(Array.from({ length: 17 }, () => observe(chatComplete(message, options))));
  assert(directBurst.filter(result => result.value === 'Hi').length === 16 && directBurst.filter(result => result.error?.code === 'rate-limited').length === 1, 'shared throttle caps chat and helper requests at 20 per minute');
  mock.timers.tick(60_000);
} finally { mock.timers.reset(); }
// Real clock after the fake one: a rollback can leave the shared bucket
// unrefillable, so reset module-global AI state between clock regimes.
resetAiStateForTests();

const anthropicReply = await chatComplete(message, {
  settings: { ...settings, provider: 'anthropic' }, apiKey: 'test',
  fetchImpl: async (url, options) => {
    assert(url === 'https://api.anthropic.com/v1/messages', 'Anthropic endpoint');
    assert(options.headers['x-api-key'] === 'test', 'Anthropic key header');
    assert(options.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'Anthropic direct-browser header');
    return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'Bonjour' }] }) };
  },
});
assert(anthropicReply === 'Bonjour', 'Anthropic text response');

// Key verification: a real provider round-trip that costs no tokens.
const validVerdict = await verifyKey(settings, 'sk-or-v1-test', async (url, options) => {
  assert(url === 'https://openrouter.ai/api/v1/key', 'OpenRouter key-check URL');
  assert(options.method === 'GET', 'key check is a GET');
  assert(options.headers.Authorization === 'Bearer sk-or-v1-test', 'key check sends the key');
  return { ok: true, status: 200 };
});
assert(validVerdict.ok, 'valid key verified');
const rejectedVerdict = await verifyKey(settings, 'bad', async () => ({ ok: false, status: 401 }));
assert(!rejectedVerdict.ok && rejectedVerdict.code === 'unauthorized', '401 maps to a rejected key');
const throttledVerdict = await verifyKey(settings, 'busy', async () => ({ ok: false, status: 429 }));
assert(throttledVerdict.ok, 'a throttled key is still accepted');
const offlineVerdict = await verifyKey(settings, 'k', async () => { throw new TypeError('network'); });
assert(!offlineVerdict.ok && offlineVerdict.code === 'offline', 'network failure is not a bad key');
const anthropicVerdict = await verifyKey({ ...settings, provider: 'anthropic' }, 'sk-ant-test', async (url, options) => {
  assert(url === 'https://api.anthropic.com/v1/models?limit=1', 'Anthropic key-check URL');
  assert(options.headers['x-api-key'] === 'sk-ant-test', 'Anthropic key-check header');
  assert(options.headers['anthropic-dangerous-direct-browser-access'] === 'true', 'browser-origin header on key check');
  return { ok: true, status: 200 };
});
assert(anthropicVerdict.ok, 'Anthropic key verified');

// A bad model id comes back as 400, which must not look like a network outage.
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Nemotron 3 Nano Omni (free) is not a valid model ID' } }) }) });
  assert(false, '400 rejects');
} catch (error) {
  assert(error.code === 'bad-request', '400 maps to bad-request');
  assert(/not a valid model ID/.test(error.detail ?? ''), 'provider detail is preserved');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => ({ ok: false, status: 402, json: async () => ({ error: { message: 'Insufficient credits' } }) }) });
  assert(false, '402 rejects');
} catch (error) { assert(error.code === 'credits', '402 maps to credits'); }

// Model-id validation against the public OpenRouter catalog.
const catalog = [
  { id: 'google/gemini-3.1-flash-lite', name: 'Google: Gemini 3.1 Flash Lite' },
  { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'NVIDIA: Nemotron 3 Nano Omni (free)' },
];
const catalogFetch = async () => ({ ok: true, status: 200, json: async () => ({ data: catalog }) });
const exactModel = await checkOpenRouterModel('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', catalogFetch);
assert(exactModel.status === 'ok' && !exactModel.suggestion, 'known model id accepted');
const displayName = await checkOpenRouterModel('Nemotron 3 Nano Omni (free)', catalogFetch);
assert(displayName.status === 'missing', 'display name rejected as a model id');
assert(displayName.suggestion?.id === 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', 'display name resolves to the real id');
const unknownModel = await checkOpenRouterModel('made/up-model', catalogFetch);
assert(unknownModel.status === 'missing' && !unknownModel.suggestion, 'unknown id reported without a bogus suggestion');
const offlineModel = await checkOpenRouterModel('x/y', async () => { throw new TypeError('net'); });
assert(offlineModel.status === 'unchecked', 'catalog failure does not block');
const emptyVerdict = await verifyKey(settings, '   ', async () => { assert(false, 'empty key makes no request'); return { ok: true, status: 200 }; });
assert(!emptyVerdict.ok && emptyVerdict.code === 'unauthorized', 'empty key rejected without a request');
assert(buildTranslationContext('word', 'x'.repeat(500)).context.length === 300, 'translation context capped');
assert(buildTranslationContext('word', 'First sentence. The word is here! Last sentence.').context === 'The word is here!', 'one sentence context');
const vocabulary = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`w${i}`, { word: `w${i}`, status: 'learning-1', translation: 'T', dueAt: 1 }]));
assert(listDueWords(vocabulary, 30, 10).length === 20, 'due summary capped');
assert(buildChatContext({ history: Array.from({ length: 15 }, () => message[0]), vocabulary }).length === 11, 'last 10 turns');
assert(!JSON.stringify(buildChatContext({ history: message, vocabulary, attachWords: true })).includes('dueAt'), 'chat excludes full vocabulary records');

// §5 P0: all four attachment combinations reach the outgoing messages. The
// UI caller previously omitted both flags, so enabled toggles sent nothing.
{
  const hist = [{ role: 'user', content: 'What does harbor mean here?' }];
  const book = { title: 'Test Book', excerpt: 'Zebra quantum harbor lantern sentence.' };
  const neither = JSON.stringify(buildChatContext({ history: hist, vocabulary, currentText: book }));
  assert(!neither.includes('Zebra quantum') && !neither.includes('Learner vocabulary:'), '§5 neither attachment sends nothing extra');
  const readingOnly = JSON.stringify(buildChatContext({ history: hist, vocabulary, currentText: book, attachText: true }));
  assert(readingOnly.includes('Zebra quantum harbor lantern') && !readingOnly.includes('Learner vocabulary:'), '§5 reading-only sends the excerpt, no vocabulary');
  const wordsOnly = JSON.stringify(buildChatContext({ history: hist, vocabulary, currentText: book, attachWords: true }));
  assert(!wordsOnly.includes('Zebra quantum') && wordsOnly.includes('Learner vocabulary:'), '§5 vocabulary-only sends words, no excerpt');
  const both = buildChatContext({ history: hist, vocabulary, currentText: book, attachText: true, attachWords: true });
  assert(both[1].content.includes('Zebra quantum') && both[0].content.includes('Learner vocabulary:'), '§5 both attachments are present, excerpt as its own system message');
  const noExcerpt = buildChatContext({ history: hist, currentText: { title: 'Empty', excerpt: '   ' }, attachText: true });
  assert(noExcerpt.length === 2 && !JSON.stringify(noExcerpt).includes('excerpt:'), '§5 blank excerpt attaches nothing instead of a title-only claim');
  const ranked = buildChatContext({ history: hist, vocabulary: { harbor_en: { word: 'harbor', translation: 'Hafen', status: 'learning-1' }, far_en: { word: 'faraway', translation: 'weit', status: 'known' } }, attachWords: true, now: 0 });
  assert(ranked[0].content.indexOf('harbor (Hafen)') !== -1 && ranked[0].content.indexOf('harbor (Hafen)') < ranked[0].content.indexOf('faraway (weit)'), '§5 vocabulary subset ranks question words first');
  const filtered = buildChatContext({ history: hist, vocabulary: { en1: { word: 'harbor', translation: 'Hafen', status: 'known', language: 'en' }, de1: { word: 'Brücke', translation: 'bridgeBond', status: 'known', language: 'de' } }, attachWords: true, vocabularyLanguage: 'en', now: 0 });
  assert(filtered[0].content.includes('harbor (Hafen)') && !filtered[0].content.includes('bridgeBond'), '§20 vocabulary language filter excludes other languages');
  const noCapture = buildChatContext({ history: hist, currentText: { title: 'T', content: 'Opening words here.' }, attachText: true });
  assert(!JSON.stringify(noCapture).includes('Opening words'), 'F2 raw content without a reader capture attaches nothing');
}

// §8/§10 occurrence sentence: exact tapped offset wins, repeated words differ.
{
  const passage = 'He deposited money at the financial bank. They sat quietly on the river bank. Final line';
  const firstBank = passage.indexOf('bank.', 10);
  const secondBank = passage.indexOf('bank.', firstBank + 1);
  assert(sentenceAroundOffset(passage, firstBank) === 'He deposited money at the financial bank.', 'first occurrence sentence');
  assert(sentenceAroundOffset(passage, secondBank) === 'They sat quietly on the river bank.', 'second occurrence sentence differs');
  assert(sentenceAroundOffset(passage, passage.length) === 'Final line', 'unterminated last sentence');
  assert(sentenceAroundOffset('', 5) === '' && sentenceAroundOffset('One.', 999) === 'One.', 'bounds are clamped');
  const longPara = `${'filler words here '.repeat(40)}Target sentence. ${'more filler '.repeat(40)}`;
  const target = sentenceAroundOffset(longPara, longPara.indexOf('Target'));
  assert(target.includes('Target sentence.') && target.length <= 300, 'overlong paragraph is bounded around the tapped word');
  const around = excerptAroundOffset(passage, secondBank);
  assert(around.includes('river bank.') && around.length <= 700, 'reader excerpt is centred on the visible offset');
  const longAround = excerptAroundOffset(longPara, longPara.indexOf('Target'));
  assert(longAround.includes('Target sentence.') && longAround.length <= 700, 'reader excerpt windows a single long sentence');
  const forward = excerptFromOffset(passage, secondBank);
  assert(forward.startsWith('They sat quietly on the river bank.'), 'visible-passage excerpt starts at the anchor sentence');
  assert(!forward.includes('financial bank'), 'visible-passage excerpt never reaches back to earlier sentences');
}
assert(boundedDueLimit(100) === 20 && isAllowlistedTool('lookupWord') && !isAllowlistedTool('deleteEverything'), 'tool allowlist');

// --- requestStructuredAi: one request, outermost JSON, caller-validated shape ---
const structuredReply = async (reply, validate, extra = {}) => {
  let requests = 0;
  const opts = {
    settings, apiKey: 'test', maxTokens: 256,
    fetchImpl: async () => {
      requests++;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }) };
    },
    ...extra,
  };
  try { return { value: await requestStructuredAi(message, validate, opts), requests }; }
  catch (error) { return { error, requests }; }
};
const isCard = value => typeof value === 'object' && value !== null
  && typeof value.translation === 'string' && value.translation.length <= 200
  && Array.isArray(value.tags) && value.tags.length <= 3
  && value.tags.every(tag => typeof tag === 'string');
const validCard = await structuredReply('{"translation":"дом","tags":["жильё"]}', isCard);
assert(validCard.value.translation === 'дом' && validCard.value.tags.length === 1, 'valid JSON passes the type guard');
assert(validCard.requests === 1, 'structured helper makes exactly one request');
const fencedCard = await structuredReply('Here you go:\n```json\n{"translation":"дом","tags":[]}\n```\nAnything else?', isCard);
assert(fencedCard.value.translation === 'дом', 'fenced JSON with surrounding prose passes');
const proseCard = await structuredReply('{"translation":"дом","tags":[]} — hope this helps!', isCard);
assert(proseCard.value.translation === 'дом', 'trailing prose after the JSON is stripped');
const truncated = await structuredReply('{"translation":"дом","tags":[', isCard);
assert(truncated.error?.code === 'invalid-response', 'truncated JSON is invalid-response');
assert(truncated.requests === 1, 'truncated output is not retried');
const wrongType = await structuredReply('{"translation":42,"tags":[]}', isCard);
assert(wrongType.error?.code === 'invalid-response', 'wrong field type is invalid-response');
const oversized = await structuredReply('{"translation":"дом","tags":["a","b","c","d"]}', isCard);
assert(oversized.error?.code === 'invalid-response', 'oversized array is invalid-response');
const proseOnly = await structuredReply('Sure! Here is the card you asked for.', isCard);
assert(proseOnly.error?.code === 'invalid-response', 'no JSON at all is invalid-response');
const noShape = await structuredReply('{"other":"shape"}', isCard);
assert(noShape.error?.code === 'invalid-response', 'missing fields are invalid-response');
const abortedController = new AbortController();
abortedController.abort();
const abortedStructured = await structuredReply('{"translation":"дом","tags":[]}', isCard, { signal: abortedController.signal });
assert(abortedStructured.error?.code === 'cancelled', 'aborted caller settles as cancelled');
assert(abortedStructured.requests === 0, 'aborted caller makes no request');

// --- provider failure modes: codes, retries, budgets (reliability pass) -----
resetAiStateForTests();
const respond = (status, body, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: name => (name.toLowerCase() in headers ? headers[name.toLowerCase()] : null) },
  json: async () => body,
});
const providerError = (status, message) => respond(status, { error: { message } });

// (1) 401 = the key; 403 = access policy. Collapsing them accused a working key.
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => providerError(401, 'Invalid API key') }); assert(false, '401 rejects'); }
catch (error) { assert(error.code === 'unauthorized', '401 alone means the key is rejected'); }
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => providerError(403, 'Model access denied in your region') }); assert(false, '403 rejects'); }
catch (error) { assert(error.code === 'forbidden' && /region/.test(error.detail ?? ''), '403 is forbidden (key accepted) with the provider message'); }
const forbiddenVerdict = await verifyKey(settings, 'sk-or-v1-policy', async () => ({ ok: false, status: 403 }));
assert(!forbiddenVerdict.ok && forbiddenVerdict.code === 'forbidden', '403 from the key endpoint is never reported as a rejected key');

// (2) Structured calls ask for a JSON object on OpenRouter only.
let structuredBody;
await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 256, fetchImpl: async (_url, init) => {
  structuredBody = JSON.parse(init.body);
  return respond(200, { choices: [{ message: { content: '{"translation":"дом","tags":[]}' } }] });
} });
assert(structuredBody.response_format?.type === 'json_object', 'structured OpenRouter calls send response_format json_object');
let plainBody;
await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async (_url, init) => {
  plainBody = JSON.parse(init.body);
  return respond(200, { choices: [{ message: { content: 'Hi' } }] });
} });
assert(!('response_format' in plainBody), 'plain chat sends no response_format');
let anthropicStructuredBody;
await requestStructuredAi(message, isCard, { settings: { ...settings, provider: 'anthropic' }, apiKey: 'test', maxTokens: 256, fetchImpl: async (_url, init) => {
  anthropicStructuredBody = JSON.parse(init.body);
  return respond(200, { content: [{ type: 'text', text: '{"translation":"дом","tags":[]}' }] });
} });
assert(!('response_format' in anthropicStructuredBody) && anthropicStructuredBody.max_tokens === 256, 'Anthropic stays instruction-based');

// (3) Empty content with reasoning, and HTTP 200 with an error envelope.
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { choices: [{ message: { content: null, reasoning: 'thinking…' }, finish_reason: 'length' }] }) }); assert(false, 'empty reply rejects'); }
catch (error) { assert(error.code === 'truncated', 'empty content at the length cap is truncated, not invalid-response'); }
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { choices: [{ message: { content: null, reasoning: 'all thinking, no answer' }, finish_reason: 'stop' }] }) }); assert(false, 'empty reply rejects'); }
catch (error) { assert(error.code === 'truncated', 'content null with a reasoning payload is truncated'); }
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { message: 'No endpoints found for nvidia/x:free', status: 404 } }) }); assert(false, '200 error rejects'); }
catch (error) { assert(error.code === 'model-unavailable' && /No endpoints/.test(error.detail ?? ''), 'HTTP 200 with an error envelope is classified, not parsed as an answer'); }

resetAiStateForTests();
// ==================== REGRESSION TESTS FOR THREE DEFECTS ====================

// 1. HTTP-200 error envelopes with numeric error.code (numeric code taxonomy)
// NOTE: These tests PASS on current source - the bug has been fixed.
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 401, message: 'Unauthorized' } }) });
  assert(false, '200 envelope 401 rejects');
} catch (error) {
  assert(error.code === 'unauthorized', '200 envelope with code:401 => unauthorized');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 403, message: 'Forbidden' } }) });
  assert(false, '200 envelope 403 rejects');
} catch (error) {
  assert(error.code === 'forbidden', '200 envelope with code:403 => forbidden');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 404, message: 'Not found' } }) });
  assert(false, '200 envelope 404 rejects');
} catch (error) {
  assert(error.code === 'model-unavailable', '200 envelope with code:404 => model-unavailable');
}
let embedded429Calls = 0;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    embedded429Calls++;
    return respond(200, { error: { code: 429, message: 'Rate limited' } }, { 'retry-after': '0' });
  } });
  assert(false, '200 envelope 429 rejects');
} catch (error) {
  assert(error.code === 'rate-limited', '200 envelope with code:429 => rate-limited');
}
assert(embedded429Calls === 2, 'embedded numeric 429 uses at most one bounded retry');
let embeddedDaily429Calls = 0;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    embeddedDaily429Calls++;
    return respond(200, { error: { code: 429, message: 'free-models-per-day quota reached' } }, { 'retry-after': '0' });
  } });
  assert(false, 'embedded daily quota rejects');
} catch (error) {
  assert(error.code === 'rate-limited', 'embedded daily quota remains a terminal rate limit');
}
assert(embeddedDaily429Calls === 1, 'embedded daily quota is not retried');
resetAiStateForTests();
let embeddedString429Calls = 0;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    embeddedString429Calls++;
    return respond(200, { error: { code: 'rate_limit_exceeded', message: 'Provider returned 429', metadata: { provider_name: 'DeepInfra' } } }, { 'retry-after': '0' });
  } });
  assert(false, 'embedded string provider rate limit rejects');
} catch (error) {
  assert(error.code === 'provider-busy', 'embedded provider rate limit is classified as provider-busy');
}
assert(embeddedString429Calls === 2, 'embedded string provider 429 retries at most once');
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 503, message: 'Service unavailable' } }) });
  assert(false, '200 envelope 503 rejects');
} catch (error) {
  assert(error.code === 'unavailable', '200 envelope with code:503 => unavailable');
}
// Numeric code 402 (payment required) should map to credits
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 402, message: 'Insufficient credits' } }) });
  assert(false, '200 envelope 402 rejects');
} catch (error) {
  assert(error.code === 'credits', '200 envelope with code:402 => credits');
}
// Unknown numeric code should fall back to unknown/fallback
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 999, message: 'Unknown' } }) });
  assert(false, '200 envelope 999 rejects');
} catch (error) {
  assert(error.code === 'unavailable', '200 envelope with unknown code => unavailable');
}
// The client should extract numeric error.code from 200 envelopes and classify correctly.
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 401, message: 'Unauthorized' } }) });
  assert(false, '200 envelope 401 rejects');
} catch (error) {
  assert(error.code === 'unauthorized', '200 envelope with code:401 => unauthorized');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 403, message: 'Forbidden' } }) });
  assert(false, '200 envelope 403 rejects');
} catch (error) {
  assert(error.code === 'forbidden', '200 envelope with code:403 => forbidden');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 404, message: 'Not found' } }) });
  assert(false, '200 envelope 404 rejects');
} catch (error) {
  assert(error.code === 'model-unavailable', '200 envelope with code:404 => model-unavailable');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 429, message: 'Rate limited' } }) });
  assert(false, '200 envelope 429 rejects');
} catch (error) {
  assert(error.code === 'rate-limited', '200 envelope with code:429 => rate-limited');
}
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 503, message: 'Service unavailable' } }) });
  assert(false, '200 envelope 503 rejects');
} catch (error) {
  assert(error.code === 'unavailable', '200 envelope with code:503 => unavailable');
}
// Numeric code 402 (payment required) should map to credits
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 402, message: 'Insufficient credits' } }) });
  assert(false, '200 envelope 402 rejects');
} catch (error) {
  assert(error.code === 'credits', '200 envelope with code:402 => credits');
}
// Unknown numeric code should fall back to unknown/fallback
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(200, { error: { code: 999, message: 'Unknown' } }) });
  assert(false, '200 envelope 999 rejects');
} catch (error) {
  assert(error.code === 'unavailable', '200 envelope with unknown code => unavailable');
}

// 2. Abort before request starts => cancelled
resetAiStateForTests();
let callerAbortCode;
try {
  const caller = new AbortController();
  caller.abort(); // Abort BEFORE request starts
  await chatComplete(message, {
    settings,
    apiKey: 'test',
    signal: caller.signal,
    fetchImpl: mockedFetch,
  });
  assert(false, 'pre-aborted call should reject');
} catch (error) {
  callerAbortCode = error.code;
}
assert(callerAbortCode === 'cancelled', 'pre-aborted call => cancelled');

// Internal deadline during fetch => timeout
resetAiStateForTests();
let deadlineCode;
const deadlineOriginalSetTimeout = globalThis.setTimeout;
const deadlineOriginalClearTimeout = globalThis.clearTimeout;
let deadlineTimerId = 0;
let deadlineCallback = null;
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (callback, ms) => {
  deadlineTimerId++;
  deadlineCallback = callback;
  return deadlineTimerId;
};
globalThis.clearTimeout = (id) => {};
try {
  await chatComplete(message, {
    settings,
    apiKey: 'test',
    fetchImpl: async (_url, init) => {
      // Simulate a slow response that exceeds the timeout
      return new Promise((_resolve, reject) => {
        // The internal timeout will fire and abort the controller
        init.signal.addEventListener('abort', () => {
          reject(new Error('deadline body read'));
        }, { once: true });
        // Manually trigger the deadline callback using REAL setTimeout
        realSetTimeout(() => {
          if (deadlineCallback) deadlineCallback();
        }, 0);
      });
    },
  });
  assert(false, 'deadline-aborted body read should reject');
} catch (error) {
  deadlineCode = error.code;
}
assert(deadlineCode === 'timeout', 'deadline during fetch maps to timeout');
globalThis.setTimeout = deadlineOriginalSetTimeout;
globalThis.clearTimeout = deadlineOriginalClearTimeout;

// Malformed JSON body without abort => invalid-response
let malformedBodyCode;
try {
  await chatComplete(message, {
    settings,
    apiKey: 'test',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => { throw new SyntaxError('malformed JSON'); }
    }),
  });
  assert(false, 'malformed JSON should reject');
} catch (error) {
  malformedBodyCode = error.code;
}
assert(malformedBodyCode === 'invalid-response', 'malformed JSON without abort => invalid-response');

// 3. Schema-valid structured JSON with finish_reason:'length' => truncated after one retry
// The policy: length means incomplete even for valid JSON; retry once, then report truncated.
// Test: valid JSON with finish_reason:'length' on first call, then valid JSON on retry (should succeed)
resetAiStateForTests();
let lengthValidAttempts = 0;
const lengthValidBudgets = [];
const lengthValidRecovered = await requestStructuredAi(message, isCard, {
  settings,
  apiKey: 'test',
  maxTokens: 512,
  fetchImpl: async (_url, init) => {
    lengthValidAttempts++;
    lengthValidBudgets.push(JSON.parse(init.body).max_tokens);
    const cut = lengthValidAttempts === 1;
    // First call: valid JSON but finish_reason='length'
    // Second call: complete valid JSON
    return respond(200, {
      choices: [{
        message: {
          content: cut ? '{"translation":"\u0434\u043e\u043c","tags":[]}' : '{"translation":"\u0434\u043e\u043c","tags":[]}',
        },
        finish_reason: cut ? 'length' : 'stop',
      }],
    });
  },
});
assert(lengthValidRecovered.translation === '\u0434\u043e\u043c' && lengthValidAttempts === 2, 'valid JSON with length is retried once and recovers');
assert(lengthValidBudgets[1] > lengthValidBudgets[0], 'retry uses higher budget');

// Schema-valid JSON with finish_reason:length on BOTH calls => truncated after one retry
resetAiStateForTests();
let lengthBothCalls = 0;
let lengthBothCode;
try {
  await requestStructuredAi(message, isCard, {
    settings,
    apiKey: 'test',
    maxTokens: 512,
    fetchImpl: async () => {
      lengthBothCalls++;
      return respond(200, {
        choices: [{
          message: { content: '{"translation":"\u0434\u043e\u043c","tags":[]}' },
          finish_reason: 'length',
        }],
      });
    },
  });
  lengthBothCode = 'resolved';
} catch (error) {
  lengthBothCode = error.code;
}
assert(lengthBothCode === 'truncated' && lengthBothCalls === 2, 'valid JSON with length on both calls => truncated after one retry');


// (4) finish_reason length: one retry at a higher budget, then a distinct code.
let truncAttempts = 0;
const truncBudgets = [];
const recovered = await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 512, fetchImpl: async (_url, init) => {
  truncAttempts++;
  truncBudgets.push(JSON.parse(init.body).max_tokens);
  const cut = truncAttempts === 1;
  return respond(200, { choices: [{ message: { content: cut ? '{"translation":"дом","tags":' : '{"translation":"дом","tags":[]}' }, finish_reason: cut ? 'length' : 'stop' }] });
} });
assert(recovered.translation === 'дом' && truncAttempts === 2, 'truncated JSON is retried once and can recover');
assert(truncBudgets[1] > truncBudgets[0], 'the retry uses a higher output budget');
let alwaysCalls = 0;
let truncatedCode;
try {
  await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 512, fetchImpl: async () => {
    alwaysCalls++;
    return respond(200, { choices: [{ message: { content: '{"translation":"дом","tags":[' }, finish_reason: 'length' }] });
  } });
  truncatedCode = 'resolved';
} catch (error) { truncatedCode = error.code; }
assert(truncatedCode === 'truncated' && alwaysCalls === 2, 'a second length-capped reply is truncated after exactly one retry');
let escalated429Calls = 0;
let escalated429Code;
try {
  await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 512, fetchImpl: async () => {
    escalated429Calls++;
    return escalated429Calls === 1
      ? respond(200, { choices: [{ message: { content: '{"translation":"дом","tags":[' }, finish_reason: 'length' }] })
      : respond(429, { error: { message: 'Rate limit exceeded' } }, { 'retry-after': '0' });
  } });
} catch (error) { escalated429Code = error.code; }
assert(escalated429Code === 'rate-limited' && escalated429Calls === 2, 'the escalation attempt never spends a second retry');
// Fresh allowance: the retry budget below is per user action, not per section.
resetAiStateForTests();

// (4b) Plain chat: a cut prose reply is retried once, then reported, not returned.
let proseCalls = 0;
const proseBudgets = [];
const proseRecovered = await chatComplete(message, { settings, apiKey: 'test', maxTokens: 512, fetchImpl: async (_url, init) => {
  proseCalls++;
  proseBudgets.push(JSON.parse(init.body).max_tokens);
  const cut = proseCalls === 1;
  return respond(200, { choices: [{
    message: { content: cut ? 'The train arrives at the plat' : 'The train arrives at the platform at noon.' },
    finish_reason: cut ? 'length' : 'stop',
  }] });
} });
assert(proseRecovered === 'The train arrives at the platform at noon.' && proseCalls === 2, 'a cut prose reply is retried once');
assert(proseBudgets[1] > proseBudgets[0], 'the prose retry uses a higher budget');
let proseAlwaysCalls = 0, proseAlwaysCode;
try {
  await chatComplete(message, { settings, apiKey: 'test', maxTokens: 512, fetchImpl: async () => {
    proseAlwaysCalls++;
    return respond(200, { choices: [{ message: { content: 'The train arrives at the plat' }, finish_reason: 'length' }] });
  } });
} catch (error) { proseAlwaysCode = error.code; }
assert(proseAlwaysCode === 'truncated' && proseAlwaysCalls === 2, 'a half sentence is never returned silently: truncated after one retry');

// (4c) response_format rejected by a model that does not support it.
let fallbackCalls = 0;
const fallbackHadHint = [];
const fallbackValue = await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 256, fetchImpl: async (_url, init) => {
  fallbackCalls++;
  const body = JSON.parse(init.body);
  fallbackHadHint.push(Boolean(body.response_format));
  if (body.response_format) return respond(400, { error: { message: 'response_format json_object is not supported by this model' } });
  return respond(200, { choices: [{ message: { content: 'Here you go:\n```json\n{"translation":"дом","tags":[]}\n```' } }] });
} });
assert(fallbackValue.translation === 'дом' && fallbackCalls === 2, 'a rejected response_format hint is retried once without it');
assert(fallbackHadHint[0] === true && fallbackHadHint[1] === false, 'the fallback drops response_format, fences still parse');
let fallbackAlwaysCalls = 0, fallbackAlwaysCode;
try {
  await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 256, fetchImpl: async () => {
    fallbackAlwaysCalls++;
    return respond(400, { error: { message: 'response_format is not supported' } });
  } });
} catch (error) { fallbackAlwaysCode = error.code; }
assert(fallbackAlwaysCode === 'bad-request' && fallbackAlwaysCalls === 2, 'a second rejection is not retried again');
let stackedCalls = 0, stackedCode;
try {
  await requestStructuredAi(message, isCard, { settings, apiKey: 'test', maxTokens: 256, fetchImpl: async () => {
    stackedCalls++;
    return stackedCalls === 1
      ? respond(400, { error: { message: 'response_format is not supported' } })
      : respond(200, { choices: [{ message: { content: '{"translation":"дом","tags":[' }, finish_reason: 'length' }] });
  } });
} catch (error) { stackedCode = error.code; }
assert(stackedCode === 'truncated' && stackedCalls === 2, 'the hint fallback and a truncation escalation share the one retry');

// (5) Timeout scales with the requested budget; cancellation stays cancelled.
assert(requestTimeoutMs(512) === 40_480 && requestTimeoutMs(1024) > requestTimeoutMs(512), 'timeout grows with the output budget');
assert(requestTimeoutMs(8192) === requestTimeoutMs(65_536), 'timeout is capped for huge budgets');
const originalTimer = globalThis.setTimeout;
let capturedTimer;
globalThis.setTimeout = (callback, ms) => { capturedTimer = ms; return originalTimer(callback, 0); };
try {
  await chatComplete(message, { settings, apiKey: 'test', maxTokens: 1024, fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }) });
  assert(false, 'timeout rejects');
} catch (error) { assert(error.code === 'timeout' && capturedTimer === requestTimeoutMs(1024), 'a 1024-token request gets the 1024-token timeout'); }
finally { globalThis.setTimeout = originalTimer; }

// (6) 429: one bounded retry honouring Retry-After; upstream vs account.
let retryCount = 0;
const afterRetry = await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
  retryCount++;
  return retryCount === 1
    ? respond(429, { error: { message: 'Rate limit exceeded: requests per minute' } }, { 'retry-after': '0' })
    : respond(200, { choices: [{ message: { content: 'after retry' } }] });
} });
assert(afterRetry === 'after retry' && retryCount === 2, '429 honours Retry-After, retries once, then succeeds');

// A daily/free-model quota does not clear in seconds: no retry, detail kept.
let quotaCalls = 0;
let quotaCode, quotaDetail;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    quotaCalls++;
    return respond(429, { error: { message: 'Rate limit exceeded: free-models-per-day' } }, { 'retry-after': '1' });
  } });
} catch (error) { quotaCode = error.code; quotaDetail = error.detail; }
assert(quotaCode === 'rate-limited' && quotaCalls === 1, 'a daily quota 429 is not retried');
assert(/free-models-per-day/.test(quotaDetail ?? ''), 'the quota detail is retained');
let upstreamCalls = 0;
let upstreamCode;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    upstreamCalls++;
    return respond(429, { error: { message: 'Provider returned 429', metadata: { provider_name: 'DeepInfra', raw: 'upstream overloaded' } } }, { 'retry-after': '0' });
  } });
} catch (error) { upstreamCode = error.code; }
assert(upstreamCode === 'provider-busy' && upstreamCalls === 2, 'an upstream 429 is provider-busy after one retry, not rate-limited');

// (7) Reasoning models get output headroom; the model is never switched.
assert(isReasoningModel('nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free') && !isReasoningModel('google/gemini-3.1-flash-lite'), 'reasoning model ids detected');
assert(isReasoningModel('nvidia/nemotron-3-ultra-550b-a55b'), 'nemotron ultra is a reasoning model');
assert(isReasoningModel('nvidia/nemotron-3-ultra-550b-a55b:free'), 'nemotron ultra free is a reasoning model');
assert(requestTokenBudget(512, 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free') === 768, 'reasoning models get headroom above the requested budget');
assert(requestTokenBudget(512, 'nvidia/nemotron-3-ultra-550b-a55b') === 768, 'nemotron ultra gets headroom');
assert(requestTokenBudget(512, 'nvidia/nemotron-3-ultra-550b-a55b:free') === 768, 'nemotron ultra free gets headroom');
assert(requestTokenBudget(512, 'google/gemini-3.1-flash-lite') === 512, 'other models keep the requested budget');
let reasoningBody;
await chatComplete(message, { settings: { ...settings, openRouterModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free' }, apiKey: 'test', maxTokens: 512, fetchImpl: async (_url, init) => {
  reasoningBody = JSON.parse(init.body);
  return respond(200, { choices: [{ message: { content: 'short prose' } }] });
} });
assert(reasoningBody.model === 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free' && reasoningBody.max_tokens === 768, 'headroom is sent without switching the model');

// (8) 404 is a model problem; 401 is never retried.
let noEndpointCalls = 0;
let noEndpointCode;
try {
  await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    noEndpointCalls++;
    return providerError(404, 'No endpoints found for nvidia/x:free');
  } });
} catch (error) { noEndpointCode = error.code; }
assert(noEndpointCode === 'model-unavailable' && noEndpointCalls === 1, '404 "no endpoints found" is a model problem and is not retried');
let authCalls = 0;
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => { authCalls++; return providerError(401, 'no auth'); } }); assert(false, '401 rejects'); }
catch { }
assert(authCalls === 1, '401 is never retried');
// The shared throttle is policy, not a per-section counter: reset so later
// suites assert their own behaviour instead of inheriting these requests.
resetAiStateForTests();


// --- grammar feedback (Slice 1): one structured call, display-only ---------
assert(isGrammarChatResult({ reply: 'Good sentence.', feedback: { correct: true } }), 'valid "correct" result passes the guard');
assert(isGrammarChatResult({ reply: 'Almost.', feedback: { correct: false, corrected: 'I go home.', explanation: 'Verb form' } }), 'valid correction passes the guard');
assert(!isGrammarChatResult({ feedback: { correct: true } }), 'missing reply rejected');
assert(!isGrammarChatResult({ reply: '   ', feedback: { correct: true } }), 'empty reply rejected');
assert(!isGrammarChatResult({ reply: 'ok', feedback: { correct: false } }), 'false verdict without a correction rejected');
assert(!isGrammarChatResult({ reply: 'ok', feedback: { correct: false, corrected: '   ' } }), 'blank correction rejected');
assert(!isGrammarChatResult({ reply: 'ok', feedback: { correct: 'yes' } }), 'non-boolean verdict rejected');
assert(!isGrammarChatResult({ reply: 'x'.repeat(2001), feedback: { correct: true } }), 'oversized reply rejected');
assert(!isGrammarChatResult({ reply: 'ok', feedback: { correct: false, corrected: 'x'.repeat(501) } }), 'oversized correction rejected');
assert(!isGrammarChatResult({ reply: 'ok', feedback: { correct: true, explanation: 'x'.repeat(501) } }), 'oversized explanation rejected');
assert(!isGrammarChatResult('nope'), 'non-object rejected');

// Toggle OFF must send exactly today's plain chat request; toggle ON replaces
// only the system prompt and makes one request with the same 512-token budget.
const grammarBase = buildChatContext({ history: [{ role: 'user', content: 'I goes home.' }] });
let offBody, onBody, onRequests = 0;
await chatComplete(grammarBase, { settings, apiKey: 'test', fetchImpl: async (_url, init) => {
  offBody = JSON.parse(init.body);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Hi' } }] }) };
} });
const onResult = await requestGrammarReply(grammarBase, { settings, apiKey: 'test', fetchImpl: async (_url, init) => {
  onRequests++;
  onBody = JSON.parse(init.body);
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"reply":"Nice try.","feedback":{"correct":false,"corrected":"I go home.","explanation":"Third person."}}' } }] }) };
} });
assert(onRequests === 1, 'grammar mode makes exactly one provider request');
assert(onResult.reply === 'Nice try.' && onResult.feedback.corrected === 'I go home.', 'structured reply is parsed');
assert(JSON.stringify(offBody.messages) === JSON.stringify(grammarBase), 'toggle off sends the plain chat messages unchanged');
assert(!offBody.messages[0].content.includes('JSON'), 'toggle off carries no grammar contract');
assert(onBody.messages.length === offBody.messages.length, 'toggle on adds no extra message');
assert(onBody.messages[0].role === 'system' && /JSON/.test(onBody.messages[0].content), 'toggle on extends the existing system prompt');
assert(JSON.stringify(onBody.messages.slice(1)) === JSON.stringify(offBody.messages.slice(1)), 'toggle on keeps the conversation history intact');
assert(onBody.max_tokens === 512 && offBody.max_tokens === 512, 'both paths send the same 512-token budget');
assert(JSON.stringify(buildGrammarMessages(grammarBase)).includes('JSON'), 'grammar messages are built from the chat context');

let truncatedGrammarCode;
try {
  await requestGrammarReply(grammarBase, { settings, apiKey: 'test', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"reply":"nice","feedback":{"correct":' } }] }) }) });
  truncatedGrammarCode = 'resolved';
} catch (error) { truncatedGrammarCode = error.code; }
assert(truncatedGrammarCode === 'invalid-response', 'truncated grammar JSON is invalid-response');

// Feedback is display-only: the grammar path must not reach vocabulary/SRS.
// The dialog's ONE vocabulary write is the explicit §18/§24 save-expression
// confirm, delegated to saveExpressionToVocabulary with trackActivity:false
// and an annotation that never carries status/SRS fields.
const grammarSource = readFileSync(new URL('../src/lib/ai/grammar.ts', import.meta.url), 'utf8');
const chatDialogSource = readFileSync(new URL('../src/components/BrikkyChatDialog.tsx', import.meta.url), 'utf8');
const saveExpressionSource = readFileSync(new URL('../src/lib/ai/saveExpression.ts', import.meta.url), 'utf8');
assert(!/saveWord|updateGamification|dueAt|repetitions|easeFactor/.test(grammarSource), 'grammar module never touches vocabulary or SRS');
assert(!/dueAt|repetitions|easeFactor|updateGamification/.test(chatDialogSource), 'chat dialog never touches SRS fields or gamification directly');
assert(chatDialogSource.includes('saveExpressionToVocabulary('), 'dialog saves expressions only through the shared helper');
assert(!/dueAt|repetitions|easeFactor/.test(saveExpressionSource) && saveExpressionSource.includes('trackActivity: false'),
  'save-expression helper never carries SRS fields and earns no XP/activity');


// --- structured helper: prose brackets before the JSON (fix 2) --------------
const bracketedProse = await structuredReply('[note] here: {"translation":"дом","tags":[]}', isCard);
assert(bracketedProse.value?.translation === 'дом', 'bracketed prose before the JSON is skipped');
const curlyProse = await structuredReply('Use {curly} braces: {"translation":"дом","tags":[]}', isCard);
assert(curlyProse.value?.translation === 'дом', 'balanced prose braces before the JSON are skipped');
const truncatedAfterProse = await structuredReply('[note] here: {"translation":"дом","tags":[', isCard);
assert(truncatedAfterProse.error?.code === 'invalid-response', 'truncated JSON after prose is invalid-response');

// --- translation target: deleted language falls back (fix 3) ----------------
const configuredLanguages = [{ id: 'en' }, { id: 'de' }];
assert(resolveTranslationTarget('de', 'en', configuredLanguages) === 'de', 'configured target wins');
assert(resolveTranslationTarget('es', 'de', configuredLanguages) === 'de', 'deleted target falls back to the home language');
assert(resolveTranslationTarget('es', undefined, configuredLanguages) === 'en', 'deleted target without a home language falls back to English');
assert(resolveTranslationTarget('es', 'zz', configuredLanguages) === 'en', 'a stale home language also falls back to English');
assert(resolveTranslationTarget(undefined, 'de', configuredLanguages) === 'de', 'unset target uses the home language');
const dialogTranslationSource = readFileSync(new URL('../src/components/WordAnnotationDialog.tsx', import.meta.url), 'utf8');
const settingsTranslationSource = readFileSync(new URL('../src/views/SettingsView.tsx', import.meta.url), 'utf8');
assert(dialogTranslationSource.includes('resolveTranslationTarget') && !dialogTranslationSource.includes("settings.uiLocale === 'ru' ? 'ru' : 'en'"), 'word dialog translates into the resolved target, not the UI locale');
assert(settingsTranslationSource.includes('resolveTranslationTarget'), 'settings select shows the resolved target');


// --- AI stories (Slice 2): validated draft, bounded prompt, one write -------
resetAiStateForTests();
const words = n => Array.from({ length: n }, (_, i) => `w${'x'.repeat(3)}${i}`).join(' ');
assert(countWords('  one two\nthree  ') === 3, 'word count ignores extra whitespace');
assert(isStoryDraft({ title: 'Der Regen', content: words(160) }), 'valid draft passes the guard');
assert(!isStoryDraft({ content: words(160) }), 'missing title rejected');
assert(!isStoryDraft({ title: '   ', content: words(160) }), 'empty title rejected');
assert(!isStoryDraft({ title: 'x'.repeat(121), content: words(160) }), 'title over 120 chars rejected');
assert(!isStoryDraft({ title: 'T', content: '' }), 'empty content rejected');
assert(!isStoryDraft({ title: 'T', content: words(149) }), 'too short content rejected');
assert(!isStoryDraft({ title: 'T', content: words(301) }), 'too long content rejected');
assert(!isStoryDraft({ title: 'T', content: `${words(150)} <p>html</p>` }), 'HTML in content rejected');
const longStory = Array.from({ length: 300 }, (_, i) => `${'z'.repeat(25)}${i}`).join(' ');
assert(countWords(longStory) === 300 && longStory.length > 6000, 'oversized fixture is 300 long words');
assert(!isStoryDraft({ title: 'T', content: longStory }), 'oversized content rejected');
assert(!isStoryDraft('nope'), 'non-object draft rejected');

const storyVocabulary = {
  due_de: { word: 'Kerze', translation: 'свеча', language: 'de', status: 'learning-1', tags: [], id: '1' },
  due_de_2: { word: 'Regen', translation: 'дождь', language: 'de', status: 'new', tags: [], id: '2' },
  future_de: { word: 'später', translation: 'позже', language: 'de', status: 'learning-1', tags: [], id: '3', dueAt: Date.now() + 86_400_000 },
  other_lang: { word: 'rain', translation: 'дождь', language: 'en', status: 'new', tags: [], id: '4' },
  ignored: { word: 'egal', translation: 'всё равно', language: 'de', status: 'ignore', tags: [], id: '5' },
};
const selected = selectStoryWords(storyVocabulary, 'de', Date.now());
assert(selected.length === 2 && selected[0].word === 'Kerze' && selected[1].word === 'Regen', 'only due words of the chosen language are selected');
assert(selected.every(word => JSON.stringify(Object.keys(word).sort()) === '["translation","word"]'), 'words are summarised to word+translation');
const manyDue = Object.fromEntries(Array.from({ length: 25 }, (_, i) => [`w${i}`, { word: `w${i}`, translation: 't', language: 'de', status: 'new', tags: [], id: String(i) }]));
assert(selectStoryWords(manyDue, 'de').length === 20, 'due words are capped at 20');

const storyPrompt = buildStoryMessages({ language: 'de', level: 'B1', topic: 'Regen', words: selected }).map(m => m.content).join(' ');
assert(storyPrompt.includes('Language: de') && storyPrompt.includes('Level: B1') && storyPrompt.includes('Topic: Regen'), 'prompt carries language, level and topic');
assert(storyPrompt.includes('Kerze') && storyPrompt.includes('Regen'), 'prompt carries the selected words');
assert(!storyPrompt.includes('свеча'), 'prompt never carries translations or annotations');

let storyRequests = 0, storyBody;
const storyDraft = await requestStoryDraft({ language: 'de', level: 'Auto', topic: 'Regen', words: selected }, {
  settings, apiKey: 'test',
  fetchImpl: async (_url, init) => {
    storyRequests++;
    storyBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ title: 'Der Regen', content: words(160) }) } }] }) };
  },
});
assert(storyRequests === 1, 'story generation makes exactly one request');
assert(storyDraft.title === 'Der Regen' && storyDraft.content.split(/\s+/).length === 160, 'story draft parsed');
assert(storyBody.max_tokens === 1024, 'story budget is 1024 tokens');
assert(storyBody.messages.map(m => m.content).join(' ').includes('Language: de'), 'request body carries the language');

let shortStoryCode;
try {
  await requestStoryDraft({ language: 'de', topic: 'Regen' }, {
    settings, apiKey: 'test',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ title: 'T', content: words(20) }) } }] }) }),
  });
  shortStoryCode = 'resolved';
} catch (error) { shortStoryCode = error.code; }
assert(shortStoryCode === 'invalid-response', 'a too-short story is invalid-response');

const payload = storyTextPayload({ title: '  Der Regen  ', content: `  ${words(160)}  ` }, 'de');
assert(payload.title === 'Der Regen' && payload.language === 'de' && payload.format === 'text', 'save payload uses trimmed fields, language and format text');
assert(JSON.stringify(Object.keys(payload).sort()) === '["content","format","language","title"]', 'save payload has no provenance field');

const storyDialogSource = readFileSync(new URL('../src/components/AiStoryDialog.tsx', import.meta.url), 'utf8');
const librarySource = readFileSync(new URL('../src/views/LibraryView.tsx', import.meta.url), 'utf8');
assert((storyDialogSource.match(/addText\(/g) ?? []).length === 1, 'the dialog writes the library exactly once');
assert(!/saveWord|updateGamification|dueAt|repetitions|easeFactor/.test(storyDialogSource), 'story saving never touches vocabulary or SRS');
assert(librarySource.includes('AiStoryDialog') && librarySource.includes('generateWithAi'), 'library exposes the AI story entry');


// --- AI card sets (Slice 3): validated batch, dedupe, XP-free save ----------
resetAiStateForTests();
const card = (over = {}) => ({ word: 'der Koffer', translation: 'чемодан', ...over });
assert(isCardDraft(card()), 'valid card passes the guard');
assert(isCardDraft(card({ definition: 'Reisegepäck', example: 'Ich packe den Koffer.' })), 'card with details passes');
assert(!isCardDraft({ translation: 'чемодан' }), 'card without a word rejected');
assert(!isCardDraft({ word: 'der Koffer' }), 'card without a translation rejected');
assert(!isCardDraft({ word: '   ', translation: 'чемодан' }), 'blank word rejected');
assert(!isCardDraft({ word: 'x'.repeat(65), translation: 'чемодан' }), 'oversized word rejected');
assert(!isCardDraft({ word: 'Koffer', translation: 'x'.repeat(121) }), 'oversized translation rejected');
assert(!isCardDraft({ word: 'Koffer', translation: 'чемодан', definition: 'x'.repeat(201) }), 'oversized definition rejected');
assert(!isCardDraft({ word: 'Koffer', translation: 'чемодан', example: 'x'.repeat(161) }), 'oversized example rejected');

assert(isCardSetResponse({ cards: [card(), card({ word: 'einpacken', translation: 'упаковать' })] }), 'valid batch passes');
assert(!isCardSetResponse({ cards: [] }), 'empty batch rejected');
assert(!isCardSetResponse({ cards: Array.from({ length: 11 }, (_, i) => card({ word: `w${i}` })) }), 'batch over the 10-card cap rejected');
assert(!isCardSetResponse({ cards: [card(), { word: 'x' }] }), 'batch with an invalid card rejected');
assert(!isCardSetResponse({ items: [card()] }), 'missing cards key rejected');
assert(!isCardSetResponse([card()]), 'array without the wrapper rejected');

const cardsPrompt = buildCardsMessages({ language: 'de', translationLanguage: 'ru', topic: 'Reisen', count: 5 }).map(m => m.content).join(' ');
assert(cardsPrompt.includes('Words in: de') && cardsPrompt.includes('Translations in: ru'), 'prompt carries both languages');
assert(cardsPrompt.includes('Topic: Reisen') && cardsPrompt.includes('At most 5 cards'), 'prompt carries the topic and count');
const longExcerpt = 'x'.repeat(900);
const excerptPrompt = buildCardsMessages({ language: 'de', translationLanguage: 'ru', excerpt: longExcerpt, count: 5 }).map(m => m.content).join(' ');
assert(excerptPrompt.includes('x'.repeat(700)) && !excerptPrompt.includes('x'.repeat(701)), 'passage is truncated to 700 chars');

assert(cardKey(' Der Koffer ', 'de') === 'der koffer_de', 'dedupe key matches the store key format');
const existingVocabulary = { 'der koffer_de': { word: 'der Koffer', translation: 'багаж', language: 'de', status: 'learning-2', tags: [], id: '1', dueAt: 123 } };
const annotated = annotateExisting([card(), card({ word: 'einpacken' })], existingVocabulary, 'de');
assert(annotated[0].existing?.translation === 'багаж' && !annotated[1].existing, 'existing card detected case-insensitively');

const annotation = cardAnnotation(card({ definition: ' Reisegepäck ', example: ' Ich packe den Koffer. ' }));
assert(annotation.translation === 'чемодан' && annotation.definition === 'Reisegepäck' && annotation.usageContext === 'Ich packe den Koffer.', 'example maps to usageContext');
assert(JSON.stringify(Object.keys(annotation).sort()) === '["definition","translation","usageContext"]', 'annotation has no status or SRS fields');
assert(!('status' in cardAnnotation(card())) && !('dueAt' in cardAnnotation(card())), 'no status or SRS keys even without details');

const saveCalls = [];
const saveResult = saveCardDrafts(
  [card(), card({ word: 'einpacken', translation: 'упаковать', example: 'Ich packe.' }), card({ word: 'die Reise', translation: 'поездка' })],
  'de',
  (word, language, payload, options) => {
    saveCalls.push({ word, language, payload, options });
    if (word === 'die Reise') throw new Error('quota');
  },
);
assert(saveCalls.length === 3, 'every selected card reaches saveWord');
assert(saveCalls.every(call => call.options.trackActivity === false), 'every import save passes trackActivity:false');
assert(saveCalls.every(call => call.language === 'de'), 'saves use the chosen word language');
assert(saveCalls[1].payload.usageContext === 'Ich packe.' && !('status' in saveCalls[1].payload), 'example saves as usageContext, no status');
assert(saveResult.saved.length === 2 && saveResult.failed.length === 1 && saveResult.failed[0].card.word === 'die Reise', 'partial failures reported honestly');

let cardRequests = 0, cardBody;
await requestCardSet({ language: 'de', translationLanguage: 'ru', topic: 'Reisen', count: 5 }, {
  settings, apiKey: 'test',
  fetchImpl: async (_url, init) => {
    cardRequests++;
    cardBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ cards: [card()] }) } }] }) };
  },
});
assert(cardRequests === 1 && cardBody.max_tokens === 1024, 'card generation is one request with the 1024 budget');
assert(cardBody.messages.map(m => m.content).join(' ').includes('Topic: Reisen'), 'request body carries the topic');

let badBatchCode;
try {
  await requestCardSet({ language: 'de', translationLanguage: 'ru', topic: 'Reisen', count: 5 }, {
    settings, apiKey: 'test',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ cards: [] }) } }] }) }),
  });
  badBatchCode = 'resolved';
} catch (error) { badBatchCode = error.code; }
assert(badBatchCode === 'invalid-response', 'an empty batch is invalid-response');

const cardsDialogSource = readFileSync(new URL('../src/components/AiCardsDialog.tsx', import.meta.url), 'utf8');
const appContextSource = readFileSync(new URL('../src/context/AppContext.tsx', import.meta.url), 'utf8');
const vocabSource = readFileSync(new URL('../src/views/VocabularyView.tsx', import.meta.url), 'utf8');
assert((cardsDialogSource.match(/saveCardDrafts\(/g) ?? []).length === 1 && !/saveWord\(/.test(cardsDialogSource), 'the dialog writes only through the single saveCardDrafts call');
assert(cardsDialogSource.includes('selected: !existing'), 'duplicates start unchecked in the review step');
const cardsLibSource = readFileSync(new URL('../src/lib/ai/cards.ts', import.meta.url), 'utf8');
assert(!/applyActivity|updateGamification|dueAt|repetitions|easeFactor|status:/.test(cardsLibSource), 'card import never writes status, SRS or gamification');
assert(!/applyActivity|updateGamification|dueAt|repetitions|easeFactor/.test(cardsDialogSource), 'card dialog never reaches gamification or SRS');
assert(appContextSource.includes('options?.trackActivity === false'), 'AppContext skips gamification when trackActivity is false');
assert(vocabSource.includes('generateCardsWithAi') && vocabSource.includes('AiCardsDialog'), 'vocabulary exposes the AI card entry');


// --- AI cloze practice (Slice 4): strict batch, local grading, no SRS ------
resetAiStateForTests();
const clozeWords = ['station', 'ticket', 'platform'];
const clozeExercise = (over = {}) => ({ prompt: 'The train arrives at the ______ at noon.', answer: 'station', sourceWord: 'station', ...over });
assert(isClozeExercise(clozeExercise(), clozeWords), 'valid exercise passes');
assert(!isClozeExercise(clozeExercise({ prompt: 'No blank here.' }), clozeWords), 'missing blank rejected');
assert(!isClozeExercise(clozeExercise({ prompt: 'Two ______ blanks ______ here.' }), clozeWords), 'multiple blanks rejected');
assert(!isClozeExercise(clozeExercise({ answer: 'harbour', sourceWord: 'harbour' }), clozeWords), 'answer outside the selected words rejected');
assert(!isClozeExercise(clozeExercise({ prompt: `${'x'.repeat(200)} ______` }), clozeWords), 'prompt over 200 chars rejected');
assert(!isClozeExercise(clozeExercise({ prompt: 'The station is near the ______.' }), clozeWords), 'answer leaked in the prompt rejected');
assert(isClozeExercise(clozeExercise({ prompt: 'The ______ is near the station.', answer: 'ticket', sourceWord: 'ticket' }), clozeWords), 'another target word inside the prompt is fine');
assert(!isClozeSetResponse({ exercises: [] }, clozeWords, 3), 'empty batch rejected');
assert(!isClozeSetResponse({ exercises: [clozeExercise(), clozeExercise({ prompt: 'A ______ at the station.' })] }, clozeWords, 3), 'batch with a leaked answer rejected as a whole');
assert(!isClozeSetResponse({ exercises: [clozeExercise(), { prompt: 'The ______ at noon.', answer: 'platform', sourceWord: 'platform' }] }, clozeWords, 1), 'batch larger than the requested count rejected');
assert(isClozeSetResponse({ exercises: [clozeExercise(), { prompt: 'Buy a ______ before boarding.', answer: 'ticket', sourceWord: 'ticket' }] }, clozeWords, 2), 'valid batch passes');
assert(!isClozeSetResponse({ exercises: [clozeExercise(), { prompt: 'The train arrives at the ______ at noon.', answer: 'ticket', sourceWord: 'ticket' }] }, clozeWords, 2), 'duplicate normalized prompts rejected');

assert(isClozeAnswerCorrect('  Station  ', 'station'), 'grading trims and lowercases');
assert(!isClozeAnswerCorrect('station.', 'station'), 'grading does not strip punctuation');
assert(isNearMiss('statio', 'station') && !isClozeAnswerCorrect('statio', 'station'), 'a near miss is not correct');
assert(!isNearMiss('ticket', 'station'), 'unrelated answer is not a near miss');

const clozeVocabulary = {
  due_a: { word: 'station', translation: 'вокзал', language: 'en', status: 'learning-1', tags: [], id: '1' },
  due_b: { word: 'ticket', translation: 'билет', language: 'en', status: 'new', tags: [], id: '2' },
  later: { word: 'platform', translation: 'платформа', language: 'en', status: 'learning-2', tags: [], id: '3', dueAt: Date.now() + 86_400_000 },
  other: { word: 'gare', translation: 'вокзал', language: 'fr', status: 'new', tags: [], id: '4' },
  ignored: { word: 'ignored', translation: '—', language: 'en', status: 'ignore', tags: [], id: '5' },
};
assert(selectClozeWords(clozeVocabulary, 'en', 'due').map(word => word.word).join() === 'station,ticket', 'due mode takes only due words of the language');
const allCloze = selectClozeWords(clozeVocabulary, 'en', 'all').map(word => word.word);
assert(allCloze.join() === 'platform,station,ticket', 'all mode is alphabetical, language-filtered, ignore excluded');
const manyWords = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`w${String(i).padStart(2, '0')}`, { word: `w${String(i).padStart(2, '0')}`, translation: 't', language: 'en', status: 'new', tags: [], id: String(i) }]));
assert(selectClozeWords(manyWords, 'en', 'all').length === 10, 'eligible words are capped at 10 deterministically');

const clozePrompt = buildClozeMessages({ language: 'es', words: ['station', 'ticket'], count: 3 }).map(m => m.content).join(' ');
assert(clozePrompt.includes('in es') && clozePrompt.includes('station, ticket') && clozePrompt.includes('At most 3 exercises'), 'prompt carries language, words and count');

let clozeRequests = 0, clozeBody;
const clozeSet = await requestClozeSet({ language: 'en', words: clozeWords, count: 2 }, {
  settings, apiKey: 'test',
  fetchImpl: async (_url, init) => {
    clozeRequests++;
    clozeBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ exercises: [clozeExercise(), { prompt: 'Buy a ______ before boarding.', answer: 'ticket', sourceWord: 'ticket' }] }) } }] }) };
  },
});
assert(clozeRequests === 1 && clozeBody.max_tokens === 1024, 'cloze generation is one request with the 1024 budget');
assert(clozeSet.exercises.length === 2 && clozeSet.exercises[0].answer === 'station', 'valid batch parsed');

let leakedBatchCode;
try {
  await requestClozeSet({ language: 'en', words: clozeWords, count: 1 }, {
    settings, apiKey: 'test',
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ exercises: [clozeExercise({ prompt: 'The station is at the ______.' })] }) } }] }) }),
  });
  leakedBatchCode = 'resolved';
} catch (error) { leakedBatchCode = error.code; }
assert(leakedBatchCode === 'invalid-response', 'a leaked answer rejects the whole batch as invalid-response');

const clozeDialogSource = readFileSync(new URL('../src/components/AiClozeDialog.tsx', import.meta.url), 'utf8');
const clozeLibSource = readFileSync(new URL('../src/lib/ai/cloze.ts', import.meta.url), 'utf8');
const reviewSource = readFileSync(new URL('../src/views/ReviewView.tsx', import.meta.url), 'utf8');
assert(!/saveWord\s*\(|applySrs|updateGamification|recordActivity|recordStreak/.test(clozeDialogSource), 'practice never writes vocabulary, SRS or gamification');
assert(!/saveWord|applySrs|updateGamification|recordActivity|recordStreak|AppContext/.test(clozeLibSource), 'cloze module has no store access');
assert(!/dueAt\s*:|interval\s*:|repetitions\s*:|easeFactor\s*:|lastReviewedAt/.test(clozeDialogSource + clozeLibSource), 'practice never writes an SRS field');
assert(reviewSource.includes('practiceWithAi') && reviewSource.includes('AiClozeDialog'), 'review exposes separate AI practice');
assert(!/review\.[a-zA-Z]*grade|\b(Again|Good|Easy)\b/.test(clozeDialogSource), 'no SRS grading chrome in practice');


// --- AI roleplay (Slice 5): isolated mode, one request, ephemeral ----------
resetAiStateForTests();
assert(ROLEPLAY_SCENARIOS.length === 9, 'nine static scenarios');
assert(new Set(ROLEPLAY_SCENARIOS.map(scenario => scenario.id)).size === 9, 'scenario ids are unique');
assert(ROLEPLAY_SCENARIOS.map(scenario => scenario.id).join() === 'cafe,airport,hotel,shopping,interview,doctor,train,meeting,restaurant', 'scenario order matches the spec');
assert(ROLEPLAY_SCENARIOS.every(scenario => scenario.icon && scenario.titleKey && scenario.situationKey && scenario.aiRoleKey && scenario.learnerRoleKey && scenario.objectiveKey), 'every scenario has all prompt fields');

const rpScenario = { title: 'Café', situation: 'Ordering at a café counter', aiRole: 'Barista', learnerRole: 'Customer', objective: 'Order a drink and pay' };
const rpSession = {
  id: 's1', scenarioId: 'cafe', language: 'de', level: 'B1', corrections: false, startedAt: 1,
  turns: [{ role: 'learner', text: 'Guten Tag!' }, { role: 'character', text: 'Guten Tag! Was darf es sein?' }],
};
const rpMessages = buildRoleplayMessages(rpSession, rpScenario);
assert(rpMessages[0].role === 'system' && rpMessages[0].content.includes('Café') && rpMessages[0].content.includes('Barista'), 'system prompt carries the scenario');
assert(rpMessages[0].content.includes('B1') && rpMessages[0].content.includes('de'), 'system prompt carries level and language');
assert(JSON.stringify(rpMessages.slice(1)) === JSON.stringify([
  { role: 'user', content: 'Guten Tag!' },
  { role: 'assistant', content: 'Guten Tag! Was darf es sein?' },
]), 'roleplay history maps learner→user and character→assistant');

const tutorMessages = buildChatContext({ history: [{ role: 'user', content: 'Explain this grammar.' }] });
assert(!JSON.stringify(tutorMessages).includes('Guten Tag'), 'tutor history never carries roleplay turns');
const bigSession = { ...rpSession, turns: Array.from({ length: 16 }, (_, i) => ({ role: i % 2 === 0 ? 'learner' : 'character', text: `turn ${i}` })) };
assert(buildRoleplayMessages(bigSession, rpScenario).length === 17, 'roleplay context keeps the last 10 learner exchanges (20 turns) plus the system prompt');
assert(learnerTurnCount(bigSession) === 8 && !roleplayAtCap(bigSession), 'character replies never consume the learner-turn cap');
assert(buildRoleplayMessages({ ...rpSession, turns: [] }, rpScenario)[0].content.includes('Open the scene yourself'), 'empty session asks the character to open the scene');
assert(roleplayAtCap({ ...rpSession, turns: Array.from({ length: 10 }, () => ({ role: 'learner', text: 'x' })) }), 'the turn cap is reached at 10');
assert(!roleplayAtCap(rpSession), 'a short session is below the cap');

let rpRequests = 0, rpBody;
const rpReply = await requestRoleplayTurn(rpSession, rpScenario, {
  settings, apiKey: 'test',
  fetchImpl: async (_url, init) => {
    rpRequests++;
    rpBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Gerne. Mit Milch?' } }] }) };
  },
});
assert(rpRequests === 1, 'one roleplay request per learner message');
assert(rpBody.max_tokens === ROLEPLAY_MAX_TOKENS, 'roleplay output budget is 512 tokens');
assert(rpReply.reply === 'Gerne. Mit Milch?' && rpReply.correction === undefined, 'plain mode returns text only');

let correctionRequests = 0, correctionBody;
const corrected = await requestRoleplayTurn({ ...rpSession, corrections: true }, rpScenario, {
  settings, apiKey: 'test',
  fetchImpl: async (_url, init) => {
    correctionRequests++;
    correctionBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"reply":"Gerne.","feedback":{"correct":true}}' } }] }) };
  },
});
assert(correctionRequests === 1, 'corrections still make a single request');
assert(correctionBody.max_tokens === ROLEPLAY_MAX_TOKENS, 'corrections keep the 512-token budget');
assert(correctionBody.messages[0].content.includes('JSON'), 'corrections reuse the grammar structured contract');
assert(corrected.reply === 'Gerne.' && corrected.correction?.correct === true, 'structured reply and feedback are split');

// The reported symptom: roleplay with corrections failed where tutor chat
// worked. A reasoning model cut at the 512-token cap must be retried at a higher
// budget instead of surfacing "The reply could not be read".
let rpRecoveryCalls = 0;
const rpRecoveryBudgets = [];
const rpRecovered = await requestRoleplayTurn({ ...rpSession, corrections: true }, rpScenario, {
  settings: { ...settings, openRouterModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free' },
  apiKey: 'test',
  fetchImpl: async (_url, init) => {
    rpRecoveryCalls++;
    rpRecoveryBudgets.push(JSON.parse(init.body).max_tokens);
    const cut = rpRecoveryCalls === 1;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{
          message: { content: cut ? '{"reply":"Gerne.","feedback":{"correct":' : '{"reply":"Gerne.","feedback":{"correct":true}}' },
          finish_reason: cut ? 'length' : 'stop',
        }],
      }),
    };
  },
});
assert(rpRecovered.reply === 'Gerne.' && rpRecoveryCalls === 2, 'a length-capped roleplay correction is retried and succeeds');
assert(rpRecoveryBudgets[0] === 768 && rpRecoveryBudgets[1] > rpRecoveryBudgets[0], 'roleplay sends reasoning headroom, then escalates on truncation');

const withCorrection = setLastLearnerCorrection(rpSession, { correct: false, corrected: 'Guten Tag!' });
assert(withCorrection.turns[0].role === 'learner' && withCorrection.turns[0].correction?.correct === false, 'correction attaches to the learner turn');
assert(withCorrection.turns.length === rpSession.turns.length && rpSession.turns[0].correction === undefined, 'attaching a correction does not mutate the original session');

const roleplaySource = readFileSync(new URL('../src/lib/ai/roleplay.ts', import.meta.url), 'utf8');
const chatSource = readFileSync(new URL('../src/components/BrikkyChatDialog.tsx', import.meta.url), 'utf8');
assert(!/saveWord|applySrs|updateGamification|recordActivity|recordStreak|localStorage|sessionStorage|indexedDB|saveState/.test(roleplaySource), 'roleplay module never writes vocabulary, SRS, gamification or storage');
assert(!/applySrs|updateGamification|recordActivity|recordStreak|localStorage|sessionStorage|indexedDB|saveState/.test(chatSource), 'chat dialog never persists roleplay or mutates SRS/gamification (the one explicit save-expression write goes through saveExpressionToVocabulary, asserted above)');
assert(chatSource.includes('role="tab"') && chatSource.includes('aria-selected') && chatSource.includes('switchMode') && chatSource.includes('requestRoleplayTurn'), 'roleplay is a mode of the existing chat dialog');
assert(/retryRoleplay[\s\S]{0,200}performRoleplayTurn\(rpSession\)/.test(chatSource), 'retry resends the last learner turn without appending a new one');
assert(chatSource.includes('handleOpenChange') && chatSource.includes("setRpConfirm('discard')"), 'closing with an active session asks to discard');
assert(chatSource.includes('renderCharacterText') && chatSource.includes('aiRoleplay.you'), 'character and learner turns use distinct rendering');


// --- OpenRouter model catalog (Settings picker) ----------------------------
resetModelCatalogCacheForTests();
const catalogPayload = {
  data: [
    { id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', name: 'NVIDIA: Nemotron 3 Nano Omni (free)', context_length: 128000 },
    { id: 'google/gemini-3.1-flash-lite', name: 'Google: Gemini 3.1 Flash Lite' },
    { id: 'no-name/model' },
    { name: 'missing id' },
    'not-an-object',
  ],
};
const mappedCatalog = mapOpenRouterModels(catalogPayload);
assert(mappedCatalog.length === 3, 'catalog mapping drops entries without an id');
assert(mappedCatalog[0].pricingFree && mappedCatalog[0].contextLength === 128000, 'free flag and context length mapped');
assert(mappedCatalog[1].pricingFree === false && mappedCatalog[1].contextLength === undefined, 'missing context length stays undefined');
assert(mappedCatalog[2].name === 'no-name/model', 'missing name falls back to the id');
assert(mapOpenRouterModels(null).length === 0 && mapOpenRouterModels({ data: 'x' }).length === 0, 'invalid payload yields an empty catalog');

assert(filterModels(mappedCatalog, 'nemotron').length === 1, 'search matches the id');
assert(filterModels(mappedCatalog, 'NEMOTRON').length === 1, 'search is case-insensitive');
assert(filterModels(mappedCatalog, 'Gemini').length === 1, 'search matches the display name');
assert(filterModels(mappedCatalog, 'free').some(model => model.pricingFree), 'free text matches the free model');
assert(filterModels(mappedCatalog, 'free', true).every(model => model.pricingFree) && filterModels(mappedCatalog, '', true).length === 1, 'free-only filter');
assert(filterModels(mappedCatalog, '').length === 3 && filterModels(mappedCatalog, 'zzz').length === 0, 'empty query keeps all, unknown query returns none');
assert(modelDisplayName(mappedCatalog, 'google/gemini-3.1-flash-lite') === 'Google: Gemini 3.1 Flash Lite', 'display name lookup');
assert(modelDisplayName(mappedCatalog, 'custom/unknown') === null, 'unknown id has no display name');

let catalogCalls = 0;
const modelsFetch = async (url, init) => {
  catalogCalls++;
  assert(url === 'https://openrouter.ai/api/v1/models', 'public models endpoint');
  assert(!init?.headers, 'catalog request sends no headers or key');
  assert(init?.signal, 'catalog request has an abort signal');
  return { ok: true, status: 200, json: async () => catalogPayload };
};
resetModelCatalogCacheForTests();
const firstLoad = await loadModelCatalog({ enabled: true, provider: 'openrouter' }, modelsFetch);
assert(firstLoad.status === 'ok' && firstLoad.models.length === 3 && catalogCalls === 1, 'first load fetches the catalog');
const secondLoad = await loadModelCatalog({ enabled: true, provider: 'openrouter' }, modelsFetch);
assert(secondLoad.status === 'ok' && catalogCalls === 1, 'session cache prevents a second fetch');
resetModelCatalogCacheForTests();
catalogCalls = 0;
const disabledLoad = await loadModelCatalog({ enabled: false, provider: 'openrouter' }, modelsFetch);
const anthropicLoad = await loadModelCatalog({ enabled: true, provider: 'anthropic' }, modelsFetch);
assert(disabledLoad.status === 'disabled' && anthropicLoad.status === 'disabled' && catalogCalls === 0, 'no catalog request when AI is off or provider is Anthropic');
const failedLoad = await loadModelCatalog({ enabled: true, provider: 'openrouter' }, async () => { throw new TypeError('offline'); });
assert(failedLoad.status === 'error' && failedLoad.models.length === 0, 'catalog failure degrades to an error state');
const httpFailedLoad = await loadModelCatalog({ enabled: true, provider: 'openrouter' }, async () => ({ ok: false, status: 500 }));
assert(httpFailedLoad.status === 'error', 'non-OK catalog response is an error state');
// Prove the catalog's own 10s timer aborts the supplied fetch signal and settles
// the pending request. Fake timers make this bounded without a real 10s delay.
const savedCatalogSetTimeout = globalThis.setTimeout;
const savedCatalogClearTimeout = globalThis.clearTimeout;
let catalogAborted = false;
let catalogError;
let catalogTimeoutDelay;
let catalogTimeoutCallback;
const originalCatalogSetTimeout = globalThis.setTimeout;
const originalCatalogClearTimeout = globalThis.clearTimeout;
let catalogTimerId = 0;
globalThis.setTimeout = (callback, delay) => {
  catalogTimeoutDelay = delay;
  catalogTimeoutCallback = callback;
  return ++catalogTimerId;
};
globalThis.clearTimeout = () => {};
let catalogPending;
try {
  const catalogPending = fetchOpenRouterModels(async (_url, init) => new Promise((_resolve, reject) => {
    assert(init.signal, 'catalog request has an abort signal');
    init.signal.addEventListener('abort', () => {
      reject(new Error('catalog fetch aborted'));
    }, { once: true });
  }));
  // Advance mock timer to 10,000ms (the catalog timeout) and flush microtasks
  catalogTimeoutCallback();
  await Promise.resolve(); // flush microtasks
  try { await catalogPending; } catch (error) { catalogError = error; }
  catalogAborted = true;
} finally {
  globalThis.setTimeout = originalCatalogSetTimeout;
  globalThis.clearTimeout = originalCatalogClearTimeout;
}
assert(catalogTimeoutDelay === 10_000, 'catalog timeout is configured for 10 seconds');
assert(catalogAborted, 'catalog internal deadline aborts its supplied fetch signal');
assert(catalogError?.message === 'catalog fetch aborted', 'catalog timeout settles the pending fetch with its abort error');

// Request ownership: closing/switching aborts, and old finally cannot clear a replacement.
for (const mode of ['tutor', 'roleplay']) {
  const ref = { current: new AbortController() };
  const old = ref.current;
  cancelRequest(ref);
  assert(old.signal.aborted && ref.current === null, `${mode} cancellation releases request`);
  const replacement = new AbortController();
  ref.current = replacement;
  assert(!finishRequest(ref, old) && ref.current === replacement, `${mode} stale completion preserves replacement`);
  assert(finishRequest(ref, replacement) && ref.current === null, `${mode} active completion releases request`);
}

// UI presents actionable error categories without exposing provider-supplied detail.
for (const [file, codes] of [
  ['BrikkyChatDialog.tsx', ['bad-request', 'rate-limited', 'unauthorized', 'offline', 'timeout', 'unavailable', 'disabled', 'not-configured', 'invalid-response', 'cancelled', 'credits', 'forbidden', 'provider-busy', 'model-unavailable', 'truncated']],
  ...['AiCardsDialog.tsx', 'AiClozeDialog.tsx', 'AiStoryDialog.tsx'].map(file => [file, ['bad-request']]),
]) {
  const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  for (const code of codes) assert(new RegExp(`['"]?${code}['"]?\\s*:`).test(source), `${file} maps ${code}`);
  assert(!source.includes('.detail'), `${file} does not render untrusted provider detail`);
}

for (const [file, namespace] of [
  ['AiStoryDialog.tsx', 'aiStory'],
  ['AiCardsDialog.tsx', 'aiCards'],
  ['AiClozeDialog.tsx', 'aiCloze'],
]) {
  const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  assert(source.includes(`timeout: '${namespace}.error.timeout'`), `${file} reports a timeout distinctly from offline`);
  assert(source.includes(`unavailable: '${namespace}.error.unavailable'`), `${file} reports provider unavailability distinctly from offline`);
}
const chatErrorSource = readFileSync(new URL('../src/components/BrikkyChatDialog.tsx', import.meta.url), 'utf8');
assert(chatErrorSource.includes("timeout: 'requestTimeout'") && chatErrorSource.includes("unavailable: 'providerUnavailable'"), 'tutor chat distinguishes timeout/provider outage from offline');
for (const file of ['BrikkyChatDialog.tsx', 'AiStoryDialog.tsx', 'AiCardsDialog.tsx', 'AiClozeDialog.tsx']) {
  const source = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
  assert(/const key = await getAiKey\(settings\.ai\.provider\);\s*if \(controller\.signal\.aborted \|\| (?:requestRef|rpRequestRef)\.current !== controller\) return;/.test(source), `${file} ignores a stale key lookup before starting or finishing an AI request`);
}
const settingsSource = readFileSync(new URL('../src/views/SettingsView.tsx', import.meta.url), 'utf8');
assert(settingsSource.includes('aiKeyCheckGenerationRef') && settingsSource.includes('if (!isCurrent()) return false;'), 'Settings discards stale provider/model key-check results');

// The provider wire budget remains capped after reasoning headroom for every provider.
for (const [provider, model] of [
  ['openrouter', 'google/gemini-3.1-flash-lite'],
  ['openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
  ['anthropic', 'claude-test'],
]) {
  resetAiStateForTests();
  let sentBudget;
  await chatComplete(message, {
    settings: { ...settings, provider, openRouterModel: model, anthropicModel: model },
    apiKey: 'test',
    maxTokens: 100_000,
    fetchImpl: async (_url, init) => {
      sentBudget = JSON.parse(init.body).max_tokens;
      return respond(200, provider === 'anthropic'
        ? { content: [{ type: 'text', text: 'OK' }] }
        : { choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] });
    },
  });
  assert(sentBudget === 8192, `${provider}/${model} provider wire budget is capped at 8192`);
}

// Abort after fetch resolves, while response.json() is pending.
async function abortDuringJsonRead(internalDeadline, provider = 'openrouter') {
  resetAiStateForTests();
  const caller = new AbortController();
  let enterJson;
  const jsonEntered = new Promise(resolve => { enterJson = resolve; });
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let deadlineCallback;
  if (internalDeadline) {
    globalThis.setTimeout = callback => { deadlineCallback = callback; return 1; };
    globalThis.clearTimeout = () => {};
  }
  try {
    const pending = chatComplete(message, {
      settings: { ...settings, provider },
      apiKey: 'test',
      signal: caller.signal,
      fetchImpl: async (_url, init) => ({
        ok: true,
        status: 200,
        json: () => {
          enterJson();
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => reject(new Error('body read aborted')), { once: true });
          });
        },
      }),
    });
    await jsonEntered;
    if (internalDeadline) deadlineCallback();
    else caller.abort();
    try {
      await pending;
      return 'resolved';
    } catch (error) {
      return error.code;
    }
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
}
assert(await abortDuringJsonRead(false) === 'cancelled', 'caller abort during response.json maps to cancelled');
assert(await abortDuringJsonRead(true) === 'timeout', 'deadline abort during response.json maps to timeout');
assert(await abortDuringJsonRead(false, 'anthropic') === 'cancelled', 'Anthropic caller abort during response.json maps to cancelled');

// Retry escalation also respects ceiling
resetAiStateForTests();
let wireBudget;
await requestStructuredAi(message, isCard, {
  settings: { ...settings, openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b' },
  apiKey: 'test',
  maxTokens: 4_096,
  fetchImpl: async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.max_tokens < 8192) {
      // First call: return valid JSON with finish_reason='length' to trigger retry
      return respond(200, { choices: [{ message: { content: '{"translation":"dom","tags":[]}' }, finish_reason: 'length' }] });
    }
    // Retry call - capture the wire budget
    wireBudget = body.max_tokens;
    return respond(200, { choices: [{ message: { content: '{"translation":"dom","tags":[]}' }, finish_reason: 'stop' }] });
  },
});
assert(wireBudget === 8192, 'retry escalation wire max_tokens capped at 8192');

// A caller already at the ceiling gets one capped request, not a duplicate-budget retry.
resetAiStateForTests();
let ceilingAttempts = 0;
let ceilingWireBudget;
let ceilingErrorCode;
try {
  await requestStructuredAi(message, isCard, {
    settings: { ...settings, openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b' },
    apiKey: 'test',
    maxTokens: 50_000,
    fetchImpl: async (_url, init) => {
      ceilingAttempts++;
      ceilingWireBudget = JSON.parse(init.body).max_tokens;
      return respond(200, { choices: [{ message: { content: '{"translation":"dom","tags":[]}' }, finish_reason: 'length' }] });
    },
  });
} catch (error) { ceilingErrorCode = error.code; }
assert(ceilingAttempts === 1 && ceilingWireBudget === 8192 && ceilingErrorCode === 'truncated', 'ceiling request does not retry at the same budget');

// Retry jitter stays at or above Retry-After and below the five-second cap.
resetAiStateForTests();
const originalRetrySetTimeout = globalThis.setTimeout;
const originalRandom = Math.random;
let retryDelayMs;
let jitterAttempts = 0;
globalThis.setTimeout = (callback, ms, ...args) => {
  if (ms <= 5_000) {
    retryDelayMs = ms;
    queueMicrotask(() => callback(...args));
    return 0;
  }
  return originalRetrySetTimeout(callback, ms, ...args);
};
Math.random = () => 0.5;
try {
  const jitterResult = await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    jitterAttempts++;
    return jitterAttempts === 1
      ? respond(429, { error: { message: 'Rate limit exceeded: requests per minute' } }, { 'retry-after': '1' })
      : respond(200, { choices: [{ message: { content: 'retried with jitter' } }] });
  } });
  assert(jitterResult === 'retried with jitter' && jitterAttempts === 2, 'retry jitter preserves the single retry');
  assert(retryDelayMs >= 1_000 && retryDelayMs <= 1_250, 'retry delay adds bounded jitter without going below Retry-After');
} finally {
  globalThis.setTimeout = originalRetrySetTimeout;
  Math.random = originalRandom;
}

// The largest permitted jitter still cannot exceed the five-second ceiling.
resetAiStateForTests();
const originalCapSetTimeout = globalThis.setTimeout;
const originalCapRandom = Math.random;
let cappedRetryDelayMs;
let cappedJitterAttempts = 0;
globalThis.setTimeout = (callback, ms, ...args) => {
  if (ms <= 5_000) {
    cappedRetryDelayMs = ms;
    queueMicrotask(() => callback(...args));
    return 0;
  }
  return originalCapSetTimeout(callback, ms, ...args);
};
Math.random = () => 0.9999999999999999;
try {
  const cappedJitterResult = await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => {
    cappedJitterAttempts++;
    return cappedJitterAttempts === 1
      ? respond(429, { error: { message: 'Rate limit exceeded: requests per minute' } }, { 'retry-after': '4.9' })
      : respond(200, { choices: [{ message: { content: 'retry cap respected' } }] });
  } });
  assert(cappedJitterResult === 'retry cap respected' && cappedJitterAttempts === 2, 'capped jitter preserves the single retry');
  assert(cappedRetryDelayMs === 5_000, 'maximum jitter respects the five-second retry ceiling');
} finally {
  globalThis.setTimeout = originalCapSetTimeout;
  Math.random = originalCapRandom;
}

// --- AI hardening (free-pi): cache identity, response validation, failure codes
// Every case below is a confirmed defect or a contract the review asked for.
// Mocked transport only: no provider, no credential, no user content.

const chatError = async (payload, overrides = {}) => {
  try {
    await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => ({ ok: true, status: 200, json: async () => payload }), ...overrides });
    return 'resolved';
  } catch (error) { return error.code ?? error.constructor.name; }
};

// Malformed / structurally invalid 200s are never "offline" (finding 2, both providers).
const anthropicSettings = { ...settings, provider: 'anthropic' };
const malformedAnthropic = [
  { content: { unexpected: true } },      // the exact review case
  { content: 'plain string' },
  { content: null },
  { content: 5 },
  { content: [null] },
  { content: [{ type: 'text', text: {} }] },
  { content: [[1]] },
  {},
];
for (const payload of malformedAnthropic) {
  assert(await chatError(payload, { settings: anthropicSettings }) === 'invalid-response',
    `malformed Anthropic 200 is invalid-response: ${JSON.stringify(payload)}`);
}
resetAiStateForTests();
const malformedOpenRouter = [
  { choices: [] },
  { choices: {} },
  { choices: [null] },
  { choices: [{ message: { content: '' } }] },
  { choices: [{ message: { content: '   ' } }] },
  { choices: [{ message: { content: 42 } }] },
  { choices: [{ message: { content: [null] } }] },
  'not an object',
];
for (const payload of malformedOpenRouter) {
  assert(await chatError(payload) === 'invalid-response',
    `malformed OpenRouter 200 is invalid-response: ${JSON.stringify(payload)}`);
}
// A provider that answers with an error envelope is unavailable/…, not offline.
resetAiStateForTests();
assert(await chatError({ error: { message: 'upstream exploded', code: 500 } }) !== 'offline',
  'HTTP-200 error envelope is not classified as offline');

// Transport failures are the only "offline"; a local failure after the response is not.
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => { throw new TypeError('fetch failed'); } }); assert(false, 'transport failure rejects'); }
catch (error) { assert(error.code === 'offline', 'TypeError from fetch is offline'); }
try { await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => { throw new Error('local bug'); } }); assert(false, 'local failure rejects'); }
catch (error) { assert(error.code === 'unavailable', 'non-network failure is unavailable, never offline'); }

// HTTP status mapping across both providers.
resetAiStateForTests();
const httpCodes = [[401, 'unauthorized'], [403, 'forbidden'], [500, 'unavailable'], [502, 'unavailable'], [503, 'unavailable']];
for (const provider of ['openrouter', 'anthropic']) {
  for (const [status, code] of httpCodes) {
    try {
      await chatComplete(message, { settings: { ...settings, provider }, apiKey: 'test', fetchImpl: async () => ({ ok: false, status, json: async () => ({}) }) });
      assert(false, `${provider} ${status} rejects`);
    } catch (error) { assert(error.code === code, `${provider} ${status} → ${code}`); }
  }
}

// --- Batch B Slice B1: AI-01 stream/EOF, AI-02 429, AI-05 roleplay, PRIV-01
// (all mocked; no live provider calls) ---------------------------------------
resetAiStateForTests();
const batchBEncoder = new TextEncoder();
const batchBSseResponse = chunks => ({
  ok: true,
  status: 200,
  headers: { get: name => (name.toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
  body: new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? batchBEncoder.encode(chunk) : chunk);
      controller.close();
    },
  }),
});
const batchBStreamOpts = (fetchImpl, extra = {}) => ({ settings, apiKey: 'test', fetchImpl, ...extra });

// AI-01: non-SSE JSON fallback — an HTTP-200 error envelope is classified
// and thrown, never parsed as an answer.
{
  resetAiStateForTests();
  let calls = 0;
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => {
      calls++;
      return respond(200, { error: { message: 'No endpoints found for x:free', status: 404 } });
    }));
    assert(false, 'non-SSE error envelope rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'model-unavailable' && /No endpoints/.test(error.detail ?? ''),
      'non-SSE {error} envelope is classified (model-unavailable) with its detail');
  }
  assert(calls === 1, 'non-SSE envelope is thrown after the single stream attempt');
}
{
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () =>
      respond(200, { error: { code: 429, message: 'Provider returned 429', metadata: { provider_name: 'DeepInfra' } } })));
    assert(false, 'non-SSE rate-limit envelope rejects');
  } catch (error) {
    assert(error.code === 'provider-busy', 'non-SSE upstream 429 envelope is provider-busy');
  }
}
// AI-01: non-SSE empty content — truncated only at the length cap, else invalid.
for (const [finishReason, expected] of [['stop', 'invalid-response'], ['length', 'truncated']]) {
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () =>
      respond(200, { choices: [{ message: { content: '   ' }, finish_reason: finishReason }] })));
    assert(false, `non-SSE empty content (${finishReason}) rejects`);
  } catch (error) {
    assert(error.code === expected, `non-SSE empty content with finish_reason ${finishReason} is ${expected}`);
  }
}
// AI-01: abrupt SSE EOF (no [DONE], no finish_reason) keeps partial text as
// an unavailable interruption; with zero text it throws unavailable.
{
  resetAiStateForTests();
  const result = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
  ])));
  assert(result.text === 'Hello' && result.interrupted === true && result.finishReason === 'error' && result.errorCode === 'unavailable',
    'abrupt SSE EOF with partial text returns an unavailable partial');
}
{
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"choices":[{"delta":{}}]}\n\n',
    ])));
    assert(false, 'abrupt SSE EOF with zero text rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'unavailable', 'abrupt SSE EOF with zero text throws unavailable, not an empty stop');
  }
}
// AI-01: explicit completion with empty text is invalid-response, and a
// trailing event block without a final blank line is still processed.
{
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ])));
    assert(false, '[DONE] with empty text rejects');
  } catch (error) {
    assert(error.code === 'invalid-response', '[DONE] with empty text is invalid-response');
  }
  // P2-1: whitespace-only SSE streams must throw rather than settle as blank partials.
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"choices":[{"delta":{"content":"   "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\n"},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ])));
    assert(false, '[DONE] with whitespace-only text rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'invalid-response', '[DONE] with whitespace-only text throws invalid-response');
  }
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"choices":[{"delta":{"content":"   "}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
      'data: [DONE]\n\n',
    ])));
    assert(false, 'length with whitespace-only text rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'truncated', 'length with whitespace-only text throws truncated');
  }
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"choices":[{"delta":{"content":"  \\n"}}]}\n\n',
    ])));
    assert(false, 'abrupt SSE EOF with whitespace-only text rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'unavailable', 'abrupt SSE EOF with whitespace-only text throws unavailable');
  }
}
{
  resetAiStateForTests();
  const result = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
    'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}',
  ])));
  assert(result.text === 'Hello' && result.interrupted === false && result.finishReason === 'stop',
    'trailing buffered SSE block (no final blank line) is flushed and processed');
}
// AI-01: Anthropic message_stop is the clean explicit completion; EOF
// before it is an unavailable partial.
{
  resetAiStateForTests();
  const cleanAnthropic = [
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Bon"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"jour"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ];
  const clean = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse(cleanAnthropic), { settings: anthropicSettings }));
  assert(clean.text === 'Bonjour' && clean.interrupted === false && clean.finishReason === 'stop',
    'Anthropic message_stop settles as a clean stop');
  resetAiStateForTests();
  const abrupt = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse(cleanAnthropic.slice(0, 2)), { settings: anthropicSettings }));
  assert(abrupt.text === 'Bonjour' && abrupt.interrupted === true && abrupt.finishReason === 'error' && abrupt.errorCode === 'unavailable',
    'Anthropic EOF before message_stop is an unavailable partial');
}
// AI-01: a pre-token mid-stream error event throws its classified code
// (never an empty stop); after text, the same error returns a partial.
{
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"error":{"message":"provider overloaded","code":429,"metadata":{"provider_name":"SomeProvider"}}}\n\n',
    ])));
    assert(false, 'pre-token stream error rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'provider-busy',
      'pre-token mid-stream error throws provider-busy (embedded 429 + upstream)');
  }
  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      'data: {"error":{"code":429,"message":"Rate limited"}}\n\n',
    ])));
    assert(false, 'pre-token stream 429 rejects');
  } catch (error) {
    assert(error.code === 'rate-limited', 'embedded stream 429 without upstream signals is rate-limited');
  }
  resetAiStateForTests();
  const partialAfterError = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
    'data: {"choices":[{"delta":{"content":"Half"}}]}\n\n',
    'data: {"error":{"message":"provider exploded","code":500}}\n\n',
  ])));
  assert(partialAfterError.text === 'Half' && partialAfterError.interrupted === true
    && partialAfterError.finishReason === 'error' && partialAfterError.errorCode === 'unavailable',
    'mid-stream error after text returns the partial with its code');
  // Output-cap settlement with text and no [DONE] stays a length interruption.
  resetAiStateForTests();
  const capped = await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
    'data: {"choices":[{"delta":{"content":"Half"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
  ])));
  assert(capped.text === 'Half' && capped.interrupted === true && capped.finishReason === 'length',
    'finish_reason length with text returns a length interruption');
}

// AI-02: streaming HTTP 429 — quota is immediate, plain retries once, both
// settle as rate-limited/provider-busy, never unavailable.
for (const [label, body, expectedCode, expectedCalls] of [
  ['daily quota', { error: { message: 'Rate limit exceeded: free-models-per-day' } }, 'rate-limited', 1],
  ['per-minute limit', { error: { message: 'Rate limit exceeded: requests per minute' } }, 'rate-limited', 2],
  ['upstream overload', { error: { message: 'Provider returned 429', metadata: { provider_name: 'DeepInfra', raw: 'upstream overloaded' } } }, 'provider-busy', 2],
]) {
  resetAiStateForTests();
  let calls = 0;
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => {
      calls++;
      return respond(429, body, { 'retry-after': '0' });
    }));
    assert(false, `streaming 429 (${label}) rejects`);
  } catch (error) {
    assert(error.code === expectedCode && error.code !== 'unavailable',
      `streaming 429 (${label}) is ${expectedCode}, not unavailable`);
  }
  assert(calls === expectedCalls, `streaming 429 (${label}) makes ${expectedCalls} attempt(s)`);
}

// AI-05: Anthropic roleplay turns must never be empty or assistant-first.
{
  const emptyTurns = buildRoleplayMessages({ ...rpSession, turns: [] }, rpScenario);
  assert(emptyTurns.length === 2 && emptyTurns[1].role === 'user'
    && emptyTurns[1].content === 'Please open the scene in character.',
    'empty roleplay history seeds the opening user turn after system');
  const characterFirst = buildRoleplayMessages(
    { ...rpSession, turns: [{ role: 'character', text: 'Bonjour !' }] }, rpScenario);
  assert(characterFirst.length === 3 && characterFirst[1].role === 'user'
    && characterFirst[1].content === 'Please open the scene in character.'
    && characterFirst[2].role === 'assistant' && characterFirst[2].content === 'Bonjour !',
    'character-first roleplay inserts the opening user turn before the assistant reply');
  const learnerFirst = buildRoleplayMessages(rpSession, rpScenario);
  assert(learnerFirst.length === 3 && learnerFirst[1].role === 'user' && learnerFirst[1].content === 'Guten Tag!',
    'learner-first roleplay history is unchanged (no inserted opening turn)');
  for (const turns of [[], [{ role: 'character', text: 'Bonjour !' }]]) {
    resetAiStateForTests();
    let anthropicBody;
    const reply = await requestRoleplayTurn({ ...rpSession, turns }, rpScenario, {
      settings: anthropicSettings, apiKey: 'test',
      fetchImpl: async (_url, init) => {
        anthropicBody = JSON.parse(init.body);
        return respond(200, { content: [{ type: 'text', text: 'Scene opened' }], stop_reason: 'end_turn' });
      },
    });
    assert(anthropicBody.messages.length > 0 && anthropicBody.messages[0].role === 'user'
      && anthropicBody.messages[0].content === 'Please open the scene in character.',
      'Anthropic roleplay request sends non-empty messages starting with user');
    assert(anthropicBody.system.includes('Café') && reply.reply === 'Scene opened',
      'Anthropic roleplay keeps the system prompt top-level and returns the reply');
  }
}

// PRIV-01: credential-shaped provider text is scrubbed at every boundary.
{
  const orKey = `sk-or-v1-${'a'.repeat(32)}`;
  const antKey = `sk-ant-api03-${'c'.repeat(24)}`;
  const bearer = `Bearer ${'b'.repeat(24)}`;
  const direct = new AiClientError('unavailable', `failed ${orKey} ${antKey} ${bearer}`);
  assert((direct.detail.match(/\[redacted\]/g) ?? []).length >= 3
    && !direct.detail.includes(orKey) && !direct.detail.includes(antKey) && !direct.detail.includes(bearer)
    && direct.detail.startsWith('failed '),
    'AiClientError detail redacts OpenRouter, Anthropic and Bearer secrets');

  resetAiStateForTests();
  try {
    await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () =>
      providerError(401, `Invalid API key ${orKey}`) });
    assert(false, '401 with secret in message rejects');
  } catch (error) {
    assert(error.code === 'unauthorized' && error.detail.includes('[redacted]') && !error.detail.includes(orKey),
      'providerErrorInfo message is scrubbed before it becomes detail');
  }

  resetAiStateForTests();
  try {
    await chatComplete(message, { settings, apiKey: 'test', fetchImpl: async () => respond(429, {
      error: {
        message: `Provider returned 429 ${bearer}`,
        metadata: { provider_name: 'DeepInfra', raw: `upstream overloaded ${antKey}` },
      },
    }, { 'retry-after': '0' }) });
    assert(false, 'upstream 429 with secrets rejects');
  } catch (error) {
    assert(error.code === 'provider-busy' && error.detail.includes('[redacted]')
      && !error.detail.includes(bearer) && !error.detail.includes(antKey),
      'upstream 429 classification survives scrubbing and detail carries no secrets');
  }

  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      `data: ${JSON.stringify({ error: { message: `provider overloaded ${orKey}`, code: 429, metadata: { provider_name: 'SomeProvider' } } })}\n\n`,
    ])));
    assert(false, 'stream envelope with secret rejects');
  } catch (error) {
    assert(error.code === 'provider-busy' && error.detail.includes('[redacted]') && !error.detail.includes(orKey),
      'stream error envelope extraction scrubs the OpenRouter key from detail');
  }

  resetAiStateForTests();
  try {
    await chatCompleteStream(message, batchBStreamOpts(async () => batchBSseResponse([
      `data: ${JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: `Overloaded ${antKey}` } })}\n\n`,
    ]), { settings: anthropicSettings }));
    assert(false, 'Anthropic stream error with secret rejects');
  } catch (error) {
    assert(error.code === 'provider-busy' && error.detail.includes('[redacted]') && !error.detail.includes(antKey),
      'Anthropic stream error extraction scrubs the Anthropic key from detail');
  }
}

// Translate cache identity: case, languages and explicit invalidation.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
try {
  const dictionary = { Polish: 'польский', polish: 'полировать' };
  const makeTranslateFetch = () => {
    const state = { calls: 0 };
    state.fetch = async (_url, init) => {
      state.calls++;
      const prompt = JSON.parse(init.body).messages.map(part => part.content).join('\n');
      const word = /^Word: (.*)$/m.exec(prompt)?.[1]?.trim() ?? '';
      const target = /^To: (.*)$/m.exec(prompt)?.[1]?.trim() ?? '';
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: `${target}:${dictionary[word] ?? word}` } }] }) };
    };
    return state;
  };

  // "Polish" (the language) and "polish" (to polish) must never share a result.
  for (const order of [['Polish', 'polish'], ['polish', 'Polish']]) {
    resetAiStateForTests();
    const transport = makeTranslateFetch();
    const translateOptions = { settings, apiKey: 'test', fetchImpl: transport.fetch };
    const answers = [];
    for (const word of order) {
      const pending = observe(translateWord(word, 'en', 'ru', translateOptions));
      await advanceDebounce();
      answers.push((await pending).value);
    }
    assert(transport.calls === 2, `case-sensitive cache: ${order.join(' then ')} sends two requests`);
    assert(new Set(answers).size === 2, `case-sensitive cache: distinct meanings for ${order.join(' / ')}`);
  }

  // Language pairs are part of the identity, in both directions.
  resetAiStateForTests();
  const pairTransport = makeTranslateFetch();
  const pairOptions = { ...options, fetchImpl: pairTransport.fetch };
  for (const [src, dst] of [['en', 'ru'], ['en', 'de'], ['ru', 'en'], ['en', 'ru']]) {
    const pending = observe(translateWord('haus', src, dst, pairOptions));
    await advanceDebounce();
    await pending;
  }
  assert(pairTransport.calls === 3, 'source/target language changes bypass the cache; repeats hit it');

  // Explicit invalidation (key removal/replacement) drops cached answers.
  resetAiStateForTests();
  const invalidationTransport = makeTranslateFetch();
  const invalidationOptions = { ...options, fetchImpl: invalidationTransport.fetch };
  const beforeInvalidation = observe(translateWord('Polish', 'en', 'ru', invalidationOptions));
  await advanceDebounce();
  await beforeInvalidation;
  invalidateTranslationCache();
  const afterInvalidation = observe(translateWord('Polish', 'en', 'ru', invalidationOptions));
  await advanceDebounce();
  assert((await afterInvalidation).value !== undefined && invalidationTransport.calls === 2, 'invalidating the cache forces a fresh request');

  // Only successful answers are cached: a validation failure is retried, not remembered.
  resetAiStateForTests();
  let flakyCalls = 0;
  const flakyFetch = async () => {
    flakyCalls++;
    return flakyCalls === 1
      ? { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' } }] }) }
      : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok-now' } }] }) };
  };
  const flakyOptions = { ...options, fetchImpl: flakyFetch };
  const failedTranslate = observe(translateWord('flaky', 'en', 'ru', flakyOptions));
  await advanceDebounce();
  assert((await failedTranslate).error?.code === 'invalid-response', 'empty translation is invalid-response');
  const recovered = observe(translateWord('flaky', 'en', 'ru', flakyOptions));
  await advanceDebounce();
  assert((await recovered).value === 'ok-now', 'a failed translation is not cached and recovers on retry');
  const cachedRecovery = observe(translateWord('flaky', 'en', 'ru', flakyOptions));
  await advanceDebounce();
  assert((await cachedRecovery).value === 'ok-now' && flakyCalls === 2, 'the recovered answer is cached');

  // Two requests for different words finishing in reverse order stay separate.
  resetAiStateForTests();
  let releaseSlow;
  const slowGate = new Promise(resolve => { releaseSlow = resolve; });
  const reverseCalls = [];
  const reverseFetch = async (_url, init) => {
    const word = /^Word: (.*)$/m.exec(JSON.parse(init.body).messages.map(part => part.content).join('\n'))?.[1]?.trim();
    reverseCalls.push(word);
    if (word === 'slow') await slowGate;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: `${word}-answer` } }] }) };
  };
  const reverseOptions = { ...options, fetchImpl: reverseFetch };
  const slow = observe(translateWord('slow', 'en', 'ru', reverseOptions));
  await advanceDebounce();
  const fast = observe(translateWord('fast', 'en', 'ru', reverseOptions));
  await advanceDebounce();
  assert((await fast).value === 'fast-answer', 'newer request answers while an older one is still running');
  releaseSlow();
  await flush();
  assert((await slow).value === 'slow-answer', 'the older request keeps its own answer');
  assert(reverseCalls.join(',') === 'slow,fast', 'reverse-order completions never swap answers');

  // Target changes while a request is running: the old caller cancels, the new
  // target is fetched and the abandoned target never populates the cache.
  resetAiStateForTests();
  let targetCalls = 0;
  let releaseLateTarget;
  const lateTargetGate = new Promise(resolve => { releaseLateTarget = resolve; });
  const targetFetch = async (_url, init) => {
    targetCalls++;
    const prompt = JSON.parse(init.body).messages.map(part => part.content).join('\n');
    const target = /^To: (.*)$/m.exec(prompt)?.[1]?.trim();
    // The first "ru" answer arrives only after the caller gave up on it: a
    // transport that ignores the abort signal must not poison the cache.
    if (target === 'ru' && targetCalls === 1) await lateTargetGate;
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: `answer-for-${target}` } }] }) };
  };
  const targetAbort = new AbortController();
  const switchedAway = observe(translateWord('haus', 'de', 'ru', { ...options, fetchImpl: targetFetch, signal: targetAbort.signal }));
  await advanceDebounce(); // in flight
  targetAbort.abort();     // the user picked a different target language
  assert((await switchedAway).error?.code === 'cancelled', 'the abandoned target request settles as cancelled');
  const switchedTo = observe(translateWord('haus', 'de', 'en', { ...options, fetchImpl: targetFetch }));
  await advanceDebounce();
  assert((await switchedTo).value === 'answer-for-en', 'the new target language is requested');
  releaseLateTarget();
  await flush(); // the abandoned answer lands after the switch
  const repeatOldTarget = observe(translateWord('haus', 'de', 'ru', { ...options, fetchImpl: targetFetch }));
  await advanceDebounce();
  assert((await repeatOldTarget).value === 'answer-for-ru' && targetCalls === 3,
    'a late answer for the abandoned target never populates the cache');

  // Duplicate submission: identical concurrent requests share one provider call.
  resetAiStateForTests();
  const duplicateTransport = makeTranslateFetch();
  const duplicateOptions = { ...options, fetchImpl: duplicateTransport.fetch };
  const firstSubmit = observe(translateWord('haus', 'de', 'en', duplicateOptions));
  const secondSubmit = observe(translateWord('haus', 'de', 'en', duplicateOptions));
  await advanceDebounce();
  const duplicateResults = [await firstSubmit, await secondSubmit];
  assert(duplicateResults.some(result => result.value === 'en:haus'), 'one duplicate submission resolves');
  assert(duplicateTransport.calls === 1, 'duplicate submissions never send two requests');
} finally { mock.timers.reset(); }

// Caller cancellation while the body is still being read is 'cancelled'; only
// the internal deadline is 'timeout' (the UI distinguishes "you cancelled").
for (const provider of ['openrouter', 'anthropic']) {
  const aborter = new AbortController();
  let bodyStarted = false;
  const pending = observe(chatComplete(message, {
    settings: { ...settings, provider }, apiKey: 'test', signal: aborter.signal,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => {
      bodyStarted = true;
      await new Promise(resolve => setTimeout(resolve, 5));
      aborter.abort();
      throw new DOMException('aborted', 'AbortError');
    } }),
  }));
  const settled = await pending;
  assert(bodyStarted && settled.error?.code === 'cancelled', `${provider}: abort during body read is cancelled`);
}

// --- Save expression (§18/§24): explicit local save, duplicates untouched --
assert(cleanExpressionText('**bold** move\n\n- *quickly* now') === 'bold move quickly now',
  'expression cleaning strips markdown/list markers and collapses whitespace');
assert(initialExpression('A long reply follows here.', '  part of   it ') === 'part of it',
  'a learner text selection seeds the expression field over the whole reply');
assert(initialExpression('**Mock** answer') === 'Mock answer',
  'with no selection the cleaned reply seeds the expression field');
const expressionVocab = {
  harbor_en: {
    id: 'v-harbor', word: 'harbor', translation: 'Hafen', tags: ['travel'], status: 'learning-1',
    language: 'en', usageContext: 'The ferry crossed the harbor at dawn.', definition: 'a sheltered place for ships',
    repetitions: 3, interval: 7, easeFactor: 2.5, dueAt: 12345, createdAt: 1, updatedAt: 2,
  },
};
assert(findExpression(expressionVocab, 'HARBOR', 'en')?.word === 'harbor',
  'duplicate lookup follows the saveWord key rule (case-insensitive)');
assert(findExpression(expressionVocab, 'harbor', 'de') === undefined,
  'duplicate lookup preserves language: the same word in another language is new');
const unchangedDuplicate = buildExpressionAnnotation(expressionVocab, ' harbor ', 'en', 'Hafen', 'harbor');
assert(unchangedDuplicate.existing && Object.keys(unchangedDuplicate.annotation).length === 0,
  'an unchanged duplicate writes nothing (status/SRS/notes preserved by applySaveWord)');
const changedDuplicate = buildExpressionAnnotation(expressionVocab, 'harbor', 'en', 'Hafen neu', 'harbor');
assert(JSON.stringify(changedDuplicate.annotation) === JSON.stringify({ translation: 'Hafen neu' }),
  'a changed duplicate translation is the ONLY field written');
const newExpression = buildExpressionAnnotation(expressionVocab, 'the ferry leaves', 'en', 'die Fähre fährt', '**Mock** answer');
assert(newExpression.annotation.translation === 'die Fähre fährt'
  && newExpression.annotation.usageContext === 'Mock answer'
  && !('status' in newExpression.annotation) && !('dueAt' in newExpression.annotation)
  && !('repetitions' in newExpression.annotation),
  'a new expression saves translation + source context, never status or SRS fields');
let capturedSave;
const savedExpression = saveExpressionToVocabulary({
  vocabulary: expressionVocab, word: '  the   ferry leaves ', language: 'en',
  translation: 'die Fähre fährt', sourceContext: 'Mock answer',
  saveWord: (word, language, annotation, options) => { capturedSave = { word, language, annotation, options }; },
});
assert(savedExpression.word === 'the ferry leaves' && !savedExpression.existing
  && capturedSave.word === 'the ferry leaves' && capturedSave.language === 'en'
  && capturedSave.options?.trackActivity === false,
  'saving cleans the word, keeps its language and earns no XP/activity');
assert(findExpression(expressionVocab, '**harbor**', 'en')?.word === 'harbor',
  'duplicate lookup normalizes exactly like the save (markdown cleaned before keying)');
let cleanedEmptyRejected = false;
try {
  saveExpressionToVocabulary({
    vocabulary: expressionVocab, word: '** **', language: 'en',
    translation: 'empty', sourceContext: 'x', saveWord: () => { cleanedEmptyRejected = 'saved'; },
  });
} catch { cleanedEmptyRejected = true; }
assert(cleanedEmptyRejected === true, 'a word that cleans to empty is rejected, never saved');

console.log('ALL AI ASSERTIONS PASSED ✅');

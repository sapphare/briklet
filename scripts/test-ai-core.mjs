/** bai13-core: shared AI contracts — readiness (§12), lifecycle (§13),
    streaming (§17) and privacy (§26). Mocked providers only. */
import { assert } from './test-helpers.mjs';
import { mock } from 'node:test';
import { chatComplete, chatCompleteStream, AiClientError, resetAiStateForTests } from '../src/lib/ai/aiClient.ts';
import {
  deriveAiReadiness,
  checkAiReadiness,
  readAiReadiness,
  recordAiKeyCheck,
  reportAiError,
  clearAiError,
  cachedProbe,
  invalidateAiReadiness,
  resetAiReadinessForTests,
  subscribeAiReadiness,
  aiSettingsIdentityKey,
  evaluateRecheckSettlement,
  runGuardedRecheck,
} from '../src/lib/ai/readiness.ts';
import { createAiRequestTracker } from '../src/lib/ai/requestLifecycle.ts';
import { redactSecrets, containsSecret, safeErrorText, scrubDiagnostics } from '../src/lib/ai/privacy.ts';
import {
  aiKeyVersion,
  deleteAiKey,
  getAiKeyPresence,
  resetAiKeyStateForTests,
  setAiKey,
} from '../src/lib/ai/secureKey.ts';

const encoder = new TextEncoder();
const settings = { enabled: true, mode: 'own-key', provider: 'openrouter', openRouterModel: 'test-model', anthropicModel: 'test-anthropic' };
const anthropicSettings = { ...settings, provider: 'anthropic' };

// --- §12 readiness derivation: policy first, then evidence --------------
{
  const disabled = deriveAiReadiness({ settings: { ...settings, enabled: false }, keyPresent: true, check: { ok: true } });
  assert(disabled.code === 'ai-disabled' && disabled.canRequest === false, 'disabled outranks a valid key');

  const managed = deriveAiReadiness({ settings: { ...settings, mode: 'managed' }, keyPresent: true });
  assert(managed.code === 'not-configured' && managed.canRequest === false, 'managed mode is never claimed ready');

  const missing = deriveAiReadiness({ settings, keyPresent: false });
  assert(missing.code === 'key-missing' && missing.canRequest === false, 'no key means key-missing');

  const unverified = deriveAiReadiness({ settings, keyPresent: true });
  assert(unverified.code === 'key-unverified' && unverified.canRequest === true && unverified.verification === 'none', 'stored key is unverified, still requestable');

  const checking = deriveAiReadiness({ settings, keyPresent: true, checking: true });
  assert(checking.code === 'checking' && checking.canRequest === true, 'checking is transient, not a block');

  const ready = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, checkedAt: 123 });
  assert(ready.code === 'ready' && ready.verification === 'key' && ready.checkedAt === 123, 'verified key is ready with a timestamp');

  const rejected = deriveAiReadiness({ settings, keyPresent: true, check: { ok: false, code: 'unauthorized' } });
  assert(rejected.code === 'invalid-key' && rejected.canRequest === false, '401 is an invalid key');

  const forbidden = deriveAiReadiness({ settings, keyPresent: true, check: { ok: false, code: 'forbidden' } });
  assert(forbidden.code === 'key-forbidden' && forbidden.canRequest === false, '403 is not reported as an invalid key');

  const offlineCheck = deriveAiReadiness({ settings, keyPresent: true, check: { ok: false, code: 'offline' } });
  assert(offlineCheck.code === 'offline' && offlineCheck.canRequest === true, 'offline key check is retryable');

  const throttled = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'rate-limited' });
  assert(throttled.code === 'rate-limited' && throttled.canRequest === true && throttled.verification === 'key', 'fresh rate limit outranks a stale ok and keeps verification');

  // AI-04: the warning stays visible, but the learner is never locked out
  // of retrying after topping up credits or the model recovering.
  const modelGone = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'model-unavailable' });
  assert(modelGone.code === 'model-unavailable' && modelGone.canRequest === true && modelGone.errorCode === 'model-unavailable', '404 model surfaces as model-unavailable, still requestable');

  const noCredits = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'credits' });
  assert(noCredits.code === 'credits' && noCredits.canRequest === true, '402 surfaces as credits, still requestable');

  // Hard blocks stay hard blocks (AI-04 keeps these canRequest:false).
  const badKey = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'unauthorized' });
  assert(badKey.code === 'invalid-key' && badKey.canRequest === false, '401 stays a hard block');
  const forbiddenKey = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'forbidden' });
  assert(forbiddenKey.code === 'key-forbidden' && forbiddenKey.canRequest === false, '403 stays a hard block');

  const cancelled = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: 'cancelled' });
  assert(cancelled.code === 'ready', 'a user cancellation is not provider evidence');
}

// --- §12 session cache: record/report/invalidate --------------------------
{
  resetAiReadinessForTests();
  recordAiKeyCheck(settings, { ok: true }, 500);
  assert(cachedProbe(settings).check?.ok === true && cachedProbe(settings).checkedAt === 500, 'key check is cached for the session');
  assert(reportAiError(settings, new AiClientError('credits')) === 'credits', 'AiClientError code is recorded');
  assert(cachedProbe(settings).lastError === 'credits', 'last error is cached');
  assert(reportAiError(settings, new AiClientError('cancelled')) === null, 'cancellation is not recorded as an error');
  assert(cachedProbe(settings).lastError === 'credits', 'cancellation leaves the previous error alone');
  recordAiKeyCheck(settings, { ok: true }, 900);
  assert(cachedProbe(settings).lastError === 'credits', 'a successful key check does not erase a real request failure');
  clearAiError(settings);
  assert(cachedProbe(settings).lastError === null, 'a successful generation clears the error');
  invalidateAiReadiness();
  assert(cachedProbe(settings).check === null, 'invalidate drops cached verdicts');

  // Provider/model are part of the identity: a verdict never leaks sideways.
  recordAiKeyCheck(settings, { ok: true });
  recordAiKeyCheck(anthropicSettings, { ok: false, code: 'unauthorized' });
  assert(cachedProbe(settings).check?.ok === true, 'OpenRouter verdict kept');
  assert(cachedProbe(anthropicSettings).check?.ok === false, 'Anthropic verdict kept separately');
  invalidateAiReadiness({ provider: 'openrouter' });
  assert(cachedProbe(settings).check === null, 'scoped invalidate drops only its provider');
  assert(cachedProbe(anthropicSettings).check?.ok === false, 'scoped invalidate keeps the other provider');
  resetAiReadinessForTests();
}

// --- AI-04 recovery + PRIV-04 live subscription ---------------------------
{
  resetAiReadinessForTests();
  let fires = 0;
  const unsubscribe = subscribeAiReadiness(() => { fires++; });

  recordAiKeyCheck(settings, { ok: true });
  assert(fires === 1, 'recordAiKeyCheck notifies subscribers');
  assert(reportAiError(settings, new AiClientError('credits')) === 'credits' && fires === 2, 'reportAiError notifies subscribers');
  let recovered = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: cachedProbe(settings).lastError });
  assert(recovered.code === 'credits' && recovered.canRequest === true, 'credits warning shows with retry allowed');
  // A key check alone must not clear credits (KEY_CHECK_CLEARS unchanged).
  recordAiKeyCheck(settings, { ok: true });
  assert(cachedProbe(settings).lastError === 'credits' && fires === 3, 'successful key check keeps credits, still notifies');
  clearAiError(settings);
  assert(fires === 4 && cachedProbe(settings).lastError === null, 'clearAiError clears credits and notifies');
  recovered = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: cachedProbe(settings).lastError });
  assert(recovered.code === 'ready', 'credits recovery returns to ready after clearAiError');

  assert(reportAiError(settings, new AiClientError('model-unavailable')) === 'model-unavailable' && fires === 5, 'model-unavailable is recorded and notified');
  recordAiKeyCheck(settings, { ok: true });
  assert(cachedProbe(settings).lastError === 'model-unavailable', 'successful key check keeps model-unavailable');
  clearAiError(settings);
  assert(cachedProbe(settings).lastError === null, 'clearAiError clears model-unavailable');
  recovered = deriveAiReadiness({ settings, keyPresent: true, check: { ok: true }, lastError: cachedProbe(settings).lastError });
  assert(recovered.code === 'ready', 'model-unavailable recovery returns to ready after clearAiError');

  invalidateAiReadiness({ provider: 'openrouter' });
  assert(fires >= 7, 'scoped invalidate notifies subscribers');
  const afterScoped = fires;
  invalidateAiReadiness();
  assert(fires === afterScoped + 1, 'unscoped invalidate notifies subscribers');

  // A throwing listener must not break the reporter or other listeners.
  const unsubscribeBad = subscribeAiReadiness(() => { throw new Error('broken surface'); });
  assert(reportAiError(settings, new AiClientError('credits')) === 'credits', 'throwing listener does not break reportAiError');
  unsubscribeBad();

  unsubscribe();
  const settled = fires;
  clearAiError(settings);
  assert(fires === settled, 'unsubscribed listener no longer fires');
  resetAiReadinessForTests();
}

// --- §12 probe: zero network when policy blocks, one call otherwise ------
{
  resetAiReadinessForTests();
  let calls = 0;
  const counted = async () => { calls++; return { ok: true, status: 200, json: async () => ({}) }; };
  const deps = { keyPresent: true, readKey: async () => 'test-key' };

  const disabled = await checkAiReadiness({ ...settings, enabled: false }, counted, deps);
  assert(disabled.code === 'ai-disabled' && calls === 0, 'disabled probe makes zero requests');

  const noKey = await checkAiReadiness(settings, counted, { keyPresent: false });
  assert(noKey.code === 'key-missing' && calls === 0, 'missing key probe makes zero requests');

  const ok = await checkAiReadiness(settings, counted, deps);
  assert(ok.code === 'ready' && ok.verification === 'key' && calls === 1, 'explicit probe verifies once and reports ready');

  resetAiReadinessForTests();
  const rejected = await checkAiReadiness(settings, async () => ({ ok: false, status: 401, json: async () => ({}) }), deps);
  assert(rejected.code === 'invalid-key' && rejected.canRequest === false, 'probe maps 401 to invalid-key');
  assert(cachedProbe(settings).check?.code === 'unauthorized', 'failed probe is cached too');

  // Single-flight: two mounted dialogs must not start two key checks.
  resetAiReadinessForTests();
  let probes = 0;
  const slow = async () => {
    probes++;
    await new Promise(resolve => setTimeout(resolve, 5));
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = slow;
  try {
    const [a, b] = await Promise.all([
      checkAiReadiness(settings, undefined, deps),
      checkAiReadiness(settings, undefined, deps),
    ]);
    assert(a.code === 'ready' && b.code === 'ready', 'both callers see the probe result');
    assert(probes === 1, 'concurrent probes share one credential check');
  } finally {
    globalThis.fetch = originalFetch;
    resetAiReadinessForTests();
  }

  // Anthropic probe hits /models, not the OpenRouter endpoint.
  let probedUrl = '';
  await checkAiReadiness(anthropicSettings, async url => {
    probedUrl = String(url);
    return { ok: true, status: 200, json: async () => ({}) };
  }, deps);
  assert(probedUrl === 'https://api.anthropic.com/v1/models?limit=1', 'Anthropic readiness probe uses the models endpoint');

  // A storage failure is "no key", not a crash.
  resetAiReadinessForTests();
  const storageBroken = await readAiReadiness(settings);
  assert(storageBroken.code === 'key-missing', 'unreadable key store degrades to key-missing');
}

// --- §13 lifecycle tracker -------------------------------------------------
{
  const phases = [];
  const tracker = createAiRequestTracker(s => phases.push(`${s.phase}:${s.id}`));
  const first = tracker.start();
  assert(first && first.id === 1, 'first request claims id 1');
  assert(tracker.start() === null, 'a second click cannot start a duplicate request');
  assert(tracker.isCurrent(1) === true, 'current request is current');
  assert(tracker.settle(999, 'done') === false, 'stale id cannot settle');
  assert(tracker.isCurrent(1) === true, 'stale settle does not clear the live request');
  assert(tracker.settle(1, 'done') === true, 'current request settles');
  assert(tracker.isCurrent(1) === false, 'settled request is no longer current');
  assert(tracker.snapshot().phase === 'done' && tracker.snapshot().id === 1, 'snapshot reports done');

  const cancelled = tracker.start();
  assert(cancelled && cancelled.id === 2, 'a new request gets a fresh id');
  tracker.cancel();
  assert(cancelled.controller.signal.aborted === true, 'cancel aborts the controller');
  assert(tracker.settle(2, 'done') === false, 'a cancelled request cannot be settled as done');
  assert(tracker.snapshot().phase === 'cancelled', 'snapshot reports cancelled');
  assert(tracker.start()?.id === 3, 'a retry after cancel starts immediately');
  assert(phases.join(',') === 'running:1,done:1,running:2,cancelled:2,running:3', 'phase sequence is exact');
}

// --- §17 streaming: SSE deltas, length, fallback, partial cancel ----------
const sseResponse = chunks => ({
  ok: true,
  status: 200,
  headers: { get: name => (name === 'content-type' ? 'text/event-stream' : null) },
  body: new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }),
});
const openRouterSSE = [
  'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
  'data: [DONE]\n\n',
];
const baseStream = extra => ({ settings, apiKey: 'test', fetchImpl: async () => sseResponse(openRouterSSE), ...extra });

{
  resetAiStateForTests();
  const deltas = [];
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], baseStream({ onDelta: c => deltas.push(c) }));
  assert(deltas.join('') === 'Hello' && result.text === 'Hello', 'SSE deltas reach onDelta and the result');
  assert(result.interrupted === false && result.finishReason === 'stop', 'clean stop is not interrupted');
}
{
  resetAiStateForTests();
  const deltas = [];
  const body = openRouterSSE.slice(0, 2).concat(['data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n']);
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test', onDelta: c => deltas.push(c), fetchImpl: async () => sseResponse(body),
  });
  assert(result.finishReason === 'length' && result.interrupted === true && result.text === 'Hello', 'output cap is flagged as interrupted, text kept');
}
{
  // Anthropic frames: text_delta + message_delta stop_reason.
  resetAiStateForTests();
  const body = [
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Bon"}}\n\n',
    'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"jour"}}\n\n',
    'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
    'event: message_stop\ndata: {"type":"message_stop"}\n\n',
  ];
  const deltas = [];
  const result = await chatCompleteStream([{ role: 'user', content: 'Salut' }], {
    settings: anthropicSettings, apiKey: 'test', onDelta: c => deltas.push(c), fetchImpl: async () => sseResponse(body),
  });
  assert(result.text === 'Bonjour' && result.finishReason === 'stop' && deltas.length === 2, 'Anthropic deltas parse');
}
{
  // Provider answers with plain JSON: one-shot fallback, no second request.
  resetAiStateForTests();
  let calls = 0;
  const deltas = [];
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test', onDelta: c => deltas.push(c),
    fetchImpl: async () => {
      calls++;
      return { ok: true, status: 200, headers: { get: name => (name === 'content-type' ? 'application/json' : null) }, json: async () => ({ choices: [{ message: { content: ' Whole ' } }] }) };
    },
  });
  assert(calls === 1 && result.text === 'Whole' && deltas.join('') === 'Whole', 'non-SSE 200 is parsed once');
}
{
  // A provider that rejects stream:true falls back to one ordinary request.
  resetAiStateForTests();
  let calls = 0;
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test',
    fetchImpl: async (_url, init) => {
      calls++;
      if (JSON.parse(init.body).stream) {
        return { ok: false, status: 400, json: async () => ({ error: { message: 'stream is not supported by this model' } }) };
      }
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Fallback answer' } }] }) };
    },
  });
  assert(calls === 2 && result.text === 'Fallback answer' && result.interrupted === false, 'rejected stream falls back to non-streaming');
}
{
  // 429 before any token keeps the existing one-retry budget.
  resetAiStateForTests();
  let calls = 0;
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test',
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return { ok: false, status: 429, headers: { get: name => (name === 'retry-after' ? '0' : null) }, json: async () => ({}) };
      return sseResponse(openRouterSSE);
    },
  });
  assert(calls === 2 && result.text === 'Hello', 'streaming 429 retries once before any token');
}
{
  // A 400 unrelated to streaming must not be retried.
  resetAiStateForTests();
  let calls = 0;
  try {
    await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
      settings, apiKey: 'test',
      fetchImpl: async () => { calls++; return { ok: false, status: 400, json: async () => ({ error: { message: 'bad model id' } }) }; },
    });
    assert(false, 'bad request rejects');
  } catch (error) {
    assert(error instanceof AiClientError && error.code === 'bad-request', 'non-stream 400 is bad-request');
  }
  assert(calls === 1, 'unrelated 400 is not retried');
}
{
  // Cancel after one token: partial text is returned, not thrown away.
  resetAiStateForTests();
  const controller = new AbortController();
  const deltas = [];
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test', signal: controller.signal,
    onDelta: chunk => { deltas.push(chunk); controller.abort(); },
    fetchImpl: async (_url, init) => ({
      ok: true,
      status: 200,
      headers: { get: name => (name === 'content-type' ? 'text/event-stream' : null) },
      body: {
        getReader: () => {
          let reads = 0;
          return {
            read: () => {
              reads++;
              if (reads === 1) return Promise.resolve({ done: false, value: encoder.encode(openRouterSSE[0]) });
              if (init.signal.aborted) return Promise.reject(new Error('aborted'));
              return new Promise((_resolve, reject) => {
                init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
              });
            },
            cancel: async () => {},
          };
        },
      },
    }),
  });
  assert(result.text === 'Hel' && result.interrupted === true && result.finishReason === 'cancelled', 'cancel keeps the partial answer');
  assert(deltas.join('') === 'Hel', 'the visible prefix is exactly what was delivered');
}
{
  // A pre-aborted request never reaches the network.
  resetAiStateForTests();
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  try {
    await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
      settings, apiKey: 'test', signal: controller.signal,
      fetchImpl: async () => { calls++; return sseResponse(openRouterSSE); },
    });
    assert(false, 'pre-aborted stream rejects');
  } catch (error) {
    assert(error.code === 'cancelled', 'pre-aborted stream is cancelled');
  }
  assert(calls === 0, 'pre-aborted stream makes zero requests');
}
{
  // A mid-stream provider error keeps the text that already arrived.
  resetAiStateForTests();
  const body = [
    'data: {"choices":[{"delta":{"content":"Half"}}]}\n\n',
    'data: {"error":{"message":"provider overloaded","code":429,"metadata":{"provider_name":"SomeProvider"}}}\n\n',
  ];
  const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test', fetchImpl: async () => sseResponse(body),
  });
  assert(result.text === 'Half' && result.interrupted === true && result.errorCode === 'provider-busy', 'mid-stream error keeps partial text with its code');
}
{
  // Unauthorized before any token is still a thrown, actionable error.
  resetAiStateForTests();
  try {
    await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
      settings, apiKey: 'test', fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }),
    });
    assert(false, '401 rejects');
  } catch (error) {
    assert(error.code === 'unauthorized', 'pre-token 401 is unauthorized');
  }
}
{
  // Streaming gates match chatComplete: disabled makes no request.
  resetAiStateForTests();
  let calls = 0;
  try {
    await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
      settings: { ...settings, enabled: false }, apiKey: 'test',
      fetchImpl: async () => { calls++; return sseResponse(openRouterSSE); },
    });
    assert(false, 'disabled rejects');
  } catch (error) {
    assert(error.code === 'disabled', 'disabled stream rejects');
  }
  assert(calls === 0, 'disabled stream makes zero requests');
}

// --- §26 privacy ----------------------------------------------------------
{
  const key = `sk-or-v1-${'a'.repeat(32)}`;
  assert(redactSecrets(`key ${key} here`) === 'key [redacted] here', 'OpenRouter key is redacted');
  assert(redactSecrets(`Authorization: Bearer ${'b'.repeat(24)}`) === 'Authorization: [redacted]', 'Bearer token is redacted');
  assert(redactSecrets('sk-ant-api03-' + 'c'.repeat(24)).includes('[redacted]'), 'Anthropic key is redacted');
  assert(redactSecrets('This is a risk-free sentence.') === 'This is a risk-free sentence.', 'ordinary prose is untouched');
  assert(containsSecret(key) === true && containsSecret('plain message') === false, 'detection agrees with redaction');
  assert(containsSecret('plain message') === false, 'detection is repeatable (regex state reset)');
  assert(redactSecrets(key) === '[redacted]' && !containsSecret(redactSecrets(key)), 'redacted output is clean');
  const hidden = safeErrorText(new Error(`request failed with ${key}`));
  assert(hidden.includes('[redacted]') && !hidden.includes(key), 'error text never carries a key');
  assert(!safeErrorText(new AiClientError('offline')).includes('    at '), 'error text has no stack');
  assert(scrubDiagnostics(`diag ${key}`) === 'diag [redacted]', 'diagnostics are scrubbed');
  assert(scrubDiagnostics('clean diagnostic') === 'clean diagnostic', 'clean diagnostics pass through');
}

// --- non-streaming path is untouched by the streaming addition -----------
{
  resetAiStateForTests();
  let calls = 0;
  const answer = await chatComplete([{ role: 'user', content: 'Hi' }], {
    settings, apiKey: 'test',
    fetchImpl: async () => { calls++; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: ' Hi ' } }] }) }; },
  });
  assert(answer === 'Hi' && calls === 1, 'chatComplete still returns trimmed text');
}

// --- F6: a probe that resolves after the key changed records nothing ------
{
  resetAiReadinessForTests();
  let generation = 0;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const probe = checkAiReadiness(settings, async () => {
    await gate;
    return { ok: true, status: 200, json: async () => ({}) };
  }, { keyPresent: true, readKey: async () => 'old-key', keyVersion: () => generation });
  // The learner replaces the key while the old key's check is still running.
  generation = 1;
  release();
  const stale = await probe;
  assert(stale.code === 'key-unverified' && stale.verification === 'none', 'stale probe never claims key verification');
  assert(stale.checkedAt === null, 'stale probe reports no check time');
  assert(cachedProbe(settings).check === null, 'stale verdict is not stored for the new key generation');

  // PRIV-04: key DELETED mid-probe (first read ok, generation bumps, the
  // re-read sees nothing) must report key-missing, not assume a key remains.
  resetAiReadinessForTests();
  let deleteGeneration = 0;
  let releaseDelete;
  const deleteGate = new Promise(resolve => { releaseDelete = resolve; });
  let deleteReads = 0;
  const deletedProbe = checkAiReadiness(settings, async () => {
    await deleteGate;
    return { ok: true, status: 200, json: async () => ({}) };
  }, {
    keyPresent: true,
    readKey: async () => { deleteReads++; return deleteReads === 1 ? 'old-key' : null; },
    keyVersion: () => deleteGeneration,
  });
  deleteGeneration = 1;
  releaseDelete();
  const deleted = await deletedProbe;
  assert(deleted.code === 'key-missing' && deleted.keyPresent === false && deleted.canRequest === false, 'key deleted mid-probe returns key-missing, never a stale ready');
  assert(cachedProbe(settings).check === null, 'deleted-key probe stores no verdict');

  // Control: the same probe with no key change records normally.
  resetAiReadinessForTests();
  let stable = 0;
  const fresh = await checkAiReadiness(settings, async () => ({ ok: true, status: 200, json: async () => ({}) }), {
    keyPresent: true, readKey: async () => 'key', keyVersion: () => stable,
  });
  assert(fresh.code === 'ready' && cachedProbe(settings).check?.ok === true, 'unchanged generation records the verdict');

  // Direct callers can pass the generation they captured; a stale one is refused.
  resetAiReadinessForTests();
  assert(recordAiKeyCheck(settings, { ok: true }, 1, aiKeyVersion('openrouter')) === true, 'current generation records');
  assert(recordAiKeyCheck(settings, { ok: false, code: 'unauthorized' }, 2, aiKeyVersion('openrouter') + 1) === false, 'stale generation is refused');
  assert(cachedProbe(settings).check?.ok === true, 'refused verdict did not overwrite the cache');
  resetAiReadinessForTests();
}

// --- F7: a failed delete leaves presence and generation untouched --------
{
  resetAiKeyStateForTests();
  const hadBridge = 'pywebview' in globalThis;
  const originalBridge = globalThis.pywebview;
  let deletes = 0;
  globalThis.pywebview = {
    api: {
      get_ai_key: async () => 'stored-key',
      set_ai_key: async () => {},
      delete_ai_key: async () => { deletes++; throw new Error('store locked'); },
    },
  };
  try {
    try {
      await deleteAiKey('openrouter');
      assert(false, 'failed delete rejects');
    } catch { /* expected */ }
    assert(deletes === 1, 'delete attempted once');
    assert(aiKeyVersion('openrouter') === 0, 'failed delete does not bump the key generation');
    assert(await getAiKeyPresence('openrouter') === true, 'failed delete keeps presence true');

    // Successful delete: presence clears and the generation moves.
    globalThis.pywebview.api.delete_ai_key = async () => { deletes++; };
    await deleteAiKey('openrouter');
    assert(deletes === 2, 'successful delete ran');
    assert(aiKeyVersion('openrouter') === 1, 'successful delete bumps the key generation');
    assert(await getAiKeyPresence('openrouter') === false, 'successful delete clears presence');
  } finally {
    if (hadBridge) globalThis.pywebview = originalBridge;
    else delete globalThis.pywebview;
    resetAiKeyStateForTests();
  }
}

// --- F8: stream fallback costs one local token, not two -------------------
{
  // Freeze Date so the token bucket refills nothing while we drain it.
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    resetAiStateForTests();
    const echo = async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }) });
    for (let i = 0; i < 19; i++) {
      await chatComplete([{ role: 'user', content: `call ${i}` }], { settings, apiKey: 'test', fetchImpl: echo });
    }
    // One local token left: the stream attempt takes it, the fallback must not.
    let calls = 0;
    const result = await chatCompleteStream([{ role: 'user', content: 'Hi' }], {
      settings, apiKey: 'test',
      fetchImpl: async (_url, init) => {
        calls++;
        if (JSON.parse(init.body).stream) {
          return { ok: false, status: 400, json: async () => ({ error: { message: 'stream is not supported' } }) };
        }
        return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'fallback answer' } }] }) };
      },
    });
    assert(result.text === 'fallback answer' && calls === 2, 'fallback succeeds on the last local token');
  } finally {
    mock.timers.reset();
    resetAiStateForTests();
  }
}

// --- P2-3: guarded recheck races (the hook's exact settlement logic) ------
{
  // Pure predicate + identity key sanity.
  assert(aiSettingsIdentityKey(settings) === aiSettingsIdentityKey({ ...settings }), 'identity key is stable for equal settings');
  assert(aiSettingsIdentityKey(settings) !== aiSettingsIdentityKey({ ...settings, openRouterModel: 'other' }), 'model change changes identity');
  assert(aiSettingsIdentityKey(settings) !== aiSettingsIdentityKey({ ...settings, provider: 'anthropic' }), 'provider change changes identity');
  assert(aiSettingsIdentityKey(settings) === aiSettingsIdentityKey({ ...settings, translationTarget: 'ru' }), 'translation target is not part of recheck identity');
  assert(evaluateRecheckSettlement({ seq: 1, activeSeq: 1, capturedIdentity: 'a', currentIdentity: 'a', mounted: true }).commitReadiness === true, 'active+same identity+mounted commits');
  assert(evaluateRecheckSettlement({ seq: 1, activeSeq: 2, capturedIdentity: 'a', currentIdentity: 'a', mounted: true }).clearChecking === false, 'superseded seq never clears checking');
  assert(evaluateRecheckSettlement({ seq: 1, activeSeq: 1, capturedIdentity: 'a', currentIdentity: 'b', mounted: true }).clearChecking === true, 'identity change still settles checking');
  assert(evaluateRecheckSettlement({ seq: 1, activeSeq: 1, capturedIdentity: 'a', currentIdentity: 'a', mounted: false }).commitReadiness === false, 'unmounted never commits');

  const deferred = () => {
    let resolve;
    const promise = new Promise(r => { resolve = r; });
    return { promise, resolve };
  };
  const verdict = (code, extra = {}) => deriveAiReadiness({ settings, keyPresent: true, ...extra, lastError: null, check: code === 'ready' ? { ok: true } : null });

  // (a) Overlapping out-of-order probes: older resolves after newer.
  {
    const seqRef = { current: 0 };
    let current = settings;
    let mounted = true;
    const commits = [];
    const checkingCalls = [];
    const older = deferred();
    const newer = deferred();
    let probeCalls = 0;
    const deps = {
      seqRef,
      captureSettings: () => current,
      currentSettings: () => current,
      isMounted: () => mounted,
      probe: () => (++probeCalls === 1 ? older.promise : newer.promise),
      onCommit: next => commits.push(next.code),
      onCheckingChange: value => checkingCalls.push(value),
    };
    const olderRun = runGuardedRecheck(deps);
    const newerRun = runGuardedRecheck(deps);
    newer.resolve(verdict('ready'));
    const newerResult = await newerRun;
    assert(newerResult.code === 'ready' && commits.join(',') === 'ready', 'newer recheck commits its verdict');
    assert(checkingCalls.join(',') === 'true,true,false', 'newer recheck clears checking');
    older.resolve(verdict('key-unverified'));
    await olderRun;
    assert(commits.join(',') === 'ready', 'older late verdict is discarded, readiness untouched');
    assert(checkingCalls.join(',') === 'true,true,false', 'older late verdict does not clear checking again');
  }

  // (b) Settings identity change mid-flight: verdict discarded, checking settles.
  {
    const seqRef = { current: 0 };
    let current = settings;
    const commits = [];
    const checkingCalls = [];
    const gate = deferred();
    const run = runGuardedRecheck({
      seqRef,
      captureSettings: () => current,
      currentSettings: () => current,
      isMounted: () => true,
      probe: () => gate.promise,
      onCommit: next => commits.push(next.code),
      onCheckingChange: value => checkingCalls.push(value),
    });
    current = { ...settings, openRouterModel: 'switched-model' };
    gate.resolve(verdict('ready'));
    await run;
    assert(commits.length === 0, 'identity-changed verdict is discarded');
    assert(checkingCalls.join(',') === 'true,false', 'checking still settles false after identity change');
  }

  // (c) Unmount mid-flight: neither readiness nor checking is mutated.
  {
    const seqRef = { current: 0 };
    let mounted = true;
    const commits = [];
    const checkingCalls = [];
    const gate = deferred();
    const run = runGuardedRecheck({
      seqRef,
      captureSettings: () => settings,
      currentSettings: () => settings,
      isMounted: () => mounted,
      probe: () => gate.promise,
      onCommit: next => commits.push(next.code),
      onCheckingChange: value => checkingCalls.push(value),
    });
    mounted = false;
    gate.resolve(verdict('ready'));
    await run;
    assert(commits.length === 0, 'unmounted recheck never commits readiness');
    assert(checkingCalls.join(',') === 'true', 'unmounted recheck never mutates checking after start');
  }
}

// --- P2-3(d)/P2-1: key save/removal notifies readiness live ----------------
{
  resetAiKeyStateForTests();
  resetAiReadinessForTests();
  const hadBridge = 'pywebview' in globalThis;
  const originalBridge = globalThis.pywebview;
  let stored = null;
  let failDelete = false;
  globalThis.pywebview = {
    api: {
      get_ai_key: async () => stored,
      set_ai_key: async (_provider, key) => { stored = key; },
      delete_ai_key: async () => {
        if (failDelete) throw new Error('store locked');
        stored = null;
      },
    },
  };
  let fires = 0;
  const unsubscribe = subscribeAiReadiness(() => { fires++; });
  try {
    await setAiKey('openrouter', 'sk-or-v1-fake-key-1234567890');
    assert(fires >= 1, 'setAiKey notifies readiness subscribers via the module wiring');
    let live = await readAiReadiness(settings);
    assert(live.code === 'key-unverified' && live.canRequest === true, 'readAiReadiness sees the saved key live');

    const afterSave = fires;
    await deleteAiKey('openrouter');
    assert(fires > afterSave, 'deleteAiKey notifies readiness subscribers');
    live = await readAiReadiness(settings);
    assert(live.code === 'key-missing' && live.keyPresent === false && live.canRequest === false, 'readAiReadiness reflects removal live (no stale composer state)');

    await setAiKey('openrouter', 'sk-or-v1-fake-key-1234567890');
    live = await readAiReadiness(settings);
    assert(live.code === 'key-unverified' && live.canRequest === true, 're-saving the key restores requestable readiness live');

    failDelete = true;
    const afterResave = fires;
    try {
      await deleteAiKey('openrouter');
      assert(false, 'failed delete rejects');
    } catch { /* expected */ }
    assert(fires === afterResave, 'failed delete emits zero readiness notifications');
    live = await readAiReadiness(settings);
    assert(live.code === 'key-unverified' && live.canRequest === true, 'failed delete keeps the stored key readable');
  } finally {
    unsubscribe();
    if (hadBridge) globalThis.pywebview = originalBridge;
    else delete globalThis.pywebview;
    resetAiKeyStateForTests();
    resetAiReadinessForTests();
  }
}

console.log('AI core contracts (readiness, lifecycle, streaming, privacy) passed');

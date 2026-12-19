/** Privacy helpers shared by the AI lanes (§26). One place decides what a
    secret looks like, so a diagnostic string, error toast or log line cannot
    ship one by accident.

    Scope: these helpers scrub *free text*. Credentials are still only read by
    secureKey.ts and only placed in provider headers — never in a prompt, a
    cache key, a stored state, or an error message. */

const SECRET_PATTERNS: RegExp[] = [
  // OpenRouter / OpenAI-style keys.
  /\bsk-or-v1-[A-Za-z0-9_-]{16,}\b/g,
  // Anthropic keys.
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  // Any remaining sk-... key.
  /\bsk-[A-Za-z0-9_-]{20,}\b/g,
  // Authorization / x-api-key headers pasted into a message.
  /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\b(?:x-api-key|api[_-]?key|authorization)["']?\s*[:=]\s*["']?[A-Za-z0-9._~+/=-]{12,}/gi,
];

/** Replaces anything shaped like a credential with `[redacted]`. Idempotent and
    safe on ordinary prose (a word like "risk-free" is not a key). */
export function redactSecrets(text: string): string {
  if (!text) return text;
  let out = text;
  for (const pattern of SECRET_PATTERNS) {
    out = out.replace(pattern, '[redacted]');
  }
  return out;
}

/** True when the text still looks like it carries a credential. Used by tests
    and by diagnostics before a payload is written anywhere. */
export function containsSecret(text: string): boolean {
  if (!text) return false;
  return SECRET_PATTERNS.some(pattern => {
    // Reset lastIndex: the patterns are global and shared.
    pattern.lastIndex = 0;
    const hit = pattern.test(text);
    pattern.lastIndex = 0;
    return hit;
  });
}

/** A user-safe one-liner for an unknown thrown value: the message with any
    credential-shaped text redacted, never a stack. When the message is empty,
    the error name is still more useful than nothing. */
export function safeErrorText(error: unknown): string {
  if (typeof error === 'string') return redactSecrets(error).slice(0, 300);
  if (error instanceof Error) {
    const message = (error.message ?? '').trim();
    const safe = message ? redactSecrets(message) : error.name;
    return safe.slice(0, 300);
  }
  return 'unknown-error';
}

/** Diagnostics/export gate: returns the payload unchanged when clean and a
    redacted copy when not, so callers cannot forget to scrub. */
export function scrubDiagnostics(text: string): string {
  return containsSecret(text) ? redactSecrets(text) : text;
}

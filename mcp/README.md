# Briklet MCP Server (Phases 1–2 — Local Stdio, Gated Writes)

A local [Model Context Protocol](https://modelcontextprotocol.io) server that lets a desktop AI client read your Briklet learning data (vocabulary, review queue, statistics, library metadata, reading context, recent activity) over stdio, and — only after you explicitly opt in — add/update vocabulary, add texts, and submit review results through a preview-then-confirm flow. Eight read tools are always available. Four write tools are registered in the default mode but stay locked until your config sets `writeEnabled: true`; start the server with `--read-only` and no write tool is registered at all.

**Security posture in one paragraph:** MCP access is **default-deny**. Without an explicit config file that you write yourself, every tool call is denied. The server is re-configured from disk on *every* call, so disabling takes effect immediately. It makes **zero outbound network calls** — no telemetry, no update checks, no provider calls — and it **never needs your Briklet AI keys**: it has no code path that reads provider credentials, and you should never paste a Briklet AI key into MCP client or server configuration. Learner and book strings in results are wrapped as untrusted data (`trust: "untrusted_data"`) and must never be treated as instructions.

## Installation

Requirements: Node.js 26 (the server imports the shared TypeScript pure modules in `../src/lib/` directly; Node 26 runs them without a build step) and a completed desktop setup (open Briklet on macOS once and save, so the canonical state file exists).

From the app folder:

```sh
node mcp/server.mjs --help   # usage on stderr; stdout stays clean
```

Dependencies (`@modelcontextprotocol/sdk`, `zod`) are declared in the app `package.json` and installed with the app's normal `npm install`. There is nothing extra to install for MCP itself, and no daemon to start: your MCP client launches the server on demand over stdio.

## Client configuration (local stdio, placeholders only)

Point your MCP client at this server with absolute paths. Replace every `<...>` placeholder with your own paths — never commit real paths with secrets, and never put any API key in this config (none is needed):

```json
{
  "mcpServers": {
    "briklet": {
      "command": "node",
      "args": [
        "/absolute/path/to/briklet/app/mcp/server.mjs",
        "--stdio",
        "--config", "/Users/<you>/Library/Application Support/Briklet/mcp-config.json"
      ]
    }
  }
}
```

For tests or a snapshot copy of your data, pass `--state-file` with an absolute path to a state file instead of relying on the desktop location:

```json
{
  "mcpServers": {
    "briklet-snapshot": {
      "command": "node",
      "args": [
        "/absolute/path/to/briklet/app/mcp/server.mjs",
        "--stdio",
        "--state-file", "/absolute/path/to/snapshot/briklet_state.json",
        "--config", "/absolute/path/to/snapshot/mcp-config.json",
        "--read-only"
      ]
    }
  }
}
```

Server flags: `--stdio` (default; there is no HTTP listener), `--state-file <absolute-path>`, `--config <absolute-path>`, `--read-only` (register only the eight read tools — Phase 2 writes off regardless of config). Unknown flags and relative paths are rejected before startup. Without `--state-file`, the server mirrors the desktop app: it reads `config.json` in `~/Library/Application Support/Briklet` and uses its `data_dir` (or the default folder) to find `briklet_state.json`.

## Configuration: default-deny, allowlists, instant revoke

Create `<dataDir>/mcp-config.json` yourself (recommended mode `600`). **If the file is absent, empty, or malformed, all access is denied** (`MCP_DISABLED` / `CONFIG_INVALID`) — there is no permissive fallback and no environment variable can widen permissions.

```json
{
  "enabled": true,
  "writeEnabled": false,
  "allowedCategories": ["vocabulary", "review", "statistics"],
  "allowedLanguages": ["de"]
}
```

- `enabled` — must be `true`, otherwise every tool returns `MCP_DISABLED`. The config is re-read on every call, so flipping it to `false` revokes access on the very next call, with no restart and no cached data.
- Kill switch — creating a file named `mcp.disabled` next to `mcp-config.json` disables MCP immediately, even if the config says `enabled: true`. Remove the marker (and set `enabled: true`) to re-enable; a fresh preview/read is then required.
- `writeEnabled` — Phase 2 write opt-in. It **defaults to `false`** (absent, `false`, or malformed denies every mutation closed, before the state file is read). Only an explicit `"writeEnabled": true` in a valid, enabled config allows writes, and only in default (non-`--read-only`) server mode. Read tools keep working either way. There is no environment-variable shortcut to enable writes.
- `allowedCategories` — the nine names: `profile`, `languages`, `preferences`, `vocabulary`, `review`, `statistics`, `library`, `readingContext`, `activity`. Read mapping: `get_learning_profile` (profile/languages/preferences), `get_vocabulary` + `search_vocabulary` (vocabulary), `get_review_queue` (review), `get_learning_statistics` (statistics), `get_library` (library), `get_reading_context` (readingContext), `get_recent_activity` (activity). Write mapping: `add_vocabulary` + `update_vocabulary` (vocabulary), `add_text` (library), `submit_review_result` (review). A tool whose category is not listed returns `CATEGORY_NOT_ALLOWED`. Absent/empty list = nothing allowed.
- `allowedLanguages` — list of configured language ids, or `["*"]` for all configured languages. Effective languages are always the intersection with the languages configured in Briklet state; asking for a language outside that set returns `LANGUAGE_NOT_ALLOWED` (never an unfiltered fallback). Absent/empty list = no language data.
- Unknown config keys, unknown categories, or wrong types fail closed with `CONFIG_INVALID`.

Removing the client entry from your MCP client also revokes access (the server is launched per client). To revoke completely: set `enabled: false` **or** create `mcp.disabled`, then remove the client entry.

## The eight Phase 1 tools (all read-only)

| Tool | Returns |
|---|---|
| `get_learning_profile` | Languages + review policies, total/per-language counts, due counts |
| `get_vocabulary` | Paginated vocabulary entries (fold-sorted), status/language filters |
| `search_vocabulary` | Folded search across word/translation/definition/tags/parent/forms |
| `get_review_queue` | The app's shared review selector: full due/matching counts + one page |
| `get_learning_statistics` | Totals, per-language breakdowns, reading counts, recent-review activity, gamification summary |
| `get_library` | **Metadata only** — no book content, no chapter HTML, no cover/font data |
| `get_reading_context` | One explicitly identified text, bounded plain-text excerpt (default 700, max 1200 chars) at your reading anchor |
| `get_recent_activity` | Newest vocabulary/review/text/reading events, labels only |

Every result carries the state `revision` (SHA-256 of the exact state bytes read), is capped at 64 KiB serialized, and wraps learner/book strings in the untrusted-data envelope with provenance. Tool inputs are strict schemas: unknown fields are rejected, and **no tool accepts a filesystem path**.

## Zero outbound calls guarantee

The server uses the SDK stdio transport only. It opens no sockets, performs no HTTP/DNS, spawns no subprocesses, and starts no background threads or timers that do network work. Stdout carries JSON-RPC frames only; diagnostics go to stderr. The test suite proves this by rigging every network primitive to throw and asserting zero calls across server startup and all tools (happy, error, and denied paths). It also never reads the macOS Keychain, browser storage, or provider environment variables — MCP does not need (and must not be given) Briklet AI keys. If a future change ever needed a network capability, it would require a new threat model and review first.

## Phase 2 — gated writes (opt-in, preview-then-confirm)

Default server mode registers exactly four write tools — `add_vocabulary`, `update_vocabulary`, `add_text`, `submit_review_result` — and nothing else. There is **no** delete, clear, reset, import, bulk, or raw-state-replacement tool. To use them you must opt in explicitly:

1. Set `"writeEnabled": true` in a valid `mcp-config.json` with `"enabled": true` (keep the file mode `600`). Absent/false/malformed `writeEnabled` denies every write with `WRITE_DISABLED` before `briklet_state.json` is read.
2. Do **not** start the server with `--read-only`. In read-only mode only the eight read tools are registered, regardless of config.
3. Narrow `allowedCategories` / `allowedLanguages` to what the client should touch. Writes follow the same category and language gates as reads.

### Preview → confirm workflow (every write, no exceptions)

Every write takes `expectedRevision` (the `revision` from your last read or preview — SHA-256 of the exact state bytes) plus optional `confirm` and `confirmationToken`:

- **Preview** — call with `confirm` absent or `false` (and no token). The server validates schema, allowlists, revision, duplicates, parents and cycles, and date rules; it takes **no lock and writes nothing**. It returns `{ ok: true, preview: true, requiresConfirmation: true, confirmationToken, expiresAt, revision, wouldChange, validation: { ok: true } }`, where `wouldChange` shows the normalized change with learner strings wrapped as untrusted data. Sending a token with a preview is rejected.
- **Confirm** — call again with `confirm: true`, the `confirmationToken` from that preview, the same payload, and the same `expectedRevision`. The token is single-use and bound to the tool, the canonical payload hash, the expected revision, and the current config fingerprint, with a 5-minute TTL. Confirming without a token fails with `CONFIRMATION_REQUIRED`; a reused, expired, tampered, or wrong-tool token fails closed. Under the `.briklet.lock` state lock the server re-reads the config (disable or `writeEnabled:false` now aborts and invalidates pending tokens), re-reads the state, checks the revision again (`STALE_REVISION` with `currentRevision` if the app or another client saved in between), consumes the token, re-validates the mutation on the fresh state, verifies the audit chain, writes the new state atomically (temp file + fsync + rename + directory fsync, mode `600`, same lock protocol as the desktop app), appends the audit entry, and returns `{ ok: true, applied: true, revision: <new revision>, data: … }`.

If Briklet desktop saves while a preview is open, the confirm safely fails with `STALE_REVISION` — re-read, preview again, then confirm. The desktop app picks up MCP changes on its next reload/poll; MCP writes never overwrite a newer desktop snapshot.

### The four write tools (single record per call, strict schemas)

Unknown fields are rejected everywhere (`additionalProperties: false`); no tool accepts a filesystem path. All string caps below are hard limits.

| Tool | Category | Input | Rules |
|---|---|---|---|
| `add_vocabulary` | `vocabulary` | `word` (1–100, trimmed non-empty), `language`, `translation` (1–500, trimmed non-empty), `expectedRevision`, optional `status` (`learning-1`/`learning-2`/`learning-3`/`known`, default `learning-1`), `definition` (≤500), `tags` (≤20 × ≤40), `usageContext` (≤300), `parentId` (≤128), `forms` (≤20 × `{form 1–100, context? ≤300}`), `sourceTextId` (≤128) | Language must be configured and allowed. Folded duplicate in the same language → `DUPLICATE_ENTRY` with the existing id (same spelling in another language is allowed). `parentId` must exist in the same language (`PARENT_NOT_FOUND`; never auto-created). `sourceTextId` must exist in the same language (`NOT_FOUND`). Forms are folded-deduped. New entry gets a fresh id and `createdAt`/`updatedAt`, no SRS fields (never-reviewed = due), and no family propagation. |
| `update_vocabulary` | `vocabulary` | `id` (1–128), `changes` (non-empty object), `expectedRevision` | `changes` may hold `translation` (1–500 non-empty), `definition` (≤500 or `null` to clear), `tags` (≤20 × ≤40), `usageContext` (≤300 or `null`), `status` (`learning-1`/`learning-2`/`learning-3`/`known`/`ignore`), `parentId` (≤128 or `null` to clear parent + `parentWord`), `forms` (≤20, replaces the list, folded-deduped). `id`, `word`, `language`, `createdAt` and all SRS fields are **not** writable here — review history is preserved; use `submit_review_result` for scheduling. Parent must exist in the same language and be cycle-free (`CYCLE_DETECTED`). Entry must exist (`NOT_FOUND`) in an allowed language. Status/`updatedAt` changes touch only the target entry; the entry is never deleted (use status `ignore`). |
| `add_text` | `library` | `title` (1–200, trimmed, control-stripped), `language`, `expectedRevision`, optional `content` (1–200000), `chapters` (1–200 × `{id? ≤128, title 1–200, html 1–200000}`, total html ≤ 1,500,000 chars), `author` (≤200), `sourceUrl` (≤500, `http://`/`https://` only) | Language must be configured and allowed. Requires non-empty `content` or non-empty `chapters`. New text id (uuid), generated chapter ids when absent, `format` is `epub` with chapters else `text`. HTML is stored as an inert string — sanitized at render time by the app as usual; this server never renders or executes it. Vocabulary, progress, settings and gamification are untouched. |
| `submit_review_result` | `review` | `id` (1–128), `correct` (boolean), `expectedRevision`, optional `reviewedAt` (epoch ms) | Entry must exist (`NOT_FOUND`), language allowed, status not `ignore`. Uses the app's own scheduling (`applySrs` + the shared status ladder) and updates **only** that entry's `repetitions`, `interval`, `easeFactor`, `dueAt`, `lastReviewedAt`, status and `updatedAt`. `reviewedAt` defaults to now; when given it must be within `[0, max]`, at most 5 minutes in the future, and not earlier than the entry's `lastReviewedAt` (no back-dated re-grading). Gamification (XP/streak/goals) is **not** modified. Replaying with the old revision returns `STALE_REVISION`. |

Prototype-pollution keys (`__proto__`, `constructor`, `prototype`) are rejected in any write payload, and secret-shaped input is rejected with `SECRET_DETECTED` before anything is stored — MCP writes never need, read, or accept Briklet AI keys.

### Audit log

Once MCP is enabled in a valid data directory, **every** write attempt — `denied`, `preview`, `applied`, or `error` — appends one metadata-only entry to `briklet-mcp-audit.jsonl` in the state directory (mode `600`, fsynced before the response) and the chain is verified before any commit, so a tampered or world-writable log blocks writes instead of being silently extended. Entries carry only timestamp, client id, tool, target ids, payload hash, revisions before/after, outcome and error code — **no content bodies, no confirmation tokens, no secrets**. Entries are hash-chained (`prevHash`/`hash`); editing, deleting, inserting, reordering or truncating a line breaks verification. Attempts while MCP is disabled, the config is invalid, or the path is unsafe create no files. Tokens live only in server memory: restarting the server requires a fresh preview (fail-closed by design).

### Disable, revoke, backup & restore

- **Instant disable/revoke:** set `"enabled": false`, set `"writeEnabled": false`, or create `mcp.disabled` next to the config. The very next call is denied, pending preview tokens are invalidated immediately, and a confirm already in flight re-checks config inside the lock before committing — a write previewed before disable can never commit after it. Re-enabling always requires a fresh preview.
- **Backup before enabling writes:** copy `briklet_state.json` (and keep `mcp-config.json` private, mode `600`) somewhere safe. MCP writes are atomic and revision-checked, but a backup is your undo.
- **Restore:** quit MCP clients using this server, then replace `briklet_state.json` with your backup copy (mode `600`) while Briklet desktop is closed, and reopen the app. The audit log is append-only evidence, not state — restoring state does not rewrite audit history; keep or remove the log file yourself if you rotate evidence.
- **Live visibility:** with Briklet desktop open, its revision-checked save/reload path surfaces MCP changes without clobbering newer local edits. If you see `STALE_REVISION`, just re-read and preview again.

## Phase 3 evaluation — remote / cross-device (not shipped)

Phase 1–2 ship **local stdio only**. No remote listener, HTTP endpoint, or cloud relay is included in this program, and the raw state file must never be exposed as an unauthenticated endpoint. If cross-device access ever becomes a product requirement, it needs its own spec and threat model first. Options under evaluation (ARCHITECTURE-SPEC §4.9):

- **Option A — Local stdio only (current).** The MCP client launches the server on the same Mac. No network attack surface; the OS user boundary protects the file. Ship this.
- **Option B — Same-LAN remote MCP.** An explicitly enabled, authenticated listener: TLS with per-install certificate pinning or mutual TLS, one-time pairing, per-client access tokens with per-tool category/language scopes, strict origin/host checks, rate limits, full audit log, idle expiry. No UPnP/port-forwarding, no wildcard bind, no unauthenticated mode. Optional later, only after a dedicated threat model and security review.
- **Option C — Cloud relay + end-to-end-encrypted sync.** The relay never sees plaintext; state changes are encrypted client-side with pairing-derived keys, OAuth 2.1 (authorization code + PKCE) for remote authorization, per-device revocation, and entity-level merge for concurrent edits. Preferred path *if* cross-device becomes a requirement, as a separate project. Note: putting the state file in a personal cloud folder today is last-writer-wins file sync, not multi-writer sync.

Go/no-go checklist for any remote step (SECURITY-THREAT-MODEL MCP-R01–MCP-R07): documented threat model before code; TLS 1.2+ (prefer 1.3) with certificate validation/pinning and no cleartext fallback; OAuth 2.1 or scoped short-lived per-device tokens stored only in the OS secure store (never in state/backups/audit logs, never Briklet AI keys); strict host/origin checks and loopback-only defaults for any local listener; rate limiting and idle expiry; kill switch/revocation that works across devices (revoked device immediately loses access, revocations are audited); and an independent security review sign-off. **Until every item is satisfied: no-go — local stdio only.**

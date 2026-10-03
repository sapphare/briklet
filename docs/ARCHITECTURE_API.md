# Briklet — Architecture & API Integration Guide

> **Briklet** is a language-learning app that helps you build vocabulary by reading. You add texts in any language (paste text, or import EPUB/FB2 books), read them, tap unfamiliar words to save a translation, mark how well you know each word, and review them with spaced repetition.

This document explains **how the app is built** — from the big picture down to each individual file — in plain language. It also outlines **potential integration points for external APIs** (e.g., OpenRouter models) to enrich the learning experience with AI‑generated translations, definitions, example sentences, and more.

---


## 0. Reading this document

Two maintainer documents live in `agent-instructions/`:
| File | What it is |
|---|---|
| `HANDOFF.md` | Change log + operational notes. Every feature/bug/decision is logged there with its date and how it was validated. |
| `GUIDELINES.md` | Coding conventions (think first, simple solutions, surgical changes). |

This document is the “how it's built” reference. If you want to know **why a specific decision was made**, check the handoff; if you want to know **how a specific file works**, this document is the map.

---


## 1. The big picture (client‑side only)

Briklet is a **client‑side** application: everything runs on the user's own device. There is **no server, no accounts, and no cloud database**. All data (texts, vocabulary, progress, settings) lives on the device, in the browser's local storage or a file on disk.

The same app is packaged three ways:

```
        ┌──────────────────────────────────────────────────┐
        │              PLATFORM SHELLS (the "skin")        │
        │                                                  │
        │   Web / PWA         Android (Capacitor)          │
        │   macOS (pywebview + local HTTP + JSON file)     │
        └───────────────────────┬──────────────────────────┘
                                │  all load the SAME built app
        ┌───────────────────────▼──────────────────────────┐
        │              THE APP SHELL (App.tsx)              │
        │   routing · sidebar/bottom-tab navigation ·      │
        │   command palette · toasts · error boundary      │
        └───────────────────────┬──────────────────────────┘
                                │
        ┌───────────────────────▼──────────────────────────┐
        │              VIEWS (one screen each)             │
        │   Home · Library · Reading · Vocabulary ·        │
        │   Review · Statistics · Settings                 │
        └───────┬──────────────────────────┬───────────────┘
                │  render                 │  read/write state
        ┌───────▼───────────┐   ┌─────────▼──────────────────┐
        │   COMPONENTS      │   │   AppContext (single store)│
        │   reusable UI     │   │   holds ALL app data       │
        └───────┬───────────┘   └─────────┬──────────────────┘
                │                         │ debounced save
        ┌───────▼─────────────────────────▼──────────────────┐
        │          PURE LOGIC (src/lib/)                    │
        │   parsing, scheduling, searching, migrations —    │
        │   no React, no DOM; unit-tested                   │
        └──────────────────────────┬────────────────────────┘
                                   │
        ┌──────────────────────────▼────────────────────────┐
        │          PERSISTENCE FACADE (src/lib/storage.ts)  │
        │   Browser: IndexedDB + localStorage mirror        │
        │   Desktop: JSON file via the pywebview bridge     │
        └───────────────────────────────────────────────────┘
```

**The single most important rule in this codebase:**

> Pure logic lives in `src/lib/` — it has no React, no browser APIs, and is unit‑tested. Views and components never touch storage directly. They read state from `AppContext` and change it only through its actions. The persistence facade is the *only* code that knows where data actually lives.

This layering makes the app testable and safe: you can verify vocabulary logic, the review scheduler, book parsers, etc., in isolation — without a browser — and you can swap the storage backend without touching any UI code.


---


## 2. Tech stack (what we use and why)

| Concern | Choice | Why |
|---|---|---|
| UI framework | **React 19 + TypeScript** (strict) | Industry standard; the type system catches mistakes before runtime. |
| Build tool | **Vite** (`vite.config.ts`, `@/` alias → `src/`) | Fast dev server + production builds; the PWA plugin is integrated. |
| Styling | **Tailwind CSS 4** via `@tailwindcss/vite` | Utility classes on a design system defined in `src/index.css`. |
| Headless components | **base-ui** (`@base-ui/react`) | Accessible dialog/menu/select/tooltip/etc. primitives that we style ourselves (Radix was fully removed). |
| Charts | **recharts** (Statistics page) | Declarative chart components. |
| Animation | **motion** (`motion/react`) | Page transitions, card entrances. |
| Utility libs | **date‑fns**, **uuid**, **DOMPurify**, **clsx**/**tailwind‑merge** | Dates, IDs, HTML sanitization (security), class merging. |
| File archives | **@zip.js/zip.js** | Read EPUB files (which are zips). |
| PWA | **vite-plugin-pwa** | Offline support + auto‑updates in the web build (skipped in the macOS shell). |
| Testing | 13 Node logic suites in `scripts/` + Playwright UI tests in `tests/ui/` | Logic suites use plain assertions; browser regressions use Playwright. |
| Icons | **lucide‑react** | A consistent icon set. |

**Notable:** there is **no backend, no database server, no auth**. All storage is local to the device (see §6).

---


## 3. Where data lives (persistence)

*See the full ARCHITECTURE.md for details; summarized here:*

- **Browser / PWA / Android**: IndexedDB (`briklet-db`) + localStorage mirror.
- **macOS desktop shell**: Single JSON file `~/Library/Application Support/Briklet/briklet_state.json`.
- **Persistence facade** (`src/lib/storage.ts`) chooses the backend at runtime via `isDesktop()`.
- Writes are **debounced** (~500 ms) with an immediate flush on tab close/hide to avoid freezing the UI.
- Schema versioning lives in `src/lib/migrations.ts`.

---


## 4. Potential integration with external APIs (e.g., OpenRouter Models)

While Briklet’s core strength is its **offline, privacy‑first** design, there are several valuable places where an optional, user‑controlled external API could enhance the experience **without compromising the core offline guarantees**. Below are concrete integration points, recommended implementation strategies, and security/privacy considerations.

### 4.1 Why consider an external API?

- **AI‑generated translations** for words the user hasn’t yet annotated (useful when starting a new language).
- **Automatic definitions, example sentences, synonyms, or pronunciation audio** for saved words.
- **Language‑learning assistance** (e.g., grammar explanations, verb conjugations) accessible from the word annotation dialog.
- **Batch enrichment** of imported texts (e.g., adding translations for all unknown words in a chapter) — optional, user‑triggered.

All such features should be **opt‑in**, clearly disclosed, and never required for core functionality. The app must remain fully usable offline.

### 4.2 Recommended architectural approach

1. **Isolate API calls in a pure‑logic service layer**  
   Create a new module `src/lib/externalApi.ts` (or similar) that:
   - Accepts configuration (API endpoint, key, model) via environment variables or a settings‑driven config object.
   - Exposes pure functions (no React, no DOM) that take inputs (word, language, context) and return a Promise of the AI response.
   - Is unit‑testable with mocked fetch.

2. **Gate usage behind user settings**  
   Add a toggle in `SettingsView` (e.g., “Enable AI‑assisted translation”) and store the preference in `AppState.settings`.  
   Only when the flag is true should the app call the external API.

3. **Pass results through the existing vocabulary flow**  
   - For **on‑demand translation** (when the user taps an unknown word), the API call can replace the manual translation field in `WordAnnotationDialog`.  
   - For **batch enrichment**, provide a command (e.g., in the Library view menu) that runs the API over selected texts and dispatches `saveWord` actions for each result, just like a manual entry.

4. **Handle errors and fallbacks gracefully**  
   - On failure, show a toast (“AI service unavailable — try again later”) and fall back to manual entry.  
   - Never block the UI; use debounced or background calls where appropriate.

5. **Secure handling of credentials**  
   - Store the API key in the platform‑specific secure storage (e.g., macOS Keychain via the pywebview bridge, Android Keystore via Capacitor plugin, or web‑only `window.sessionStorage` if the user explicitly opts in and understands the risk).  
   - Never hard‑code keys in the source code.  
   - In the desktop shell, expose a bridge method `setExternalApiKey(key)` that writes to the OS keychain; in web/Android, use the equivalent secure storage.

6. **Respect rate limits and cost**  
   - Allow the user to set a monthly budget or request‑per‑day limit in settings.  
   - Implement client‑side throttling (e.g., a token bucket) to avoid surprise charges.

### 4.3 Example: OpenRouter integration for translation

OpenRouter provides a unified API to access many LLMs (e.g., `google/gemini‑flash`, `meta‑llama/llama‑3‑1‑8b‑instruct`). The request format is OpenAI‑compatible:

```
POST https://openrouter.ai/api/v1/chat/completions
Headers:
  Authorization: Bearer <OPENROUTER_KEY>
  HTTP-Referer: <your‑site‑url>   (optional)
  X-Title: Briklet                (optional)
Body:
{
  "model": "google/gemini-flash-1.5",
  "messages": [
    {"role":"system","content":"You are a concise translator. Provide only the target language translation, no extra text."},
    {"role":"user","content":"Translate the following word to French: apple"}
  ],
  "max_tokens": 16,
  "temperature": 0.0
}
```

**Integration steps in Briklet:**

1. **Add settings fields**  
   - `settings.externalApi.enabled` (boolean)  
   - `settings.externalApi.provider` (enum: `"openrouter"` | `"none"`; future‑proof)  
   - `settings.externalApi.apiKey` (string, stored securely)  
   - `settings.externalApi.model` (string, default `"google/gemini-flash-1.5"`)

2. **Create `src/lib/externalApi.ts`** (simplified):

```ts
export interface ExternalApiConfig {
  enabled: boolean;
  apiKey: string; // already retrieved from secure storage
  model: string;
}

/**
 * Translate a single word from sourceLang to targetLang using an external LLM.
 * Returns the translation string or throws on failure.
 */
export async function translateWord(
  word: string,
  sourceLang: string,
  targetLang: string,
  config: ExternalApiConfig
): Promise<string> {
  if (!config.enabled || !config.apiKey) {
    throw new Error("External API not configured");
  }

  const prompt = `Translate the following word from ${sourceLang} to ${targetLang}. Respond with only the translation, no extra punctuation or explanation.\nWord: ${word}`;

  const resp = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: "You are a precise translator." },
        { role: "user", content: prompt },
      ],
      max_tokens: 16,
      temperature: 0.0,
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`External API error: ${resp.status} ${errText}`);
  }

  const data = await resp.json();
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error("Empty translation response");
  }
  return content;
}
```

3. **Wire into the annotation dialog**  
   - In `WordAnnotationDialog.tsx`, when the user focuses the translation input (or presses a “Suggest translation” button), read the current word, source language (from `AppContext.languages`), target language (the language of the current text), and the external API config from `AppState.settings`.  
   - Call `translateWord`; on success, set the translation field’s value; on error, show a toast.

4. **Optional: batch enrichment command**  
   - Add a menu item in `LibraryView` (“Enrich selected texts with AI translations”).  
   - Gather all unique words in the selected texts that lack a translation, call `translateWord` for each (with concurrency limits), and dispatch `saveWord` for each result.

### 4.4 Privacy & security notes

- **Data leaving the device**: Any word sent to the external API is transmitted over the internet. Clearly inform the user that enabling this feature shares the word (and optionally, limited context) with the chosen provider.
- **No personal data**: Avoid sending full sentences or user notes unless explicitly consented. Keep prompts minimal (just the word and language pair).
- **Audit log**: Optionally store a local, encrypted log of API calls (timestamp, word, language) for transparency, accessible from Settings.
- **Provider agnosticism**: Design `externalApi.ts` to support multiple providers (OpenRouter, local LLM via Ollama, etc.) by abstracting the request shape.

### 4.5 Future‑proofing

- The same service layer can be used for other LLM‑powered features:  
  - **Definition generation** (prompt: “Provide a concise dictionary definition of X in Y language”).  
  - **Example sentences** (prompt: “Give one natural sentence using X in Y language”).  
  - **Pronunciation audio** (if the provider supports audio output, save as a data URL and attach to the word annotation).  
- Consider adding a “Local LLM” mode that talks to a user‑run Ollama instance on `http://localhost:11434` — useful for power users who want zero‑cost, fully private AI.

---


## 5. Summary

Briklet’s current architecture cleanly separates **pure logic**, **UI**, and **persistence**, making it straightforward to opt‑in to external AI services without compromising the core offline experience. By isolating API calls in a dedicated, testable module, gating them behind explicit user preferences, and handling credentials securely, we can enrich the learning journey with state‑of‑the‑art language models while respecting user privacy and retaining the app’s reliable, deterministic core.

For the full low‑level details of views, components, and library modules, see the original `ARCHITECTURE.md`. This addendum focuses exclusively on **where and how** external APIs like OpenRouter could be woven in.

---


*Generated from the current Briklet source (commit b898735) on 2026‑10‑02.*

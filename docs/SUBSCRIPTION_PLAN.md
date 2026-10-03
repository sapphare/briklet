# Subscription & Value‑Added Services Plan for Briklet

> **Briklet** is a client‑side, offline‑first language‑learning app. This plan outlines how to introduce optional subscription‑based convenience services (managed AI proxy, cloud sync, referrals, YouTube/audio proxy, etc.) while keeping the core experience **100% free, ad‑free, and usable with personal API keys**.

---


## 1. Vision & Goals

| Goal | Description |
|------|-------------|
| **Core remains free** | All essential features (text import, word annotation, SM‑2 review, statistics, settings) work without any subscription, account, or network dependency. |
| **Monetize convenience only** | Subscribers pay for turnkey reliability, reduced setup friction, and optional extras—not for access to core learning functionality. |
| **Preserve privacy & user control** | Users can always bring their own API keys (OpenRouter, YouTube, etc.) and self‑host equivalent services at zero cost. |
| **Transparent value exchange** | Clearly delineate what is free vs. paid; avoid dark patterns, forced upgrades, or hidden quotas on user‑brought keys. |
| **Enable sustainable development** | Generate recurring revenue to fund maintenance, improvements, and support while respecting the open‑source ethos. |

---


## 2. Non‑Goals (What We Will NOT Do)

- ❌ Meter, throttle, or block personal API keys (OpenRouter, YouTube, etc.).
- ❌ Gate core workflows (annotation, review, import) behind a paywall.
- ❌ Serve ads or require tracking for core functionality.
- ❌ Force users into a managed service; opt‑in must be explicit.
- ❌ Share user learning data (texts, vocab, progress) with third parties without explicit, per‑action consent.
- ❌ Introduce unnecessary complexity that harms the deterministic, testable pure‑logic layer.

---


## 3. Subscription Tiers (Starter Model)

We propose a single, transparent tier to launch; additional tiers or add‑ons can be introduced later based on demand.

| Tier | Price (suggested) | Included Value‑Added Services |
|------|-------------------|------------------------------|
| **Briklet Supporter** | **$3.00 / month** or **$30 / year** | 1. **Managed AI Proxy** – pre‑configured endpoint with default key, caching, fallbacks, and a generous quota (e.g., 1,500 AI translations/month).<br>2. **One‑Click Cloud Sync** – reliable, monitored sync endpoint with optional end‑to‑end encryption (E2EE) and conflict resolution.<br>3. **Priority Support Channel** – faster response via dedicated email/ticket system.<br>4. **Referral/Partnership Links** – optional toggles to show partner offers (e.g., italki) in Settings (free to show, revenue share only on conversion). |
| **Free Tier (Core)** | $0 | All core functionality:<br>• Text import (EPUB/FB2/paste)<br>• Word annotation & SM‑2 scheduling<br>• Statistics, settings, themes<br>• Use of personal API keys (OpenRouter, YouTube, etc.)<br>• Self‑hosting guides for sync/AI proxy<br>• Basic community support (GitHub, Discord)<br>• Referral links remain available but are disabled by default (user must opt‑in in Settings). |

> **Add‑on idea (future)**: Premium content packs (curated public‑domain books, themed vocabulary lists) sold as one‑time purchases or via a separate “Content Pass”. These never affect core functionality.

---


## 4. Architecture Changes

### 4.1 Settings Expansion (`src/lib/settings.ts`)
Add clearly namespaced sections for each optional service. Defaults keep the user in the free/unmanaged state.

```ts
export interface AppSettings {
  // ... existing (model, terminal, appearance, etc.) ...

  // AI proxy convenience
  aiProxy: {
    mode: 'own-key' | 'managed-proxy'; // default: 'own-key'
    ownKey: string | null; // encrypted in secure storage
    managedProxy: {
      enabled: boolean; // true only if subscribed
      endpoint: string; // e.g., "https://ai-proxy.briklet.app"
    };
  };

  // Sync convenience
  sync: {
    mode: 'none' | 'self-hosted' | 'managed'; // default: 'none'
    managed: {
      enabled: boolean; // true only if subscribed
      endpoint: string; // e.g., "https://sync.briklet.app"
      // optional E2EE toggle handled client‑side
    };
    // self‑hosted endpoint stored when mode === 'self-hosted'
    customEndpoint: string | null;
  };

  // YouTube/audio proxy convenience (future)
  youtube: {
    mode: 'own-key' | 'managed-proxy'; // default: 'own-key'
    ownKey: string | null;
    managedProxy: {
      enabled: boolean; // true only if subscribed
      endpoint: string;
    };
  };

  // Refer Apollo/partnership opt‑in
  showPartnerOffers: boolean; // default: false

  // ... any other existing fields ...
}
```

*Storage notes*:  
- `ownKey` fields are never stored plaintext; they flow through the platform‑specific secure storage bridge (e.g., `window.pywebview.api.setSecureItem` on macOS, Capacitor Secure Storage plugin on Android, `window.sessionStorage` with explicit user consent on web—though we recommend avoiding web storage for secrets and instead rely on the desktop/mobile bridges).  
- The rest of the settings (booleans, strings, endpoints) go into the normal `AppState.settings` persisted via `storage.ts`.

### 4.2 Pure‑Logic Client Helpers
Create isolated, testable modules that encapsulate the choice logic:

- `src/lib/aiProxyClient.ts` – wraps `fetch` to either the user’s own OpenRouter key (direct to `openrouter.ai`) or the managed proxy endpoint (with auth token).  
- `src/lib/syncClient.ts` – when `settings.sync.mode === 'managed'`, delegates `loadState`/`saveState` to the sync endpoint; otherwise delegates to the existing `storage.ts` implementation (IndexedDB/JSON file).  
- `src/lib/youtubeClient.ts` – analogous to AI proxy, for YouTube Data API.  
- `src/lib/referrals.ts` – returns partner links based on `showPartnerOffers` and current language; includes privacy‑safe click logging (optional).

Each helper:
- Is **pure** (no React, no DOM).  
- Throws descriptive errors when a managed feature is attempted without subscription (e.g., “Managed AI proxy not enabled”).  
- Returns `undefined` or a no‑op when the feature is disabled, ensuring zero runtime impact on the free path.

### 4.3 Server‑Side Stubs (For Future Implementation)
If we decide to operate managed services, we would maintain separate repos:

- `briklet-ai-proxy/` – Express/Fastify service that:  
  - Authenticates subscribers (via JWT or API key stored in encrypted DB).  
  - Implements monthly quota tracking (Redis-backed).  
  - Proxies to `https://openrouter.ai/api/v1/chat/completions` with the service’s OpenRouter key (rotated securely).  
  - Returns standardized error shapes (e.g., 429 with message).  

- `briklet-sync-service/` – Simple REST/WebSocket service:  
  - Authenticated endpoints for pull/push of encrypted state blobs.  
  - Server‑side stores only encrypted blobs (key derived from user passphrase, never known to server).  
  - Optional E2EE: client encrypts before upload; server never sees plaintext.  

- `briklet-youtube-proxy/` – Similar to AI proxy, but for YouTube Data API endpoints (metadata, captions, search).  

All services:
- Use HTTPS only.  
- Log only metadata (timestamps, user IDs, status codes)—never full prompts/responses.  
- Are documented in `docs/SERVICE_DEPLOYMENT.md` with Docker‑Compose files for self‑hosters.  
- Provide a public status page (e.g., `status.briklet.app`).

### 4.4 UI Integration Points
- **SettingsView**: New sections for “AI Proxy”, “Sync”, “YouTube”, “Partner Offers”. Each section shows the mode toggle, status (e.g., “Quota used: 342/1500”), and a short description of what the managed service provides.  
- **WordAnnotationDialog**: When `settings.aiProxy.mode === 'managed-proxy'` and the user taps a “Suggest translation” button, call `aiProxyClient.translateWord(...)`.  
- **LibraryView / ReadingView**: “Enrich with AI” menu items (future) that call batch enrichment helpers only when managed AI proxy is enabled.  
- **Toast/Banner**: Show non‑intrusive messages when quota is nearing limit (e.g., “YouTube managed quota: 45/100 used this week”).  
- **Referral Links**: Rendered only if `settings.showPartnerOffers === true`; placed in SettingsView under a “Support your journey” collapsible. Include small disclosure: *“Affiliate link – Briklet may earn a commission.”*

### 4.5 Testing Strategy
- **Unit tests** for each pure‑logic client helper (mock `fetch`, verify correct endpoint/headers based on mode).  
- **Integration tests** (using Playwright) that toggle settings and verify the UI shows correct status and that the correct network calls are made (via request interception).  
- **Contract tests** between client helpers and server stubs (using tools like Pact or manual mock servers) to ensure API shape compatibility.  
- **Feature flags**: Add automated tests that confirm the free path behaves identically to the current baseline (no new network calls, no state changes).

---


## 5. Implementation Roadmap (MVP)

We break the work into small, verifiable increments. Each step can be shipped independently; none affect the core unless explicitly enabled.

| Phase | Effort (approx.) | Description | Acceptance Criteria |
|-------|------------------|-------------|---------------------|
| **0. Foundations** | 1 wk | Add settings schema, pure‑logic helper skeletons, Settings UI stubs. | - Settings schema compiles.<br>- Helpers exist and are unit‑tested.<br>- SettingsView shows new sections (disabled by default). |
| **1. AI Proxy Client** | 1 wk | Implement `aiProxyClient.ts` with own-key and managed‑proxy modes; wire into WordAnnotationDialog “Suggest translation” button. | - Own‑key mode works with a test OpenRouter key.<br>- Managed‑proxy mode throws clear error when not enabled.<br>- No network call occurs in own-key mode unless key is set. |
| **2. Sync Client Stub** | 1 wk | Implement `syncClient.ts` that delegates to existing storage when mode === `none` or `self-hosted`. Add UI toggle in Settings. | - Toggling between `none` and `self-hosted` uses the correct storage backend (verified via local inspection).<br>- No calls to external endpoints when mode !== `managed`. |
| **3. Referral Opt‑In** | 3 days | Add `showPartnerOffers` flag, Settings toggle, pure‑logic `referrals.ts`, render links in SettingsView with disclosure. | - Links appear only when flag is true.<br>- Click logs a local counter (optional).<br>- UI uses the current design tokens in `src/index.css`. |
| **4. Documentation & Communication** | 3 days | Write `docs/SUBSCRIPTION_PLAN.md` (this file), `docs/SETTINGS_GUIDE.md` (explaining each toggle), update `README.md` with a “Supporter” section. | - All new markdown files exist and are reviewed.<br>- README clearly states core is free, lists supporter benefits. |
| **5. Beta Test (Internal)** | 1 wk | Deploy a temporary managed AI proxy (e.g., a single Heroku/Fly.io instance with a test key) for internal verification of quota and auth flows. | - Beta users can switch to managed mode, see quota usage, and receive a 429 when exceeded.<br>- Fallback to own‑key works seamlessly.<br>- No crashes or state corruption. |
| **6. Public Launch (Optional Services)** | – | If the beta validates the approach, announce the Supporter tier, open payment gateway (Stripe/PayPal), and publish the managed service endpoints. | - Subscription page live.<br>- Payment succeeds → unlocks managed flags in settings.<br>- Users report convenience improvement. |
| **7. YouTube Proxy (Future)** | 2–3 wk | Reuse AI proxy patterns for YouTube; add settings toggle and client helper. | - Own‑key mode works with a personal YouTube API key.<br>- Managed‑proxy mode enforces quota server‑side.<br>- Clear UI messaging when quota exhausted. |

> **Note**: Steps 0‑4 are pure client‑side and can be merged today without any operational overhead. Steps 5‑7 involve running managed services; they are strictly optional and can be deferred indefinitely.

---


## 6. Risk Mitigation & Safeguards

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Accidentally metering personal API keys** | Low (if helpers are correct) | High (breaks trust) | - Unit tests assert that own‑key mode makes direct calls to provider with no quota checks.<br>- Code review checklist: “No quota logic in own‑key branch.” |
| **User confusion between free and paid features** | Medium | Medium | - Use explicit language in UI: “Managed AI Proxy (requires Supporter subscription)”.<br>- Keep disabled controls clearly visible but labeled as such.<br>- Provide a one‑page “Free vs. Supporter” FAQ in Settings. |
| **Service downtime affecting paying users** | Low‑Medium | Medium | - Implement health‑check endpoint (`/health`) that the client polls to show service status.<br>- On failure, show a toast: “Managed service unavailable — switching to own‑key mode if available.”<br>- Offer a grace period or prorated refund for extended outages. |
| **Legal/compliance (data export, E2EE claims)** | Low | High | - Clearly state that E2EE is *optional* and that the server never sees plaintext unless the user disables it.<br>- Avoid marketing language that overpromises security; link to a whitepaper explaining the flow. |
| **Referral links perceived as spammy** | Low | Low | - Limit placement to SettingsView + opt‑in toggle.<br>- Require explicit user consent before showing.<br>- Monitor click‑through rates and remove low‑value partners. |
| **Subscription churn due to unclear value** | Medium | Medium | - Provide a transparent dashboard in Settings showing quota usage and service uptime.<br>- Offer easy downgrade/cancellation flow.<br>- Share roadmap so users see what their subscription funds. |

---


## 7. Metrics & Success Indicators

We track only **privacy‑safe, aggregate** data (no personal data leaves the device unless the user opts into a managed service and consents to telemetry).

| Metric | Definition | Target (first 3 months) |
|--------|------------|--------------------------|
| **Supporter conversion rate** | % of active users who start a paid subscription | 2‑5% (typical for niche productivity apps) |
| **Managed service utilization** | Avg. quota used per Supporter (AI proxy, sync, YouTube) | 40‑60% of allocated quota (indicates healthy uptake without abuse) |
| **Referral click‑through** | % of enabled users who click a partner link (SettingsView) | 5‑10% (if links are relevant) |
| **Support ticket resolution time** | Median time to first response for Supporter tickets | < 12 hours |
| **Churn rate** | % of Supporters who cancel each month | < 5% (indicates perceived value) |
| **Feature‑flag correctness** | % of runtime where a managed‑feature call is made only when flag is true | 100% (verified via unit + integration tests) |

We **do not** track:
- Specific words, texts, or vocabulary entries.
- Reading progress or review history.
- Any data that could reconstruct a user’s learning profile.

---


## 8. Open Questions & Future Considerations

1. **Payment processor** – Stripe vs. Paddle vs. PayPal; consider regional availability and fee structure.  
2. **Tax/VAT handling** – Use a merchant of record (e.g., Paddle) to simplify compliance if selling globally.  
3. **Trial/freemium** – Offer a 7‑day free trial of the Supporter tier to reduce friction; ensure trial does not grant permanent access to managed service keys.  
4. **Bundling with content packs** – Later, sell curated EPUB/FB2 packs as one‑time purchases; these remain optional and do not affect core.  
5. **Educational institutional licenses** – Explore volume licenses for schools/coaches that want managed sync + AI proxy for multiple devices under a single admin console.  
6. **Open‑source service code** – Decide whether to publish the managed service repos (AI proxy, sync) under MIT/Apache‑2.0 to allow self‑hosting and community contributions.  
7. **Local LLM fallback** – For the AI proxy, consider integrating with a user‑run Ollama instance as a zero‑cost, private alternative to the managed OpenRouter key (still requires user to run Ollama locally).  

---


## 9. Conclusion

This plan delivers a **clear, ethical, and technically sound path** to monetize Briklet through convenience‑only subscription services while preserving the core’s **free, offline‑first, and user‑API‑key‑driven** nature. By isolating value‑added layers behind explicit opt‑in toggles, using pure‑logic client helpers, and keeping all monetization transparent, we respect both the user’s autonomy and the project’s open‑source roots.

**Next step**: Review this document with the team, refine the exact pricing and quota numbers, then begin Phase 0 (foundations). Once the foundation is merged, we can iterate on the client helpers and UI without jeopardizing the existing stable release.

*Prepared by the Engineer (systems analysis & software implementation) – 2026‑10‑02*  
*Based on current Briklet source (commit b898735) and the established architecture.*  

--- 

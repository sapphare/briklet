import { expect, test, type Page } from '@playwright/test';

/**
 * §7 — the AI enabled/disabled preference is the user's alone.
 *
 * A credential check (explicit, on save, or any background one) must never
 * flip the AI switch. Opening Settings must not spend a provider request just
 * to report status. Synthetic key + mocked provider only: no real credential.
 */

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';

const CATALOG = {
  data: [{ id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', context_length: 131072 }],
};

const aiState = (enabled: boolean, provider: 'openrouter' | 'anthropic' = 'openrouter') => ({
  schemaVersion: 8,
  settings: {
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled,
      mode: 'own-key',
      provider,
      openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      anthropicModel: 'claude-sonnet-4-5',
      translationTarget: 'en',
    },
  },
  languages: [{ id: 'en', name: 'English' }],
  texts: [],
  vocabulary: {},
});

function savedAi(page: Page) {
  return page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.settings?.ai ?? null;
  });
}

async function prepare(page: Page, enabled: boolean, opts: { storedKey?: boolean } = {}) {
  const keyChecks: string[] = [];
  const chatRequests: string[] = [];
  await page.addInitScript(({ state, key, stored }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(state));
    sessionStorage.clear();
    if (stored) sessionStorage.setItem('briklet_ai_key_openrouter', key);
  }, { state: aiState(enabled), key: KEY, stored: opts.storedKey !== false });
  await page.route('**/api/v1/key', route => { keyChecks.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"label":"test"}}' }); });
  await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(CATALOG) }));
  await page.route('**/api/v1/chat/completions', route => { chatRequests.push(route.request().url()); return route.abort(); });
  await page.route('**/api/v1/messages', route => { chatRequests.push(route.request().url()); return route.abort(); });
  await page.goto('/');
  const sidebarSettings = page.locator('aside').getByRole('button', { name: 'Settings', exact: true }).first();
  try {
    await expect(sidebarSettings).toBeVisible({ timeout: 2500 });
    await sidebarSettings.click();
  } catch {
    await page.locator('header').getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  await expect(page.locator('#ai-settings')).toBeVisible();
  return { keyChecks, chatRequests };
}

test('opening Settings neither enables AI nor spends a provider request', async ({ page }) => {
  const { keyChecks, chatRequests } = await prepare(page, false);

  // Stored key is reported honestly, without a check the user did not ask for.
  await expect(page.locator('#ai-settings [role="status"]').first()).toContainText('Key stored');
  await page.waitForTimeout(400);
  expect(keyChecks).toEqual([]);
  expect(chatRequests).toEqual([]);

  const enabledSwitch = page.locator('#ai-settings [data-slot="switch"]').first();
  await expect(enabledSwitch).toHaveAttribute('aria-checked', 'false');
  expect((await savedAi(page))?.enabled).toBe(false);
});

test('a successful test connection verifies the key without enabling AI', async ({ page }) => {
  const { keyChecks } = await prepare(page, false);
  await page.getByRole('button', { name: 'Test connection' }).click();

  await expect.poll(async () => (await savedAi(page))?.enabled).toBe(false);
  expect(keyChecks.length).toBe(1);
  await expect(page.locator('#ai-settings [role="status"]').first()).toContainText('Key verified · AI is off');
  await expect(page.locator('#ai-settings [data-slot="switch"]').first()).toHaveAttribute('aria-checked', 'false');
});

test('saving a key while AI is off still leaves AI off', async ({ page }) => {
  await prepare(page, false, { storedKey: false });
  // Web saves need the explicit in-tab consent (test fixture, not a real key).
  await page.getByRole('checkbox', { name: /this browser tab/i }).check();
  const input = page.locator('#ai-key');
  await input.fill(KEY);
  await page.getByRole('button', { name: 'Save key' }).click();

  await expect.poll(async () => (await savedAi(page))?.enabled).toBe(false);
  await expect(page.locator('#ai-settings [role="status"]').first()).toContainText('Key verified · AI is off');
});

test('the switch is the only control that changes the preference; it persists', async ({ page }) => {
  await prepare(page, false);
  const enabledSwitch = page.locator('#ai-settings [data-slot="switch"]').first();
  await enabledSwitch.click();
  await expect.poll(async () => (await savedAi(page))?.enabled).toBe(true);
  await expect(enabledSwitch).toHaveAttribute('aria-checked', 'true');
  await enabledSwitch.click();
  await expect.poll(async () => (await savedAi(page))?.enabled).toBe(false);
});

test('switching provider does not enable AI', async ({ page }) => {
  await prepare(page, false);
  await page.locator('#ai-provider').click();
  await page.getByRole('option', { name: 'Anthropic' }).click();
  await expect.poll(async () => (await savedAi(page))?.provider).toBe('anthropic');
  expect((await savedAi(page))?.enabled).toBe(false);
  await expect(page.locator('#ai-settings [data-slot="switch"]').first()).toHaveAttribute('aria-checked', 'false');
});

import { expect, test, type Page } from '@playwright/test';

/**
 * bai13-core Settings integration paths (mocked provider/bridge only).
 *
 * 1. A check that resolves after the provider changed must not flip the local
 *    status or toast a verification for a request the user no longer asked for.
 * 2. A failed key removal must keep reporting the key that is still stored,
 *    show an actionable error and release the busy flag.
 * 3. A successful removal clears the status and releases the busy flag.
 */

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';

const CATALOG = {
  data: [{ id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra', context_length: 131072 }],
};

const aiState = (enabled: boolean) => ({
  schemaVersion: 8,
  settings: {
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      anthropicModel: 'claude-sonnet-4-5',
      translationTarget: 'en',
    },
  },
  languages: [{ id: 'en', name: 'English' }],
  texts: [],
  vocabulary: {},
});

/** Desktop bridge mock: the only path that makes deleteAiKey fail in a web build. */
async function prepare(page: Page, opts: { deleteFails?: boolean; keyCheckDelayMs?: number; enabled?: boolean; chatStatus?: number } = {}) {
  const keyChecks: string[] = [];
  await page.addInitScript(({ state, key, deleteFails }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(state));
    sessionStorage.clear();
    (window as unknown as { pywebview: unknown }).pywebview = {
      api: {
        get_ai_key: async () => key,
        set_ai_key: async () => {},
        delete_ai_key: async () => {
          if (deleteFails) throw new Error('secure store locked');
        },
      },
    };
  }, { state: aiState(opts.enabled === true), key: KEY, deleteFails: opts.deleteFails === true });
  await page.route('**/api/v1/key', async route => {
    keyChecks.push(route.request().url());
    if (opts.keyCheckDelayMs) await new Promise(resolve => setTimeout(resolve, opts.keyCheckDelayMs));
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"label":"test"}}' });
  });
  if (opts.chatStatus) {
    const status = opts.chatStatus;
    await page.route('**/api/v1/chat/completions', route => route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: status === 401 ? 'Invalid API key' : 'mock provider failure' } }),
    }));
  }
  await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(CATALOG),
  }));
  await page.goto('/');
  const sidebarSettings = page.locator('aside').getByRole('button', { name: 'Settings', exact: true }).first();
  try {
    await expect(sidebarSettings).toBeVisible({ timeout: 2500 });
    await sidebarSettings.click();
  } catch {
    await page.locator('header').getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  await expect(page.locator('#ai-settings')).toBeVisible();
  return { keyChecks };
}

const statusLine = (page: Page) => page.locator('#ai-settings [role="status"]').first();
const saveButton = (page: Page) => page.getByRole('button', { name: /Save key|Checking/ });

test('a check finishing after a provider switch changes no status and leaves no toast', async ({ page }) => {
  await prepare(page, { keyCheckDelayMs: 900 });
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(saveButton(page)).toHaveText(/Checking/);

  // The user moves on while the old provider check is still in flight.
  await page.locator('#ai-provider').click();
  await page.getByRole('option', { name: 'Anthropic' }).click();
  await expect.poll(async () => {
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}'));
    return saved.settings?.ai?.provider;
  }).toBe('anthropic');

  // Let the stale response land, then prove it changed nothing.
  await page.waitForTimeout(1200);
  await expect(statusLine(page)).not.toContainText('Key verified');
  await expect(page.getByRole('alert').filter({ hasText: 'Key verified' })).toHaveCount(0);
  await expect(saveButton(page)).toHaveText('Save key');
});

test('a failed key removal keeps the key visible, reports it and releases busy', async ({ page }) => {
  await prepare(page, { deleteFails: true });
  await expect(statusLine(page)).toContainText('Key stored');

  await page.getByRole('button', { name: 'Remove key' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Could not remove the key' })).toBeVisible();
  await expect(statusLine(page)).toContainText('Key stored');
  await expect(statusLine(page)).not.toContainText('No key stored');
  // Busy flag settled: the destructive action can be retried immediately.
  await expect(page.getByRole('button', { name: 'Remove key' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Test connection' })).toBeEnabled();
  await expect(saveButton(page)).toHaveText('Save key');
});

test('PRIV-02 Settings privacy copy discloses recent chat messages', async ({ page }) => {
  await prepare(page);
  await expect(page.getByText('Optional. Your question, recent chat messages, and chosen attachments are sent to your provider.')).toBeVisible();
});

test('a successful key removal clears the status and releases busy', async ({ page }) => {
  await prepare(page);
  await expect(statusLine(page)).toContainText('Key stored');

  await page.getByRole('button', { name: 'Remove key' }).click();

  await expect(statusLine(page)).toContainText('No key stored');
  await expect(page.getByRole('alert').filter({ hasText: 'Could not remove the key' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Test connection' })).toBeDisabled();
  await expect(saveButton(page)).toHaveText('Save key');
});

/** Open Brikky from the shell while Settings stays mounted underneath
    (the desktop sidebar and the mobile bar render different buttons). */
async function openBrikkyFromShell(page: Page) {
  await page.getByRole('button', { name: 'Brikky AI', exact: true }).evaluateAll(buttons => {
    const visible = buttons.find(button => (button as HTMLElement).offsetParent !== null) ?? buttons[0];
    (visible as HTMLElement).click();
  });
  await expect(page.locator('[role="dialog"]')).toBeVisible();
}

test('P2-1 a chat 401 after Test connection updates the mounted Settings status live', async ({ page }) => {
  await prepare(page, { enabled: true, chatStatus: 401 });
  await expect(statusLine(page)).toContainText('Key stored');
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(statusLine(page)).toContainText('Key verified');

  await openBrikkyFromShell(page);
  const dialog = page.locator('[role="dialog"]');
  await dialog.locator('textarea').fill('What does harbor mean?');
  await dialog.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('rejected this key');
  await expect(dialog.locator('[data-slot="chat-unavailable"]')).toBeVisible();

  // Settings is still mounted behind the dialog: the shared readiness
  // probe now carries the 401, and the panel derives its status from it.
  await expect(statusLine(page)).toContainText('Provider rejected this key');
  await expect(statusLine(page)).not.toContainText('Key verified');
});

test('P2-1 removing the key in Settings makes Brikky show the missing-key panel (no stale composer)', async ({ page }) => {
  await prepare(page, { enabled: true });
  await expect(statusLine(page)).toContainText('Key stored');

  await page.getByRole('button', { name: 'Remove key' }).click();
  await expect(statusLine(page)).toContainText('No key stored');

  // The bridge mock still returns a constant key from get_ai_key; presence
  // is generation-cached, so the deletion broadcast flips Brikky to
  // key-missing instead of resurrecting a stale composer.
  await openBrikkyFromShell(page);
  const dialog = page.locator('[role="dialog"]');
  // Zero-turn unavailable state: setup-required header + configure CTA,
  // and crucially no composer (the in-chat unavailable panel only renders
  // once a conversation exists).
  await expect(dialog).toContainText('Setup required');
  await expect(dialog.getByRole('button', { name: 'Enable AI in Settings' })).toBeVisible();
  await expect(dialog.locator('textarea')).toHaveCount(0);
});

import { expect, test, type Page } from '@playwright/test';

/**
 * AI settings dropdown (OpenRouter model picker).
 *
 * Synthetic only: the catalog request is intercepted with a fixture, no key is
 * stored, and no provider request is allowed to leave the page. The picker must
 * look and behave like the neighbouring `ui/select` controls, stay inside the
 * viewport on a narrow phone, truncate long ids, and never spend a request when
 * a model is merely selected.
 */

const LONG_ID = 'meta-llama/llama-4-scout-17b-16e-instruct-with-an-extremely-long-vendor-qualified-identifier:free';
const CATALOG = {
  data: [
    { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', name: 'Nemotron 3 Ultra 550B A55B (free)', context_length: 131072 },
    { id: LONG_ID, name: 'Llama 4 Scout 17B 16E Instruct With An Extremely Long Display Name For Truncation', context_length: 65536 },
    { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5', context_length: 200000 },
  ],
};

const seed = {
  schemaVersion: 8,
  settings: {
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled: true,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'meta-llama/llama-4-scout-17b-16e-instruct-with-an-extremely-long-vendor-qualified-identifier:free',
      anthropicModel: 'claude-sonnet-4-5',
      translationTarget: 'en',
    },
  },
  languages: [{ id: 'en', name: 'English' }, { id: 'de', name: 'German' }],
  texts: [],
  vocabulary: {},
};

const chatRequests: string[] = [];

async function prepare(page: Page) {
  chatRequests.length = 0;
  await page.addInitScript((state) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(state));
  }, seed);
  await page.route('https://openrouter.ai/api/v1/models', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(CATALOG),
  }));
  // Any chat/completion traffic in this spec is a defect: only the free catalog
  // (intercepted above) and the free key check may be requested.
  await page.route('**/api/v1/chat/completions', route => { chatRequests.push(route.request().url()); return route.abort(); });
  await page.route('**/api/v1/messages', route => { chatRequests.push(route.request().url()); return route.abort(); });
  await page.goto('/');
  // The shell now keeps both breakpoint Settings buttons in the DOM (one
  // hidden per width); pick the visible one instead of the first match.
  const sidebarSettings = page.locator('aside').getByRole('button', { name: 'Settings', exact: true }).first();
  try {
    await expect(sidebarSettings).toBeVisible({ timeout: 2500 });
    await sidebarSettings.click();
  } catch {
    await page.locator('header').getByRole('button', { name: 'Settings', exact: true }).first().click();
  }
  await expect(page.locator('#ai-settings')).toBeVisible();
}

async function styleOf(locator: ReturnType<Page['locator']>) {
  return locator.evaluate(element => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      height: Math.round(box.height),
      width: Math.round(box.width),
      radius: style.borderRadius,
      borderColor: style.borderColor,
      fontSize: style.fontSize,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
}

test('picker trigger matches the provider select and truncates long ids', async ({ page }) => {
  await prepare(page);
  const trigger = page.locator('#ai-settings [data-slot="popover-trigger"]');
  const provider = page.locator('#ai-provider');
  await expect(trigger).toBeVisible();
  await trigger.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `/tmp/picker-${test.info().project.name}-closed-before.png`, fullPage: false });

  // The trigger carries the visible "Model" label association created by SettingsView.
  await expect(trigger).toHaveAttribute('aria-labelledby', 'ai-model-label');
  const [triggerStyle, providerStyle] = [await styleOf(trigger), await styleOf(provider)];
  expect(triggerStyle.height).toBe(providerStyle.height);
  expect(triggerStyle.radius).toBe(providerStyle.radius);
  expect(triggerStyle.borderColor).toBe(providerStyle.borderColor);
  expect(triggerStyle.overflow).toBe(false);
  // The id is long: it must be clipped by truncation inside the trigger, not
  // pushed out of the field or wrapped onto a second line.
  const label = trigger.locator('span span').first();
  const labelMetrics = await label.evaluate(element => ({
    truncated: element.scrollWidth > element.clientWidth,
    nowrap: getComputedStyle(element).whiteSpace,
    lines: Math.round(element.getBoundingClientRect().height),
  }));
  expect(labelMetrics.truncated).toBe(true);
  expect(labelMetrics.nowrap).toBe('nowrap');
  // The control must never be wider than the screen it lives on: a long id used
  // to stretch the grid cell to ~800px and get clipped inside a 320px card.
  expect(triggerStyle.width).toBeLessThanOrEqual(page.viewportSize()!.width);

  // Menu: open, rows, long row truncation, Escape returns focus.
  await trigger.click();
  const list = page.locator('#ai-model-list');
  await expect(list).toBeVisible();
  await expect(list.locator('[role="option"]')).toHaveCount(3);
  const menuBox = await list.boundingBox();
  const viewport = page.viewportSize()!;
  expect(menuBox!.x).toBeGreaterThanOrEqual(0);
  expect(menuBox!.x + menuBox!.width).toBeLessThanOrEqual(viewport.width + 1);
  await page.screenshot({ path: `/tmp/picker-${test.info().project.name}-open-after.png`, fullPage: false });

  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test('keyboard selection updates the model and never spends a request', async ({ page }) => {
  await prepare(page);
  const trigger = page.locator('#ai-settings [data-slot="popover-trigger"]');
  await trigger.click();
  const search = page.getByRole('combobox', { name: 'Search models' });
  await expect(search).toBeFocused();
  await search.fill('claude');
  await expect(page.locator('#ai-model-list [role="option"]')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('#ai-model-list')).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.settings?.ai?.openRouterModel;
  })).toBe('anthropic/claude-sonnet-4.5');
  // Selecting a setting is not a generation request.
  expect(chatRequests).toEqual([]);
  await expect(page.locator('#ai-settings [data-slot="popover-trigger"]')).toContainText('Claude Sonnet 4.5');
});

test('narrow phone: the menu stays on screen and does not clip', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await prepare(page);
  const trigger = page.locator('#ai-settings [data-slot="popover-trigger"]');
  await trigger.scrollIntoViewIfNeeded();
  await trigger.click();
  const list = page.locator('#ai-model-list');
  await expect(list).toBeVisible();
  const box = (await list.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect((await styleOf(page.locator('body'))).overflow).toBe(false);
  await page.screenshot({ path: '/tmp/picker-narrow-open-after.png', fullPage: false });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

import { expect, test, type Locator, type Page } from '@playwright/test';

const state = {
  schemaVersion: 2,
  texts: [{
    id: 'mobile-reader-test',
    title: 'Phone Reader Test',
    content: 'Alpha beta gamma delta.',
    language: 'en',
    createdAt: 1,
    updatedAt: 1,
  }, {
    id: 'chapter-reader-test',
    title: 'Chapter Reader Test',
    content: 'Alpha beta gamma delta.',
    language: 'en',
    format: 'epub',
    chapters: [{ id: 'chapter-1', title: 'Edge Chapter', html: '<p>Alpha beta gamma delta.</p>' }],
    createdAt: 1,
    updatedAt: 1,
  }],
  vocabulary: {
    perche_en: {
      id: 'review-word',
      word: 'perché',
      translation: 'because',
      tags: [],
      status: 'learning-1',
      language: 'en',
      createdAt: 1,
      updatedAt: 1,
    },
  },
  languages: [{
    id: 'en',
    name: 'English',
    dictionaryUrlTemplate: 'https://example.com/{word}',
  }],
  settings: {
    fontSize: 18,
    lineHeight: 1.6,
    useBookFont: true,
    readerMode: 'paged',
    doubleTapAction: 'ignore',
    ankiExportFields: { definition: true, imageUrl: true, tags: true, sourceText: true },
    sidebarCollapsed: false,
    hideParentWords: false,
  },
  readingProgress: {},
};

async function doubleTapWord(page: Page, text: string) {
  const word = page.locator('span[data-start]', { hasText: text }).first();
  await expect(word).toBeVisible();
  // Dispatch the pair in one browser task: under a fully parallel UI run,
  // host scheduling can otherwise stretch an artificial 80ms delay past the
  // product's 280ms gesture window and turn the test into two single taps.
  await word.evaluate((element) => {
    element.dispatchEvent(new Event('touchstart', { bubbles: true }));
    (element as HTMLElement).click();
    element.dispatchEvent(new Event('touchstart', { bubbles: true }));
    (element as HTMLElement).click();
  });
}

async function longPressWord(page: Page, word: Locator) {
  await expect(word).toBeVisible();
  const rect = await word.boundingBox();
  expect(rect).not.toBeNull();
  const point = {
    clientX: rect!.x + rect!.width / 2,
    clientY: rect!.y + rect!.height / 2,
  };
  await word.dispatchEvent('pointerdown', {
    ...point,
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    buttons: 1,
  });
  await page.waitForTimeout(500);
  await word.dispatchEvent('pointerup', {
    ...point,
    pointerId: 1,
    pointerType: 'touch',
    isPrimary: true,
    button: 0,
    buttons: 0,
  });
}

const ARC_LABELS = ['Familiar', 'Learning', 'Solid', 'Known', 'Ignore'];

async function expectStatusArcInsideViewport(page: Page) {
  const menu = page.locator('[data-slot="word-status-arc"]');
  await expect(menu).toBeVisible();
  await page.waitForTimeout(200);

  const items = menu.getByRole('menuitemradio');
  await expect(items).toHaveCount(5);
  for (const label of ARC_LABELS) {
    await expect(menu.getByRole('menuitemradio', { name: label })).toHaveCount(1);
  }

  // The pressed word is the centre of the radial menu: it stays highlighted and
  // is never repeated as a second bubble inside the menu.
  const highlight = page.locator('[data-slot="status-arc-word"]');
  await expect(highlight).toBeVisible();
  await expect(menu.getByText('Alpha', { exact: true })).toHaveCount(0);

  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const highlightBox = await highlight.boundingBox();
  expect(highlightBox).not.toBeNull();
  const centre = {
    x: highlightBox!.x + highlightBox!.width / 2,
    y: highlightBox!.y + highlightBox!.height / 2,
  };

  // Compact visible chips (~34-40px) inside larger invisible touch targets.
  const chips = menu.locator('[data-slot="status-arc-chip"]');
  await expect(chips).toHaveCount(5);

  const centres: Record<string, { x: number; y: number }> = {};
  for (const label of ARC_LABELS) {
    const item = menu.getByRole('menuitemradio', { name: label });
    const chipBox = await item.locator('[data-slot="status-arc-chip"]').boundingBox();
    expect(chipBox).not.toBeNull();
    expect(chipBox!.height).toBeGreaterThanOrEqual(33);
    expect(chipBox!.height).toBeLessThanOrEqual(41);

    const itemBox = await item.boundingBox();
    expect(itemBox).not.toBeNull();
    expect(itemBox!.height).toBeGreaterThanOrEqual(44);
    expect(itemBox!.x).toBeGreaterThanOrEqual(7);
    expect(itemBox!.y).toBeGreaterThanOrEqual(7);
    expect(itemBox!.x + itemBox!.width).toBeLessThanOrEqual(viewport!.width - 7);
    expect(itemBox!.y + itemBox!.height).toBeLessThanOrEqual(viewport!.height - 7);

    centres[label] = { x: chipBox!.x + chipBox!.width / 2, y: chipBox!.y + chipBox!.height / 2 };
  }

  // The ring surrounds the word on every side.
  const points = Object.values(centres);
  expect(points.some((p) => p.y < centre.y - 10)).toBe(true); // one above
  expect(points.some((p) => p.y > centre.y + 10)).toBe(true); // one below
  expect(points.some((p) => p.x < centre.x - 10)).toBe(true); // one left
  expect(points.some((p) => p.x > centre.x + 10)).toBe(true); // one right

  // Familiar (bottom) and Ignore (right) are the easiest-to-reach quick actions.
  expect(centres.Familiar.y).toBeCloseTo(Math.max(...points.map((p) => p.y)), 0);
  expect(centres.Ignore.x).toBeCloseTo(Math.max(...points.map((p) => p.x)), 0);

  return menu;
}

/**
 * Navigate through the app's own navigation (desktop sidebar or mobile dock).
 * Scoped deliberately: Home's dashboard header also renders "Library (n)" and
 * "Review (n)" action buttons, so a document-wide name match is ambiguous.
 */
async function clickNav(page: Page, name: RegExp) {
  const sidebarButton = page.locator('aside').getByRole('button', { name });
  if (await sidebarButton.isVisible()) {
    await sidebarButton.click();
    return;
  }
  await page.locator('nav.app-bottom-bar').getByRole('button', { name }).click();
}

async function openReader(page: Page, title = 'Phone Reader Test') {
  await clickNav(page, /^Library/);
  const card = page.locator('[data-slot="card"]').filter({ hasText: title });
  await card.getByRole('button', { name: /Start Reading|Continue/ }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript((seed) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(seed));
    localStorage.setItem('briklet-theme', 'dark');
  }, state);
});

test('touch double-tap uses the default and configurable actions', async ({ page }) => {
  test.skip(!test.info().project.name.includes('mobile') && !test.info().project.name.includes('phone'), 'touch-only setting');
  await page.goto('/');
  await openReader(page);

  await doubleTapWord(page, 'Alpha');
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  })).toBe('ignore');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('button', { name: 'Back to library' }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[data-slot="select-trigger"]').filter({ hasText: 'Mark Ignored' }).click();
  await page.getByRole('option', { name: 'Mark Known' }).click();

  await openReader(page);
  await doubleTapWord(page, 'beta');
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.beta_en?.status;
  })).toBe('known');
});

test('flat reader long-press uses the shared status arc', async ({ page }) => {
  await page.goto('/');
  await openReader(page);

  const word = page.locator('span[data-start]', { hasText: 'Alpha' }).first();
  await longPressWord(page, word);
  let menu = await expectStatusArcInsideViewport(page);
  await menu.getByRole('menuitemradio', { name: 'Familiar' }).click();
  await expect(menu).toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  })).toBe('learning-1');

  await longPressWord(page, word);
  menu = await expectStatusArcInsideViewport(page);
  const familiar = menu.getByRole('menuitemradio', { name: 'Familiar' });
  await expect(familiar).toHaveAttribute('aria-checked', 'true');
  // The chips are compact dots; the active status is read out beside the ring.
  await expect(menu.locator('[data-slot="status-arc-label"]')).toHaveText('Familiar');
  // Hover renames the readout — a fine-pointer-only affordance; touch profiles
  // keep the dot-only ring.
  if (test.info().project.name === 'desktop-chromium') {
    await menu.getByRole('menuitemradio', { name: 'Known' }).hover();
    await expect(menu.locator('[data-slot="status-arc-label"]')).toHaveText('Known');
  }

  // Escape dismisses only the arc — the reader stays open (a later Escape
  // returns to the Library).
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Phone Reader Test' })).toBeVisible();

  // Tapping outside dismisses without changing the existing status.
  await longPressWord(page, word);
  menu = await expectStatusArcInsideViewport(page);
  await page.getByRole('button', { name: 'Close status choices' }).click({ position: { x: 2, y: 2 } });
  await expect(menu).toBeHidden();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  })).toBe('learning-1');
});

test('desktop status keys walk the ladder and jump to Known / Ignore', async ({ page }) => {
  test.skip(!test.info().project.name.includes('desktop'), 'keyboard shortcuts are desktop-only');
  await page.goto('/');
  await openReader(page);

  const word = page.locator('span[data-start]', { hasText: 'Alpha' }).first();
  const savedStatus = () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  });

  // Hovering a word arms the shortcut; the keys then move it along the ladder
  // (1-4) before jumping to Ignore and Known.
  for (const [key, status] of [
    ['1', 'learning-1'],
    ['2', 'learning-2'],
    ['3', 'learning-3'],
    ['4', 'known'],
    ['i', 'ignore'],
    ['k', 'known'],
  ] as const) {
    await word.hover();
    await page.keyboard.press(key);
    await expect.poll(savedStatus).toBe(status);
  }
});

test('chapter reader long-press uses the same status arc', async ({ page }) => {
  await page.goto('/');
  await openReader(page, 'Chapter Reader Test');
  await expect(page.getByRole('heading', { name: 'Edge Chapter' })).toBeVisible();

  const word = page.locator('span[data-word]', { hasText: 'Alpha' }).first();
  await longPressWord(page, word);
  const menu = await expectStatusArcInsideViewport(page);
  await menu.getByRole('menuitemradio', { name: 'Known' }).click();
  await expect(menu).toBeHidden();
  await expect.poll(async () => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('briklet_app_state') ?? '{}');
    return saved.vocabulary?.alpha_en?.status;
  })).toBe('known');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('desktop Settings do not expose the touch-only gesture', async ({ page, viewport }) => {
  test.skip(Boolean(viewport && viewport.width < 768), 'desktop-only visibility contract');
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Reading Gestures' })).toBeHidden();
});

test('phone pages and reader fit without horizontal document overflow', async ({ page, viewport }) => {
  test.skip(!viewport || viewport.width >= 768, 'phone-only layout contract');
  await page.goto('/');

  for (const destination of ['Library', 'Vocabulary', 'Review'] as const) {
    await clickNav(page, new RegExp(`^${destination}`));
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
      .toBeLessThanOrEqual(1);
  }

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByText('Double-tap a word')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);

  await openReader(page);
  await expect(page.locator('main > header')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Back to library' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Display settings' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth))
    .toBeLessThanOrEqual(1);
});

test('active review owns the viewport without app chrome overlap', async ({ page, viewport }) => {
  await page.goto('/');
  await clickNav(page, /^Review/);
  await page.getByRole('button', { name: 'Start Review Session' }).click();

  const session = page.locator('[data-slot="review-session"]');
  await expect(session).toBeVisible();
  await expect(page.locator('main > header')).toHaveCount(0);
  await expect(page.locator('nav.app-bottom-bar')).toHaveCount(0);

  const sessionBox = await session.boundingBox();
  const incorrectBox = await page.getByRole('button', { name: 'Incorrect', exact: true }).boundingBox();
  const correctBox = await page.getByRole('button', { name: 'Correct', exact: true }).boundingBox();
  expect(sessionBox).not.toBeNull();
  expect(incorrectBox).not.toBeNull();
  expect(correctBox).not.toBeNull();
  expect(sessionBox!.y).toBeGreaterThanOrEqual(0);
  expect(sessionBox!.y + sessionBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  expect(incorrectBox!.y + incorrectBox!.height).toBeLessThanOrEqual(viewport!.height + 1);
  expect(correctBox!.y + correctBox!.height).toBeLessThanOrEqual(viewport!.height + 1);

  await page.getByRole('button', { name: 'Exit review session' }).click();
  await expect(page.locator('main > header')).toBeVisible();
});

test('Review due badge stays inside its navigation target', async ({ page, viewport }) => {
  await page.goto('/');
  const mobile = Boolean(viewport && viewport.width < 768);
  const navigation = mobile ? page.locator('nav.app-bottom-bar') : page.locator('aside');
  const reviewButton = navigation.getByRole('button', { name: /^Review/ });
  const badge = reviewButton.locator('[data-slot="due-badge"]');
  await expect(badge).toHaveText('1');

  const expectContained = async () => {
    const buttonBox = await reviewButton.boundingBox();
    const badgeBox = await badge.boundingBox();
    expect(buttonBox).not.toBeNull();
    expect(badgeBox).not.toBeNull();
    expect(badgeBox!.x).toBeGreaterThanOrEqual(buttonBox!.x);
    expect(badgeBox!.y).toBeGreaterThanOrEqual(buttonBox!.y);
    expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(buttonBox!.x + buttonBox!.width + 1);
    expect(badgeBox!.y + badgeBox!.height).toBeLessThanOrEqual(buttonBox!.y + buttonBox!.height + 1);
  };

  await expectContained();
  if (mobile) {
    await expect(reviewButton).toHaveCSS('touch-action', 'manipulation');
    const buttonBox = await reviewButton.boundingBox();
    expect(buttonBox!.height).toBeGreaterThanOrEqual(52);
  } else {
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    await expectContained();
  }
});

test('mobile navigation is a floating flat brick dock', async ({ page, viewport }) => {
  test.skip(!viewport || viewport.width >= 768, 'phone-only navigation contract');
  await page.goto('/');

  const navigation = page.locator('nav.app-bottom-bar');
  const activeTab = navigation.locator('button[aria-current="page"]');
  const navStyle = await navigation.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      rightGap: window.innerWidth - rect.right,
      bottomGap: window.innerHeight - rect.bottom,
      radius: Number.parseFloat(style.borderRadius),
      backdropFilter: style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter'),
      backgroundImage: style.backgroundImage,
      boxShadow: style.boxShadow,
    };
  });
  const activeStyle = await activeTab.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      height: rect.height,
      radius: Number.parseFloat(style.borderRadius),
      translate: style.translate,
    };
  });

  expect(navStyle.left).toBeGreaterThanOrEqual(8);
  expect(navStyle.rightGap).toBeGreaterThanOrEqual(8);
  expect(navStyle.bottomGap).toBeGreaterThanOrEqual(8);
  expect(navStyle.radius).toBeGreaterThanOrEqual(28);
  // Flat brick chrome: a solid surface with warm elevation, no glass.
  expect(navStyle.backdropFilter).toBe('none');
  expect(navStyle.backgroundImage).toBe('none');
  expect(navStyle.boxShadow).not.toBe('none');
  expect(activeStyle.height).toBeGreaterThanOrEqual(58);
  expect(activeStyle.radius).toBeGreaterThanOrEqual(22);
  expect(activeStyle.translate).not.toBe('none');
});

test('mobile Select popup is viewport-safe and not pill-shaped', async ({ page, viewport }) => {
  test.skip(!viewport || viewport.width >= 768, 'phone-only select contract');
  await page.goto('/');
  await clickNav(page, /^Library/);

  const trigger = page.locator('[data-slot="select-trigger"]').filter({ hasText: 'All languages' });
  await trigger.click();
  const popup = page.locator('[data-slot="select-content"]');
  const firstItem = popup.locator('[data-slot="select-item"]').first();
  await expect(popup).toBeVisible();
  await page.waitForTimeout(150);

  const [triggerBox, popupBox, popupStyle, itemBox] = await Promise.all([
    trigger.boundingBox(),
    popup.boundingBox(),
    popup.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        radius: Number.parseFloat(style.borderRadius),
        maxHeight: Number.parseFloat(style.maxHeight),
        overflowY: style.overflowY,
        backgroundImage: style.backgroundImage,
      };
    }),
    firstItem.boundingBox(),
  ]);

  expect(triggerBox).not.toBeNull();
  expect(popupBox).not.toBeNull();
  expect(itemBox).not.toBeNull();
  expect(Math.abs(popupBox!.width - triggerBox!.width)).toBeLessThanOrEqual(1);
  expect(popupBox!.x).toBeGreaterThanOrEqual(8);
  expect(popupBox!.x + popupBox!.width).toBeLessThanOrEqual(viewport!.width - 8);
  expect(popupStyle.radius).toBe(12);
  expect(popupStyle.maxHeight).toBeLessThanOrEqual(320);
  expect(popupStyle.overflowY).toBe('auto');
  expect(popupStyle.backgroundImage).toBe('none');
  expect(itemBox!.height).toBeGreaterThanOrEqual(48);
});

test('three-dot dropdown menus are rectangular and size to their content', async ({ page, viewport }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();

  await page.getByRole('button', { name: 'Actions for English' }).click();
  const popup = page.locator('[data-slot="dropdown-menu-content"]');
  await expect(popup).toBeVisible();
  await page.waitForTimeout(150);

  const popupStyle = await popup.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      radius: Number.parseFloat(style.borderRadius),
      backgroundImage: style.backgroundImage,
      width: element.getBoundingClientRect().width,
    };
  });
  expect(popupStyle.radius).toBe(12);
  expect(popupStyle.backgroundImage).toBe('none');
  // Sized to its content, not to the 44px icon trigger.
  expect(popupStyle.width).toBeGreaterThan(120);

  // A two-word label stays on one line instead of wrapping.
  const changeUrl = popup.getByRole('menuitem', { name: 'Change URL' });
  await expect(changeUrl).toBeVisible();
  const itemStyle = await changeUrl.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      whiteSpace: style.whiteSpace,
      height: element.getBoundingClientRect().height,
      paddingTop: Number.parseFloat(style.paddingTop),
      paddingBottom: Number.parseFloat(style.paddingBottom),
    };
  });
  expect(itemStyle.whiteSpace).toBe('nowrap');
  // Rows match the shared Select option sizing.
  if (viewport!.width < 768) {
    expect(itemStyle.height).toBeGreaterThanOrEqual(48);
    expect(itemStyle.paddingTop).toBeGreaterThanOrEqual(12);
    expect(itemStyle.paddingBottom).toBeGreaterThanOrEqual(12);
  } else {
    expect(itemStyle.height).toBeGreaterThanOrEqual(40);
    expect(itemStyle.height).toBeLessThanOrEqual(44);
    expect(itemStyle.paddingTop).toBeGreaterThanOrEqual(10);
    expect(itemStyle.paddingBottom).toBeGreaterThanOrEqual(10);
  }

  const popupBox = await popup.boundingBox();
  expect(popupBox).not.toBeNull();
  expect(popupBox!.x).toBeGreaterThanOrEqual(7);
  expect(popupBox!.x + popupBox!.width).toBeLessThanOrEqual(viewport!.width - 7);
});

test('Home guide teaches the right controls per input device', async ({ page, viewport }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /How to use Briklet/ }).click();

  const touchHints = page.locator('.touch-only-hint');
  const desktopHints = page.locator('.desktop-only-hint');
  const mobile = Boolean(viewport && viewport.width < 768);

  if (mobile) {
    // Touch users get the gesture tips, not the keyboard.
    await expect(touchHints).toBeVisible();
    await expect(desktopHints).toBeHidden();
    await expect(touchHints).toContainText('Long-press');
    await expect(touchHints).toContainText('Double-tap');
    await expect(touchHints).toContainText('Swipe');
  } else {
    // Desktop users get the status shortcuts and navigation keys.
    await expect(desktopHints).toBeVisible();
    await expect(touchHints).toBeHidden();
    await expect(desktopHints).toContainText('Hover a word');
    // Number keys walk the ladder 1–4, K / I jump to Known / Ignore.
    const statusKeys = desktopHints.getByTestId('guide-status-keys');
    for (const key of ['1', '2', '3', '4', 'K', 'I']) {
      await expect(statusKeys.getByText(key, { exact: true })).toHaveCount(1);
    }
    for (const label of ['Familiar', 'Learning', 'Solid', 'Known', 'Ignore']) {
      await expect(statusKeys).toContainText(label);
    }
  }

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

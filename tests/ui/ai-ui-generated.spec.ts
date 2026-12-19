import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * bai13-ui — generated learning surfaces (§22/§23/§25) with a mocked provider.
 *
 * No real key, no network: a synthetic session key is seeded and every
 * generation request is answered by a fixture. What is asserted is the actual
 * outgoing request body plus the rendered state (draft preservation, honest
 * inclusion labels, saved-position passage, local grading).
 */

const KEY = 'sk-or-v1-0123456789abcdef0123456789abcdef';
const CHAT_URL = '**/api/v1/chat/completions';

const baseState = () => ({
  schemaVersion: 8,
  settings: {
    uiLocale: 'en',
    homeLanguage: 'en',
    ai: {
      enabled: true,
      mode: 'own-key',
      provider: 'openrouter',
      openRouterModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      anthropicModel: 'claude-sonnet-4-5',
      translationTarget: 'en',
    },
  },
  languages: [{ id: 'en', name: 'English' }, { id: 'de', name: 'German' }],
  texts: [] as unknown[],
  vocabulary: {} as Record<string, unknown>,
});

const word = (id: string, text: string, language = 'en', translation = `${text} meaning`) => ({
  id, word: text, translation, language, status: 'learning-1', tags: [], createdAt: 1, updatedAt: 1,
});

const storyContent = (extra: string) => Array.from({ length: 13 }, (_, index) => `Sentence number ${index + 1} keeps the passage inside the medium budget and stays readable.`).join(' ') + ` ${extra}`;

function completion(content: string) {
  return JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] });
}

async function seed(page: Page, state: ReturnType<typeof baseState>) {
  await page.addInitScript(({ data, key }) => {
    localStorage.setItem('briklet_app_state', JSON.stringify(data));
    sessionStorage.clear();
    sessionStorage.setItem('briklet_ai_key_openrouter', key);
  }, { data: state, key: KEY });
}

async function openLibrary(page: Page) {
  await page.goto('/');
  await page.locator('nav').getByRole('button', { name: 'Library', exact: true }).first().click();
}

async function openVocabulary(page: Page) {
  await page.goto('/');
  await page.locator('nav').getByRole('button', { name: 'Vocabulary', exact: true }).first().click();
}

async function openReview(page: Page) {
  await page.goto('/');
  await page.locator('nav').getByRole('button', { name: /^Review/ }).first().click();
}

test('story: honest word usage, save and read opens the reader', async ({ page }) => {
  const state = baseState();
  state.vocabulary = {
    moon_en: word('moon_en', 'moon'),
    zebra_en: word('zebra_en', 'zebra', 'en', 'striped animal'),
  };
  const posted: string[] = [];
  await seed(page, state);
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: completion(JSON.stringify({
      title: 'A Night Walk',
      content: storyContent('The moon was bright above the quiet street.'),
    })) });
  });
  await openLibrary(page);
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('#story-topic').fill('a night walk');
  await page.getByRole('switch', { name: 'Use my due words' }).click();
  await page.getByRole('button', { name: 'Generate', exact: true }).click();

  await expect(page.locator('#story-title')).toHaveValue('A Night Walk');
  await expect(page.getByText('1 of 2 requested words found in this draft')).toBeVisible();
  await expect(page.getByTitle('Not found in exact form (striped animal)')).toHaveText('zebra');
  expect(posted.length).toBe(1);
  expect(posted[0]).toContain('moon');

  await page.getByRole('button', { name: 'Save and read' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('body')).toContainText('The moon was bright above the quiet street.');
});

test('story: going offline keeps the draft editable and savable, with no extra request', async ({ page }) => {
  const state = baseState();
  const posted: string[] = [];
  await seed(page, state);
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: completion(JSON.stringify({
      title: 'Offline Draft',
      content: storyContent('This draft must survive a lost connection.'),
    })) });
  });
  await openLibrary(page);
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await page.locator('#story-topic').fill('resilience');
  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.locator('#story-title')).toHaveValue('Offline Draft');

  await page.context().setOffline(true);
  await expect(page.getByText('AI is off or offline. This draft is kept and can still be edited and saved.')).toBeVisible();
  await expect(page.locator('#story-content')).toBeEditable();
  await expect(page.getByRole('button', { name: 'Save to Library' })).toBeEnabled();
  expect(posted.length).toBe(1);
  await page.getByRole('button', { name: 'Save to Library' }).click();
  await expect(page.locator('body')).toContainText('Offline Draft');
  await page.context().setOffline(false);
  expect(posted.length).toBe(1);
});

test('cards: passage comes from the saved reading position, with honest labels', async ({ page }) => {
  const state = baseState();
  const opening = 'OPENING MARKER. '.repeat(12);
  const middle = 'FILLER SENTENCE BEFORE THE POSITION. '.repeat(8);
  const saved = 'SAVED MARSH PARAGRAPH. The marsh birds were loud. ';
  const content = opening + middle + saved + 'LATER TEXT. '.repeat(30);
  const anchor = content.indexOf('SAVED MARSH');
  state.texts = [{
    id: 't1', title: 'A Long Walk', content, language: 'en', format: 'text', createdAt: 1, updatedAt: 2,
  }];
  (state as unknown as { readingProgress: unknown }).readingProgress = {
    t1: { chapterIndex: -1, scrollTop: 0, anchor, updatedAt: Date.now() },
  };
  const posted: string[] = [];
  await seed(page, state);
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: completion(JSON.stringify({
      cards: [
        { word: 'marsh', translation: 'wetland' },
        { word: 'probe', translation: 'investigation' },
        { word: 'Marsh', translation: 'wetland again' },
      ],
    })) });
  });
  await openVocabulary(page);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Generate cards with AI' }).click();
  await page.getByRole('button', { name: 'A passage from my library' }).click();
  await expect(page.getByText(/From your saved position/)).toBeVisible();
  const excerptBox = page.getByText('SAVED MARSH PARAGRAPH. The marsh birds were loud.');
  await expect(excerptBox).toBeVisible();

  await page.getByRole('button', { name: 'Generate', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'Include marsh', exact: true })).toBeVisible();
  expect(posted.length).toBe(1);
  expect(posted[0]).toContain('SAVED MARSH PARAGRAPH');
  expect(posted[0]).not.toContain('OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. OPENING MARKER. FILLER');

  await expect(page.getByText('In passage').first()).toBeVisible();
  await expect(page.getByText('Inspired')).toBeVisible();
  await expect(page.getByText('Repeat')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Include Marsh', exact: true })).toBeDisabled();
});

test('RTL: the story setup stays inside a 320px viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const state = baseState();
  state.settings.uiLocale = 'fa';
  await seed(page, state);
  await page.route(CHAT_URL, route => route.fulfill({ status: 200, contentType: 'application/json', body: completion('{}') }));
  await openLibrary(page);
  await page.getByRole('button', { name: 'Generate with AI' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
  expect(overflow).toBe(false);
  await expect(page.locator('#story-topic')).toBeVisible();
});

test('cloze: variants grade locally, offline practice continues, report removes the exercise', async ({ page }) => {
  const state = baseState();
  state.settings.homeLanguage = 'de';
  state.languages = [{ id: 'en', name: 'English' }, { id: 'de', name: 'German' }];
  state.vocabulary = {
    koffer_de: word('koffer_de', 'der Koffer', 'de', 'case'),
    reise_de: word('reise_de', 'die Reise', 'de', 'trip'),
  };
  const posted: string[] = [];
  await seed(page, state);
  await page.route(CHAT_URL, async (route: Route) => {
    posted.push(route.request().postData() ?? '');
    await route.fulfill({ status: 200, contentType: 'application/json', body: completion(JSON.stringify({
      exercises: [
        { prompt: 'Ich packe ______ ein.', answer: 'der Koffer', sourceWord: 'der Koffer', variants: ['den Koffer'] },
        { prompt: 'Die ______ beginnt.', answer: 'die Reise', sourceWord: 'die Reise' },
      ],
    })) });
  });
  await openReview(page);
  const innerPractice = page.getByRole('button', { name: 'Practice with AI' }).last();
  if (!(await innerPractice.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Practice with AI' }).first().click();
  }
  await page.getByRole('button', { name: 'Practice with AI' }).last().click();
  await page.getByRole('button', { name: 'Generate practice' }).click();

  await expect(page.locator('#cloze-answer')).toBeVisible();
  await page.locator('#cloze-answer').fill('den Koffer');
  await page.getByRole('button', { name: 'Check', exact: true }).click();
  await expect(page.getByText('Correct', { exact: true })).toBeVisible();

  await page.context().setOffline(true);
  await expect(page.getByText('AI is off or offline. You can still finish these exercises; grading stays on this device.')).toBeVisible();
  expect(posted.length).toBe(1);
  await page.getByRole('button', { name: 'Report issue' }).click();
  await expect(page.getByText('Exercise removed from this session. Nothing was sent to the provider.')).toBeVisible();
  await expect(page.locator('#cloze-answer')).toBeVisible();
  await page.context().setOffline(false);
  expect(posted.length).toBe(1);
});

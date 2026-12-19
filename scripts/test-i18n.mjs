// Unit tests for the UI localization layer: resource parity, missing-key fallback.
import { assert } from './test-helpers.mjs';
import i18n, { SUPPORTED_UI_LOCALES, isSupportedLocale } from '../src/i18n/index.ts';

const flatten = (obj, prefix = '') =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object'
      ? flatten(v, `${prefix}${k}.`)
      : [`${prefix}${k}`],
  );

const base = (key) => key.replace(/_(zero|one|two|few|many|other)$/, 'base');

const enKeys = new Set(flatten(i18n.getResourceBundle('en', 'common')).map(base));
const ruKeys = new Set(flatten(i18n.getResourceBundle('ru', 'common')).map(base));

assert(enKeys.size > 0 && ruKeys.size > 0, 'both locales expose a common bundle');
const missingInRu = [...enKeys].filter((k) => !ruKeys.has(k));
const missingInEn = [...ruKeys].filter((k) => !enKeys.has(k));
assert(missingInRu.length === 0, `RU is missing keys: ${missingInRu.join(', ')}`);
assert(missingInEn.length === 0, `EN is missing keys: ${missingInEn.join(', ')}`);

// No empty strings
const blanks = [];
const walkBlanks = (obj, prefix = '') => {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') walkBlanks(v, `${prefix}${k}.`);
    else if (typeof v === 'string' && v.trim() === '') blanks.push(`${prefix}${k}`);
  }
};
walkBlanks(i18n.getResourceBundle('en', 'common'));
walkBlanks(i18n.getResourceBundle('ru', 'common'));
assert(blanks.length === 0, `blank translations: ${blanks.join(', ')}`);

// Supported locales
assert(SUPPORTED_UI_LOCALES.includes('en'), 'en is a supported UI locale');
assert(SUPPORTED_UI_LOCALES.includes('ru'), 'ru is a supported UI locale');
assert(isSupportedLocale('ru'), 'isSupportedLocale accepts ru');
assert(isSupportedLocale('en-US') === false, 'language-only codes are not supported as-is');
assert(isSupportedLocale('xx') === false, 'unknown codes are rejected');
assert(isSupportedLocale(undefined) === false, 'undefined is rejected');

// Translation + interpolation
await i18n.changeLanguage('en');
assert(i18n.t('nav.home') === 'Home', 'en resolves nav.home');
assert(i18n.t('home.dashboardTitle') === 'Your reading', 'en resolves home.dashboardTitle');
assert(i18n.t('home.subtitle') === "Pick up where you left off, or review what's due.", 'en resolves home.subtitle');

await i18n.changeLanguage('ru');
assert(i18n.t('nav.home') === 'Главная', 'ru resolves nav.home');
assert(i18n.t('home.dashboardTitle') === 'Ваше чтение', 'ru resolves home.dashboardTitle');
assert(i18n.t('home.subtitle') === 'Продолжите чтение или повторите то, что пора.', 'ru resolves home.subtitle');

// Missing keys
i18n.addResourceBundle('en', 'common', { __probe: 'English only' }, true, true);
await i18n.changeLanguage('ru');
assert(i18n.t('__probe') === 'English only', 'a RU miss falls back to the EN string');


// Check real call sites, including keys with English defaults: parity alone
// cannot catch a key that is missing from BOTH resource bundles.
const { readFileSync, readdirSync } = await import('node:fs');
const ts = (await import('typescript')).default;
const sourceFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const path = `${dir}/${entry.name}`;
  return entry.isDirectory() ? sourceFiles(path) : /\.tsx?$/.test(path) ? [path] : [];
});
const used = new Set();
for (const path of sourceFiles('src')) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const visit = node => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fn = node.expression.text;
      const arg = node.arguments[fn === 'chatText' ? 1 : 0];
      if ((fn === 't' || fn === 'chatText' || fn === 'chrome') && arg && ts.isStringLiteral(arg)) {
        // `chrome` is the i18n `t` in BrikkyChatDialog (its local `t` is chatText),
        // so its keys are already fully qualified. AiModelPicker's local `t` is
        // chatText as well.
        const chatFile = path.endsWith('BrikkyChatDialog.tsx') || path.endsWith('AiModelPicker.tsx');
        const prefix = fn === 'chrome' ? '' : (fn === 'chatText' || chatFile ? 'chat.' : '');
        used.add(`${prefix}${arg.text}`);
      }
    }
    // Domain logic supplies notification, XP, and achievement keys indirectly.
    if (ts.isStringLiteral(node) && /^(gamification|toasts)\.[a-zA-Z]/.test(node.text)) used.add(node.text);
    // Key tables passed through `t(variable)` (e.g. the guide's content map)
    // are invisible to the call-site scan above — treat any namespaced literal
    // as a used key so a typo in a key table fails here too.
    if (ts.isStringLiteral(node) && /^(nav|common|app|home|library|reading|vocab|review|stats|settings|dialogs|guide|chat|toasts|gamification|aiStory|aiCards|aiCloze|aiRoleplay)\.[a-zA-Z0-9_.]+$/.test(node.text)) used.add(node.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
}
for (const category of ['streak', 'words', 'review', 'level', 'special']) used.add(`gamification.categories.${category}`);
for (const greeting of ['morning', 'afternoon', 'evening', 'night']) used.add(`home.greeting.${greeting}`);
for (const lng of ['en', 'ru']) {
  for (const key of used) {
    for (const count of [1, 2, 5, 21]) {
      assert(i18n.exists(key, { lng, fallbackLng: false, count }), `${lng} missing used key: ${key} (count ${count})`);
    }
  }
}
// Interpolated values and Russian plural forms must resolve, not just exist.
assert(i18n.t('home.level', { lng: 'en', level: 4 }) === 'Level 4', 'level includes its value');
assert(i18n.t('home.streakDays', { lng: 'ru', count: 1 }) === '1 день подряд', 'RU singular');
assert(i18n.t('home.streakDays', { lng: 'ru', count: 2 }) === '2 дня подряд', 'RU few');
assert(i18n.t('home.streakDays', { lng: 'ru', count: 5 }) === '5 дней подряд', 'RU many');
for (const [count, word] of [[1, 'слово'], [2, 'слова'], [5, 'слов'], [11, 'слов'], [21, 'слово'], [22, 'слова']]) {
  assert(i18n.t('vocab.wordsLabel', { lng: 'ru', count }) === word, `RU mobile vocabulary count ${count}`);
  assert(i18n.t('toasts.exportedCsv', { lng: 'ru', count }) === `Экспортировано ${count} ${word} в CSV`, `RU CSV export count ${count}`);
}
assert(i18n.t('vocab.wordsLabel', { lng: 'en', count: 1 }) === 'word', 'EN singular vocabulary count');
assert(i18n.t('vocab.wordsLabel', { lng: 'en', count: 2 }) === 'words', 'EN plural vocabulary count');
assert(i18n.t('toasts.exportedCsv', { lng: 'en', count: 1 }) === 'Exported 1 word to CSV', 'EN singular CSV export count');
assert(i18n.t('toasts.exportedCsv', { lng: 'en', count: 2 }) === 'Exported 2 words to CSV', 'EN plural CSV export count');
for (const [count, word] of [[1, 'слово'], [2, 'слова'], [5, 'слов'], [11, 'слов'], [21, 'слово'], [22, 'слова']]) {
  assert(i18n.t('stats.wordsAdded', { lng: 'ru', count }) === `${count} ${word} добавлено · за 14 дней`, `RU stats added count ${count}`);
}
console.log(`Verified ${used.size} source translation keys in both locales`);

// --- No untranslated user-facing literals ----------------------------------
// Key parity alone let whole screens ship in English, so walk every .tsx and
// fail on a visible string (or an accessible name) that bypasses t()/chatText().
// Only genuinely non-translatable literals are allowed: keyboard chords, unit
// symbols, brand names, and data-format tokens.
const ALLOWED_LITERALS = new Set([
  'Space', 'Esc', 'ESC', 'K', 'I', '⌘K', 'Ctrl K', '←', '→',
  'https://...', 'serif', 'px', 'XP', 'v1.0.0',
  'Briklet', 'OpenRouter', 'Anthropic', 'EPUB', 'FB2', 'HTML', 'CSV',
  'KB', 'MB', 'GB',
]);
const FACE_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt']);
const isTranslationCall = (node) =>
  !!node && ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
  (node.expression.text === 't' || node.expression.text === 'chatText' || node.expression.text === 'chrome');
const isTranslatedExpression = (node) => {
  let n = node;
  while (n && ts.isParenthesizedExpression(n)) n = n.expression;
  if (!n) return false;
  if (isTranslationCall(n)) return true;
  // `cond ? t(...) : t(...)` is fully translated.
  return ts.isConditionalExpression(n) &&
    isTranslatedExpression(n.whenTrue) && isTranslatedExpression(n.whenFalse);
};
const untranslated = [];
for (const path of sourceFiles('src').filter(p => p.endsWith('.tsx'))) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const line = (node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const visit = (node) => {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(/\s+/g, ' ').trim();
      if (/[A-Za-z]/.test(text) && !ALLOWED_LITERALS.has(text)) {
        untranslated.push(`${path}:${line(node)} visible text ${JSON.stringify(text.slice(0, 48))}`);
      }
    }
    if (ts.isJsxAttribute(node) && FACE_ATTRS.has(node.name.getText(source))) {
      const init = node.initializer;
      if (init && ts.isStringLiteral(init) && /[A-Za-z]/.test(init.text) && !ALLOWED_LITERALS.has(init.text)) {
        untranslated.push(`${path}:${line(node)} ${node.name.getText(source)}=${JSON.stringify(init.text.slice(0, 48))}`);
      }
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) &&
        ['addToast', 'confirm', 'alert'].includes(node.expression.text) &&
        !isTranslatedExpression(node.arguments[0])) {
      untranslated.push(`${path}:${line(node)} ${node.expression.text}(${node.arguments[0]?.getText(source).slice(0, 48)})`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
assert(
  untranslated.length === 0,
  `untranslated user-facing strings:\n  ${untranslated.join('\n  ')}`,
);


// Interpolated namespaces must use i18next double braces: a single-brace
// {name} is rendered literally in the UI. The settings.* strings that show
// "{word}" are literal examples of a URL template, not interpolation.
const singleBracePlaceholders = [];
const walkPlaceholders = (obj, prefix = '') => {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === 'object') walkPlaceholders(v, `${prefix}${k}.`);
    else if (typeof v === 'string') {
      const withoutDouble = v.replace(/\{\{[^}]*\}\}/g, '');
      if (/\{[a-zA-Z_][a-zA-Z0-9_]*\}/.test(withoutDouble)) singleBracePlaceholders.push(`${prefix}${k}`);
    }
  }
};
for (const locale of ['en', 'ru']) {
  const bundle = i18n.getResourceBundle(locale, 'common');
  for (const namespace of ['aiStory', 'aiCards', 'aiCloze', 'aiRoleplay']) {
    if (bundle[namespace]) walkPlaceholders(bundle[namespace], `${namespace}.`);
  }
}
assert(
  singleBracePlaceholders.length === 0,
  `single-brace placeholders render literally (use {{name}}): ${singleBracePlaceholders.join(', ')}`,
);

// R4: the user-facing "home language" concept is gone (spec 2026-12-15):
// its three keys removed from BOTH locales, remaining copy rewritten.
// settings.homeLanguage stays in storage as an invisible legacy default.
{
  const en = i18n.getResourceBundle('en', 'common');
  const ru = i18n.getResourceBundle('ru', 'common');
  for (const [label, bundle] of [['EN', en], ['RU', ru]]) {
    for (const gone of ['homeLanguagePlaceholder', 'homeBadge', 'makeHome']) {
      assert(!(gone in bundle.settings), `${label}: settings.${gone} removed (R4)`);
    }
  }
  assert(en.settings.languagesDesc === 'Add, edit, or remove the languages you are learning.', 'EN languagesDesc rewritten without home language');
  assert(ru.settings.languagesDesc === 'Добавляй, изменяй и удаляй изучаемые языки.', 'RU languagesDesc rewritten without home language');
  assert(en.chat.translateIntoHelp === 'AI translations fill the word card in this language.', 'EN translateIntoHelp rewritten without home language');
  assert(ru.chat.translateIntoHelp === 'ИИ-перевод подставляет перевод в карточку слова на этом языке.', 'RU translateIntoHelp rewritten without home language');
  // Review undo (2026-12-15): Back + Back-to-previous keys in BOTH locales.
  assert(en.review.back === 'Back', 'EN review.back present');
  assert(ru.review.back === 'Назад', 'RU review.back present');
  assert(en.review.backToPrevious === 'Back to previous card', 'EN review.backToPrevious present');
  assert(ru.review.backToPrevious === 'Вернуться к предыдущей карточке', 'RU review.backToPrevious present');
}

console.log('ALL I18N ASSERTIONS PASSED ✅');

// Adapter between the canonical state file and the shared pure
// src/lib/*.ts selectors (Batch B2, ARCH 4.4/4.7). Read-only: validates
// the loaded blob with isValidBackupState, rejects future schema
// versions, runs migrateState in memory only, and exposes builders for
// the 8 Phase 1 read tools. Review eligibility and SRS semantics are
// never re-implemented here — selectReviewQueue / isEntryReviewEligible
// / isDue / countVocabulary / foldForLookup are imported directly.

import { isValidBackupState } from '../../src/lib/backup.ts';
import { chapterPlainText } from '../../src/lib/chapterHtml.ts';
import { excerptFromOffset } from '../../src/lib/ai/contextBuilder.ts';
import { CURRENT_SCHEMA_VERSION, migrateState } from '../../src/lib/migrations.ts';
import {
  isEntryReviewEligible,
  normalizeReviewStatusFilter,
  selectReviewQueue,
} from '../../src/lib/reviewQueue.ts';
import { isDue } from '../../src/lib/srs.ts';
import {
  buildFamilyIndex,
  countVocabulary,
  foldForLookup,
  reviewPolicyForLanguage,
} from '../../src/lib/vocab.ts';
import { effectiveLanguages } from './config.mjs';
import { McpError } from './envelope.mjs';
import { readState } from './stateStore.mjs';

export const ITEM_STRING_CAP = 1000;
export const TITLE_STRING_CAP = 200;
export const TAG_STRING_CAP = 64;
export const MAX_TAGS = 50;
export const MAX_FORMS = 20;

function finiteOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function finiteOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Truncate a string field, recording the path when anything was cut. */
export function truncateField(value, maxChars, path, truncatedFields) {
  if (typeof value !== 'string') return value;
  if (value.length <= maxChars) return value;
  truncatedFields.push(path);
  return value.slice(0, maxChars);
}

function truncateLabel(value, maxChars = 100) {
  if (typeof value !== 'string') return '';
  return value.length > maxChars ? value.slice(0, maxChars) : value;
}

/**
 * Load, validate and migrate the canonical state read-only.
 * Future schema versions fail closed with STATE_UNSUPPORTED; malformed
 * shapes fail with STATE_INVALID (no content details in either case).
 */
export function loadMcpState(options = {}) {
  const stateOptions = options.stateFile
    ? { stateFileArg: options.stateFile }
    : options.statePath
      ? { statePath: options.statePath }
      : options.homeDir
        ? { homeDir: options.homeDir, expectedUid: options.expectedUid, maxBytes: options.maxBytes }
        : { expectedUid: options.expectedUid, maxBytes: options.maxBytes };
  const loaded = readState(stateOptions);
  const raw = loaded.state;
  const schemaVersion = raw && typeof raw === 'object' ? raw.schemaVersion : undefined;
  if (schemaVersion !== undefined) {
    if (typeof schemaVersion !== 'number'
      || !Number.isFinite(schemaVersion)
      || !Number.isInteger(schemaVersion)
      || schemaVersion < 1) {
      throw new McpError('STATE_INVALID', 'State schema version is invalid.');
    }
    if (schemaVersion > CURRENT_SCHEMA_VERSION) {
      throw new McpError('STATE_UNSUPPORTED', 'State schema version is newer than this server supports.', {
        schemaVersion,
        currentSchemaVersion: CURRENT_SCHEMA_VERSION,
      });
    }
  }
  if (!isValidBackupState(raw)) {
    throw new McpError('STATE_INVALID', 'State file failed validation.');
  }
  const migrated = migrateState(raw);
  if (!migrated) {
    throw new McpError('STATE_INVALID', 'State file failed validation.');
  }
  return { state: migrated, revision: loaded.revision, statePath: loaded.statePath };
}

export function configuredLanguageIds(state) {
  const languages = Array.isArray(state?.languages) ? state.languages : [];
  return languages
    .map((language) => (language && typeof language.id === 'string' ? language.id : null))
    .filter((id) => id !== null && id.length > 0);
}

export function effectiveLanguageIds(config, state) {
  return effectiveLanguages(config, configuredLanguageIds(state));
}

export function languageConfigMap(state) {
  const map = new Map();
  for (const language of Array.isArray(state?.languages) ? state.languages : []) {
    if (language && typeof language.id === 'string') map.set(language.id, language);
  }
  return map;
}

/**
 * Resolve a caller-requested language against the effective set.
 * Absent/'all' means every effective language; a specific language
 * outside the effective set is rejected, never silently widened.
 */
export function resolveLanguageRequest(requested, effectiveIds) {
  if (requested === undefined || requested === null || requested === 'all') {
    return { kind: 'all', languages: [...effectiveIds] };
  }
  if (effectiveIds.includes(requested)) {
    return { kind: 'one', language: requested, languages: [requested] };
  }
  throw new McpError('LANGUAGE_NOT_ALLOWED', 'MCP language is not allowed.');
}

export function compareVocabEntries(a, b) {
  const byWord = foldForLookup(a.entry.word ?? '', a.entry.language)
    .localeCompare(foldForLookup(b.entry.word ?? '', b.entry.language));
  return byWord !== 0 ? byWord : a.key.localeCompare(b.key);
}

/** [key, entry] pairs in the shared deterministic fold order. */
export function sortedVocabularyEntries(vocabulary) {
  const pairs = Object.entries(vocabulary ?? {})
    .filter(([, entry]) => entry && typeof entry === 'object')
    .map(([key, entry]) => ({ key, entry }));
  pairs.sort(compareVocabEntries);
  return pairs;
}

export function buildFamilyContext(state) {
  const vocabulary = state?.vocabulary ?? {};
  const byIdLanguage = new Map();
  for (const entry of Object.values(vocabulary)) {
    if (entry && typeof entry.id === 'string' && entry.id.length > 0 && typeof entry.language === 'string') {
      const mapKey = `${entry.id}\u0000${entry.language}`;
      if (!byIdLanguage.has(mapKey)) byIdLanguage.set(mapKey, entry);
    }
  }
  return { vocabulary, family: buildFamilyIndex(vocabulary), byIdLanguage };
}

function resolveParentEntry(entry, ctx) {
  if (typeof entry.parentId === 'string' && entry.parentId.length > 0) {
    return ctx.byIdLanguage.get(`${entry.parentId}\u0000${entry.language}`) ?? null;
  }
  return null;
}

/**
 * Build one flat vocabulary item (ARCH 4.7) with bounded strings.
 * Truncated field paths are appended to ctx.truncatedFields using the
 * caller-supplied base path (an index path, never raw learner keys).
 */
export function buildVocabularyItem(key, entry, ctx, basePath) {
  const truncatedFields = ctx.truncatedFields;
  const parent = resolveParentEntry(entry, ctx);
  const item = {
    id: typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : key,
    word: truncateField(entry.word ?? '', ITEM_STRING_CAP, `${basePath}.word`, truncatedFields),
    translation: truncateField(
      entry.translation ?? '',
      ITEM_STRING_CAP,
      `${basePath}.translation`,
      truncatedFields,
    ),
    language: entry.language,
    status: entry.status,
    tags: [],
    srs: {},
    due: isDue(entry, ctx.now),
    reviewEligible: isEntryReviewEligible(
      key,
      ctx.vocabulary,
      reviewPolicyForLanguage(ctx.settings ?? undefined, entry.language),
      ctx.family,
    ),
    createdAt: finiteOrNull(entry.createdAt),
    updatedAt: finiteOrNull(entry.updatedAt),
  };
  if (typeof entry.definition === 'string') {
    item.definition = truncateField(entry.definition, ITEM_STRING_CAP, `${basePath}.definition`, truncatedFields);
  }
  const tags = Array.isArray(entry.tags) ? entry.tags : [];
  if (tags.length > MAX_TAGS) truncatedFields.push(`${basePath}.tags`);
  item.tags = tags.slice(0, MAX_TAGS).map((tag, i) => truncateField(
    typeof tag === 'string' ? tag : String(tag ?? ''),
    TAG_STRING_CAP,
    `${basePath}.tags[${i}]`,
    truncatedFields,
  ));
  if (typeof entry.parentId === 'string' && entry.parentId.length > 0) {
    item.parentId = entry.parentId;
  }
  const parentWord = typeof entry.parentWord === 'string' && entry.parentWord.length > 0
    ? entry.parentWord
    : (parent && typeof parent.word === 'string' ? parent.word : null);
  if (parentWord !== null) {
    item.parentWord = truncateField(parentWord, ITEM_STRING_CAP, `${basePath}.parentWord`, truncatedFields);
  }
  if (Array.isArray(entry.forms) && entry.forms.length > 0) {
    if (entry.forms.length > MAX_FORMS) truncatedFields.push(`${basePath}.forms`);
    item.forms = entry.forms.slice(0, MAX_FORMS).map((form, i) => {
      const out = {
        form: truncateField(
          typeof form?.form === 'string' ? form.form : '',
          200,
          `${basePath}.forms[${i}].form`,
          truncatedFields,
        ),
      };
      if (typeof form?.sourceTextId === 'string') out.sourceTextId = form.sourceTextId;
      if (typeof form?.context === 'string') {
        out.context = truncateField(form.context, 300, `${basePath}.forms[${i}].context`, truncatedFields);
      }
      return out;
    });
  }
  if (typeof entry.usageContext === 'string') {
    item.usageContext = truncateField(
      entry.usageContext,
      ITEM_STRING_CAP,
      `${basePath}.usageContext`,
      truncatedFields,
    );
  }
  if (typeof entry.sourceTextId === 'string' && entry.sourceTextId.length > 0) {
    item.sourceTextId = entry.sourceTextId;
  }
  for (const field of ['repetitions', 'interval', 'easeFactor', 'dueAt', 'lastReviewedAt']) {
    if (typeof entry[field] === 'number' && Number.isFinite(entry[field])) {
      item.srs[field] = entry[field];
    }
  }
  return item;
}

function entriesForLanguages(pairs, languageSet) {
  return pairs.filter(({ entry }) => languageSet.has(entry.language));
}

function countsFor(pairs) {
  const counts = countVocabulary(pairs.map(({ entry }) => entry));
  return {
    total: counts.total,
    learning: counts.learning,
    new: counts.newCount,
    known: counts.known,
    ignored: counts.ignored,
  };
}

/** One shared selector call over an effective-language-filtered vocab. */
export function selectQueueFor(state, { effectiveIds, language, status, dueOnly, now }) {
  const languageSet = new Set(effectiveIds);
  const filtered = {};
  for (const [key, entry] of Object.entries(state.vocabulary ?? {})) {
    if (entry && languageSet.has(entry.language)) filtered[key] = entry;
  }
  const configs = languageConfigMap(state);
  const languages = effectiveIds.map((id) => configs.get(id) ?? { id, name: id });
  return selectReviewQueue({
    vocabulary: filtered,
    settings: state.settings ?? undefined,
    preferences: {
      reviewLanguage: language ?? 'all',
      reviewStatus: status,
      reviewDueOnly: dueOnly,
      reviewSessionLimit: 0,
    },
    languages,
    now,
  });
}

export function buildLearningProfile(state, { effectiveIds, requested, now }) {
  const pairs = sortedVocabularyEntries(state.vocabulary);
  const queue = selectQueueFor(state, {
    effectiveIds,
    language: requested?.kind === 'one' ? requested.language : 'all',
    status: 'all',
    dueOnly: false,
    now,
  });
  const dueByLanguage = new Map();
  for (const key of queue.dueKeys) {
    const entry = state.vocabulary[key];
    if (entry) dueByLanguage.set(entry.language, (dueByLanguage.get(entry.language) ?? 0) + 1);
  }
  const scopedLanguages = requested?.kind === 'one' ? [requested.language] : [...effectiveIds];
  const scopedPairs = entriesForLanguages(pairs, new Set(scopedLanguages));
  const counts = { ...countsFor(scopedPairs), due: queue.counts.due };
  const configMap = languageConfigMap(state);
  const perLanguage = scopedLanguages.map((id) => ({
    language: id,
    ...countsFor(entriesForLanguages(pairs, new Set([id]))),
    due: dueByLanguage.get(id) ?? 0,
    policy: reviewPolicyForLanguage(state.settings ?? undefined, id),
  }));
  const languages = effectiveIds.map((id) => ({
    id,
    name: typeof configMap.get(id)?.name === 'string' ? configMap.get(id).name : id,
    reviewPolicy: reviewPolicyForLanguage(state.settings ?? undefined, id),
  }));
  const data = { languages, counts, perLanguage };
  if (typeof state.settings?.homeLanguage === 'string' && state.settings.homeLanguage.length > 0) {
    data.homeLanguage = state.settings.homeLanguage;
  }
  return { data };
}

export function deriveReadingStatus(state, text) {
  const progress = state?.readingProgress?.[text?.id];
  if (progress && (
    progress.status === 'not-started'
    || progress.status === 'in-progress'
    || progress.status === 'completed'
  )) {
    return progress.status;
  }
  const percent = finiteOrNull(progress?.progressPercent);
  if (percent !== null && percent >= 100) return 'completed';
  if (percent !== null && percent > 0) return 'in-progress';
  return 'not-started';
}

export function buildLearningStatistics(state, { effectiveIds, now }) {
  const pairs = sortedVocabularyEntries(state.vocabulary);
  const languageSet = new Set(effectiveIds);
  const vocabPairs = entriesForLanguages(pairs, languageSet);
  const texts = (Array.isArray(state.texts) ? state.texts : [])
    .filter((text) => text && languageSet.has(text.language));
  const readingCounts = (list) => {
    let inProgress = 0;
    let completed = 0;
    for (const text of list) {
      const status = deriveReadingStatus(state, text);
      if (status === 'in-progress') inProgress += 1;
      else if (status === 'completed') completed += 1;
    }
    return { readingInProgress: inProgress, readingCompleted: completed };
  };
  const dayMs = 24 * 60 * 60 * 1000;
  let reviewedLast7Days = 0;
  let reviewedLast30Days = 0;
  for (const { entry } of vocabPairs) {
    const at = finiteOrNull(entry.lastReviewedAt);
    if (at === null) continue;
    if (at >= now - 7 * dayMs) reviewedLast7Days += 1;
    if (at >= now - 30 * dayMs) reviewedLast30Days += 1;
  }
  const byLanguage = effectiveIds.map((id) => {
    const langTexts = texts.filter((text) => text.language === id);
    return {
      language: id,
      ...countsFor(entriesForLanguages(pairs, new Set([id]))),
      texts: langTexts.length,
      ...readingCounts(langTexts),
    };
  });
  const gamification = state.gamification ?? {};
  const dailyGoal = gamification.goals?.daily ?? {};
  return {
    data: {
      totals: (() => {
        const c = countsFor(vocabPairs);
        return {
          vocabulary: c.total,
          learning: c.learning,
          new: c.new,
          known: c.known,
          ignored: c.ignored,
          texts: texts.length,
          ...readingCounts(texts),
        };
      })(),
      byLanguage,
      reviewActivity: { reviewedLast7Days, reviewedLast30Days },
      gamification: {
        enabled: gamification.settings?.enabled === true,
        streakCurrent: finiteOrZero(gamification.streak?.current),
        streakLongest: finiteOrZero(gamification.streak?.longest),
        xpTotal: finiteOrZero(gamification.xp?.total),
        level: finiteOrZero(gamification.xp?.level),
        dailyGoal: {
          type: typeof dailyGoal.type === 'string' ? dailyGoal.type : 'review_cards',
          current: finiteOrZero(dailyGoal.current),
          target: finiteOrZero(dailyGoal.target),
          completed: dailyGoal.completed === true,
        },
      },
    },
  };
}

/** Metadata-only library item: never content/html/cover/font/source fields. */
export function buildLibraryItem(state, text, truncatedFields, basePath) {
  const progress = state?.readingProgress?.[text.id];
  const item = {
    id: text.id,
    title: truncateField(text.title ?? '', TITLE_STRING_CAP, `${basePath}.title`, truncatedFields),
    language: text.language,
    format: typeof text.format === 'string' && text.format.length > 0 ? text.format : 'text',
    chapterCount: Array.isArray(text.chapters) ? text.chapters.length : 0,
    createdAt: finiteOrNull(text.createdAt),
    updatedAt: finiteOrNull(text.updatedAt),
    readingStatus: deriveReadingStatus(state, text),
  };
  if (typeof text.author === 'string' && text.author.length > 0) {
    item.author = truncateField(text.author, TITLE_STRING_CAP, `${basePath}.author`, truncatedFields);
  }
  const percent = finiteOrNull(progress?.progressPercent);
  if (percent !== null) item.progressPercent = percent;
  const lastOpenedAt = finiteOrNull(progress?.updatedAt);
  if (lastOpenedAt !== null) item.lastOpenedAt = lastOpenedAt;
  return item;
}

export function buildReadingContext(state, text, { chapterIndex, maxChars }) {
  const progress = state?.readingProgress?.[text.id];
  const chapters = Array.isArray(text.chapters) ? text.chapters : [];
  const totalChapters = chapters.length;
  const index = chapterIndex ?? finiteOrZero(progress?.chapterIndex);
  if (!Number.isInteger(index) || index < 0 || (totalChapters > 0 ? index >= totalChapters : index !== 0)) {
    throw new McpError('VALIDATION_ERROR', 'chapterIndex is out of range for this text.');
  }
  const plain = totalChapters > 0
    ? chapterPlainText(chapters[index]?.html ?? '')
    : (typeof text.content === 'string' ? text.content : '');
  const anchorRaw = finiteOrNull(progress?.anchor) ?? finiteOrNull(progress?.furthestAnchor) ?? 0;
  const anchor = Math.max(0, Math.floor(anchorRaw));
  const excerpt = excerptFromOffset(plain, anchor, maxChars);
  const truncatedFields = [];
  const textMeta = {
    id: text.id,
    title: truncateField(text.title ?? '', TITLE_STRING_CAP, '$.text.title', truncatedFields),
    language: text.language,
    chapterIndex: index,
    totalChapters,
  };
  if (typeof text.author === 'string' && text.author.length > 0) {
    textMeta.author = truncateField(text.author, TITLE_STRING_CAP, '$.text.author', truncatedFields);
  }
  if (totalChapters > 0 && typeof chapters[index]?.title === 'string') {
    textMeta.chapterTitle = truncateField(
      chapters[index].title,
      TITLE_STRING_CAP,
      '$.text.chapterTitle',
      truncatedFields,
    );
  }
  let reading = null;
  if (progress && typeof progress === 'object') {
    reading = { status: deriveReadingStatus(state, text) };
    const percent = finiteOrNull(progress.progressPercent);
    if (percent !== null) reading.progressPercent = percent;
    const anchorValue = finiteOrNull(progress.anchor);
    if (anchorValue !== null) reading.anchor = anchorValue;
    const furthest = finiteOrNull(progress.furthestAnchor);
    if (furthest !== null) reading.furthestAnchor = furthest;
    const updatedAt = finiteOrNull(progress.updatedAt);
    if (updatedAt !== null) reading.lastOpenedAt = updatedAt;
  }
  return {
    data: { text: textMeta, reading, excerpt },
    truncatedFields,
  };
}

export function buildRecentActivity(state, { effectiveIds, since }) {
  const languageSet = new Set(effectiveIds);
  const events = [];
  const textsById = new Map();
  for (const text of Array.isArray(state.texts) ? state.texts : []) {
    if (text && typeof text.id === 'string') textsById.set(text.id, text);
  }
  const push = (event) => {
    if (since !== undefined && event.at < since) return;
    events.push(event);
  };
  for (const [key, entry] of Object.entries(state.vocabulary ?? {})) {
    if (!entry || !languageSet.has(entry.language)) continue;
    const refId = typeof entry.id === 'string' && entry.id.length > 0 ? entry.id : key;
    const label = truncateLabel(entry.word ?? '');
    const createdAt = finiteOrNull(entry.createdAt);
    const updatedAt = finiteOrNull(entry.updatedAt);
    if (createdAt !== null) {
      push({ kind: 'vocabulary_added', at: createdAt, language: entry.language, refId, label });
    }
    if (updatedAt !== null && (createdAt === null || updatedAt > createdAt)) {
      push({ kind: 'vocabulary_updated', at: updatedAt, language: entry.language, refId, label });
    }
    const reviewedAt = finiteOrNull(entry.lastReviewedAt);
    if (reviewedAt !== null) {
      push({ kind: 'reviewed', at: reviewedAt, language: entry.language, refId, label });
    }
  }
  for (const text of textsById.values()) {
    if (!languageSet.has(text.language)) continue;
    const label = truncateLabel(text.title ?? '');
    const createdAt = finiteOrNull(text.createdAt);
    const updatedAt = finiteOrNull(text.updatedAt);
    if (createdAt !== null) {
      push({ kind: 'text_added', at: createdAt, language: text.language, refId: text.id, label });
    }
    if (updatedAt !== null && (createdAt === null || updatedAt > createdAt)) {
      push({ kind: 'text_updated', at: updatedAt, language: text.language, refId: text.id, label });
    }
  }
  for (const [textId, progress] of Object.entries(state.readingProgress ?? {})) {
    const text = textsById.get(textId);
    if (!text || !languageSet.has(text.language)) continue;
    const at = finiteOrNull(progress?.updatedAt);
    if (at === null) continue;
    push({
      kind: 'reading_progress',
      at,
      language: text.language,
      refId: textId,
      label: truncateLabel(text.title ?? ''),
    });
  }
  events.sort((a, b) => (b.at - a.at)
    || a.kind.localeCompare(b.kind)
    || String(a.refId).localeCompare(String(b.refId)));
  return events;
}

/** Folded substring search across entry text fields (ARCH 4.7 priority). */
export function searchVocabulary(state, { query, effectiveIds, limit, now }) {
  const languageSet = new Set(effectiveIds);
  const ctx = { ...buildFamilyContext(state), settings: state.settings, now, truncatedFields: [] };
  const ranked = [];
  for (const { key, entry } of sortedVocabularyEntries(state.vocabulary)) {
    if (!languageSet.has(entry.language)) continue;
    const foldedQuery = foldForLookup(query, entry.language);
    if (foldedQuery.length === 0) continue;
    const parent = resolveParentEntry(entry, ctx);
    const parentWord = typeof entry.parentWord === 'string' && entry.parentWord.length > 0
      ? entry.parentWord
      : (parent && typeof parent.word === 'string' ? parent.word : '');
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const forms = Array.isArray(entry.forms) ? entry.forms : [];
    let rank = -1;
    let match = null;
    const wordFolded = foldForLookup(entry.word ?? '', entry.language);
    if (wordFolded.startsWith(foldedQuery)) { rank = 0; match = 'word'; }
    else if (wordFolded.includes(foldedQuery)) { rank = 1; match = 'word'; }
    else if (foldForLookup(entry.translation ?? '', entry.language).includes(foldedQuery)) { rank = 2; match = 'translation'; }
    else if (foldForLookup(entry.definition ?? '', entry.language).includes(foldedQuery)) { rank = 3; match = 'definition'; }
    else if (tags.some((tag) => foldForLookup(String(tag ?? ''), entry.language).includes(foldedQuery))) { rank = 4; match = 'tag'; }
    else if (foldForLookup(parentWord, entry.language).includes(foldedQuery)) { rank = 5; match = 'parent'; }
    else if (forms.some((form) => foldForLookup(form?.form ?? '', entry.language).includes(foldedQuery))) { rank = 6; match = 'form'; }
    if (rank < 0) continue;
    ranked.push({ key, entry, rank, match });
  }
  ranked.sort((a, b) => (a.rank - b.rank)
    || (finiteOrZero(b.entry.updatedAt) - finiteOrZero(a.entry.updatedAt))
    || a.key.localeCompare(b.key));
  const truncatedFields = [];
  ctx.truncatedFields = truncatedFields;
  const matches = ranked.slice(0, limit).map(({ key, entry, match }, i) => {
    const item = buildVocabularyItem(key, entry, ctx, `$.matches[${i}]`);
    item.match = match;
    return item;
  });
  return { matches, totalMatches: ranked.length, truncatedFields };
}

/**
 * Gate a candidate post-mutation state (Batch C2b): future schema
 * versions are STATE_UNSUPPORTED, anything failing the shared backup
 * validation is rejected before the candidate may be written.
 */
export function validateCandidateState(candidate) {
  const schemaVersion = candidate && typeof candidate === 'object'
    ? candidate.schemaVersion
    : undefined;
  if (typeof schemaVersion === 'number' && schemaVersion > CURRENT_SCHEMA_VERSION) {
    throw new McpError('STATE_UNSUPPORTED', 'State schema version is newer than this server supports.', {
      schemaVersion,
      currentSchemaVersion: CURRENT_SCHEMA_VERSION,
    });
  }
  if (!isValidBackupState(candidate)) {
    throw new McpError('VALIDATION_ERROR', 'Resulting state failed validation.');
  }
  return candidate;
}

/** Find a vocabulary entry by id (deterministic key order), or null. */
export function findVocabularyEntryById(state, id) {
  const vocabulary = state?.vocabulary ?? {};
  for (const key of Object.keys(vocabulary).sort()) {
    const entry = vocabulary[key];
    if (entry && entry.id === id) return { key, entry };
  }
  return null;
}

/** Find a text by id, or null. */
export function findTextById(state, id) {
  const texts = Array.isArray(state?.texts) ? state.texts : [];
  return texts.find((text) => text && text.id === id) ?? null;
}

export { normalizeReviewStatusFilter };

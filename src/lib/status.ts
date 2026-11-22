import type { LearningStatus } from '../types';

/** Canonical display order of the learning ladder (also the review progression). */
export const statusOrder: LearningStatus[] = [
  'new',
  'learning-1',
  'learning-2',
  'learning-3',
  'known',
  'ignore',
];

export const statusLabels: Record<LearningStatus, string> = {
  'new': 'New',
  'learning-1': 'Familiar',
  'learning-2': 'Learning',
  'learning-3': 'Solid',
  'known': 'Known',
  'ignore': 'Ignore',
};

/**
 * i18next key suffix under `common.status` for each value — the translated
 * equivalents of `statusLabels` for UI surfaces. Locale-free (lib) so views
 * can build `t(`common.status.${statusLabelKey[status]}`)`.
 */
export const statusLabelKey: Record<LearningStatus, string> = {
  'new': 'new',
  'learning-1': 'learning1',
  'learning-2': 'learning2',
  'learning-3': 'learning3',
  'known': 'known',
  'ignore': 'ignore',
};

/**
 * Badge-style colors (Vocabulary table, tooltips, stats) — the CANONICAL
 * ladder (user convention — keep EVERY surface aligned: dialog chips, reader
 * words, quick-status dots, stats chart): Familiar = orange, Learning = yellow,
 * Solid = lime (greenish yellow), Known = green, Ignore = muted, new = gray.
 */
export const statusColors: Record<LearningStatus, string> = {
  // 'new' is a neutral gray — untouched words must read as "not yet learning",
  // distinct from the orange of 'learning-1' and from 'ignore' (muted gray).
  'new': 'bg-gray-100 text-gray-600 dark:bg-gray-500/25 dark:text-gray-300',
  'learning-1': 'bg-[#E36F1C] text-white',
  'learning-2': 'bg-yellow-400 text-yellow-950 dark:bg-yellow-500/40 dark:text-yellow-100',
  'learning-3': 'bg-lime-400 text-lime-950 dark:bg-lime-500/40 dark:text-lime-100',
  'known': 'bg-green-500 text-white dark:bg-green-500/40 dark:text-green-100',
  'ignore': 'bg-muted text-muted-foreground',
};

/**
 * Reading-mode colors — includes border shades so an annotated word's
 * underline matches its status while reading.
 */
export const statusColorsReading: Record<LearningStatus, string> = {
  // Subtle gray highlight — an annotated-but-unlearned word is visible yet
  // clearly "not learning" next to the orange 'learning-1'.
  'new': 'bg-gray-100/70 text-gray-600 border-gray-400 dark:bg-gray-800/50 dark:text-gray-300 dark:border-gray-500',
  'learning-1': 'bg-[#E36F1C] text-white border-[#E36F1C]',
  'learning-2': 'bg-yellow-400 text-yellow-950 border-yellow-500 dark:bg-yellow-500/40 dark:text-yellow-100',
  // Solid = lime (greenish yellow) per the canonical ladder; Known stays a soft
  // green highlight so finished words recede in running text.
  'learning-3': 'bg-lime-400 text-lime-950 border-lime-500 dark:bg-lime-500/40 dark:text-lime-100',
  'known': 'bg-green-100/50 text-green-800/70 dark:bg-green-900/10 dark:text-green-300/60 border-green-200/30 dark:border-green-800/20',
  'ignore': 'border-transparent',
};

/** Small dot colors for the long-press quick-status menu. */
export const statusDotColors: Record<LearningStatus, string> = {
  'new': 'bg-gray-400 dark:bg-gray-500',
  'learning-1': 'bg-[#E36F1C]',
  'learning-2': 'bg-yellow-400',
  'learning-3': 'bg-lime-500',
  'known': 'bg-green-500',
  'ignore': 'bg-muted-foreground',
};

/**
 * Chart colors (Stats pie) — same hue families as statusColors so the chart
 * matches the Vocabulary badges, but distinct shades so the adjacent learning
 * steps stay distinguishable in the distribution pie.
 */
export const statusChartColors: Record<LearningStatus, string> = {
  'new': '#9CA3AF', // neutral gray — untouched words; distinct from the learning steps
  'learning-1': '#E36F1C', // orange — matches the canonical ladder
  'learning-2': '#EAB308',
  'learning-3': '#84CC16', // lime (greenish yellow) — matches the canonical ladder
  'known': '#22C55E',
  'ignore': '#94A3B8',
};

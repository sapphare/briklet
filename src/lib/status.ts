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
 * Badge-style colors (Vocabulary table, tooltips, stats) — saturated fills
 * restored from ed3074fc (canonical ladder: Familiar = orange, Learning =
 * yellow, Solid = lime, Known = green, Ignore = muted, new = neutral gray),
 * dark-adapted to solid fills instead of the original alpha variants.
 * Text pairs are contrast-checked on the fill (orange/ink 5.76, yellow-950
 * on yellow-500 7.60, lime-950 on lime-500 7.40, green-950 on green-400
 * 8.55 light-and-dark); the original white text on orange/green was
 * 3.20/2.28 and is not restored. The --status-*-{bg,fg} tokens remain for
 * soft surfaces (menus, tints) and are unchanged.
 */
export const statusColors: Record<LearningStatus, string> = {
  'new': 'bg-gray-100 text-gray-600 dark:bg-gray-500/25 dark:text-gray-300',
  'learning-1': 'bg-[#E36F1C] text-[#141412]',
  'learning-2': 'bg-yellow-400 text-yellow-950 dark:bg-yellow-500 dark:text-yellow-950',
  'learning-3': 'bg-lime-400 text-lime-950 dark:bg-lime-500 dark:text-lime-950',
  'known': 'bg-green-500 text-green-950 dark:bg-green-400 dark:text-green-950',
  'ignore': 'bg-muted text-muted-foreground',
};

/**
 * Reading-mode colors — saturated rounded fills restored from ed3074fc's
 * actual reader states (Safar's call over the soft-tint redesign): Familiar
 * solid orange, Learning solid yellow, Solid solid lime, with dark-mode
 * solid fills (the original dark alpha variants read pale). Text pairs are
 * contrast-checked on the fill (ink on orange 5.76, yellow-950 on
 * yellow-500 7.60, lime-950 on lime-500 7.40). Semantics kept distinct:
 * New = neutral gray fill + dotted edge, Known = softer green fill that
 * recedes next to the learning solids, Ignore = no mark. Learning fills
 * carry a darker bottom edge (border-*) so the status is never color-only
 * against the page; the .android-reader rules in index.css mirror these
 * fills (keyed on the bg classes below) with rounded corners.
 */
export const statusColorsReading: Record<LearningStatus, string> = {
  'new': 'bg-gray-100/70 text-gray-600 border-gray-400 dark:bg-gray-800/50 dark:text-gray-300 dark:border-gray-500',
  'learning-1': 'bg-[#E36F1C] text-[#141412] border-[#B45309]',
  'learning-2': 'bg-yellow-400 text-yellow-950 border-yellow-500 dark:bg-yellow-500 dark:text-yellow-950',
  'learning-3': 'bg-lime-400 text-lime-950 border-lime-500 dark:bg-lime-500 dark:text-lime-950',
  'known': 'bg-green-200/70 text-green-900 border-green-500 dark:bg-green-800/60 dark:text-green-200 dark:border-green-400',
  'ignore': 'border-transparent',
};

/** Small dot colors for the long-press quick-status menu (§6.1 line tokens). */
export const statusDotColors: Record<LearningStatus, string> = {
  'new': 'bg-[var(--status-new-line)]',
  'learning-1': 'bg-[var(--status-1-line)]',
  'learning-2': 'bg-[var(--status-2-line)]',
  'learning-3': 'bg-[var(--status-3-line)]',
  'known': 'bg-[var(--status-known-line)]',
  'ignore': 'bg-muted-foreground',
};

/**
 * Chart colors (Stats distribution) — exact ed3074fc hexes (the light-mode
 * --status-*-line tokens), so the chart matches the badges and dots.
 */
export const statusChartColors: Record<LearningStatus, string> = {
  'new': '#9CA3AF', // neutral gray — untouched words; distinct from the learning steps
  'learning-1': '#E36F1C', // orange — canonical ladder
  'learning-2': '#EAB308', // yellow
  'learning-3': '#84CC16', // lime (greenish yellow)
  'known': '#22C55E', // green
  'ignore': '#94A3B8',
};

import {
  enUS,
  ru,
  es,
  fr,
  de,
  faIR,
  ar,
  it,
  type Locale,
} from 'date-fns/locale';
import type { UiLocale } from '../types';

/**
 * date-fns locale for a UI locale code. Keys cover the UiLocale union; an
 * unknown/unsupported code falls back to enUS. Pure (no React/DOM).
 */
const DATE_LOCALES: Record<UiLocale, Locale> = {
  en: enUS,
  ru,
  es,
  fr,
  de,
  fa: faIR,
  ar,
  it,
};

const base = (locale: string | undefined): UiLocale =>
  (locale ?? 'en').split('-')[0] as UiLocale;

/** date-fns Locale for the given interface locale (en-US fallback). */
export const dateFnsLocale = (locale: string | undefined): Locale =>
  DATE_LOCALES[base(locale)] ?? enUS;

/** Locale-aware integer formatting (grouping separators etc.). */
export const formatNumber = (value: number, locale: string | undefined): string =>
  new Intl.NumberFormat(base(locale)).format(value);

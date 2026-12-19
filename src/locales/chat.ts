import en from './en.json';
import ru from './ru.json';
import type { UiLocale } from '../types';

export function chatText(
  locale: UiLocale | undefined,
  key: keyof typeof en.chat,
  vars?: Record<string, string>,
): string {
  const template = ((locale ?? 'en') === 'ru' ? ru : en).chat[key];
  if (!vars) return template;
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, name: string) => vars[name] ?? match);
}

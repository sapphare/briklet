import en from './en.json';
import ru from './ru.json';
import type { UiLocale } from '../types';

export function chatText(locale: UiLocale | undefined, key: keyof typeof en.chat): string {
  return ((locale ?? 'en') === 'ru' ? ru : en).chat[key];
}

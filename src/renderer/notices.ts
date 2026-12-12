import type { Language } from './i18n';
import chinese from './locales/zh-CN-notices.json';
import chinesePatterns from './locales/zh-CN-notice-patterns.json';

const translations: Record<string, string> = chinese;
const patterns = chinesePatterns.map(([pattern, replacement]) => ({ pattern: new RegExp(pattern), replacement }));

export function errorMessage(error: unknown) {
  if (!(error instanceof Error)) return 'Something went wrong. Try again.';
  const message = error.message.replace(/^Error invoking remote method '[^']+':\s*/, '');
  if (error.name === 'TimeoutError' || message.startsWith('TimeoutError:')) {
    return 'The request timed out. Check your network and try again.';
  }
  return message.replace(/^(?:Error|TypeError|AbortError):\s*/, '');
}

export function localizeNotice(message: string, language: Language) {
  if (language !== 'zh-CN') return message;
  if (Object.hasOwn(translations, message)) return translations[message];
  for (const { pattern, replacement } of patterns) {
    if (pattern.test(message)) return message.replace(pattern, replacement);
  }
  return message;
}

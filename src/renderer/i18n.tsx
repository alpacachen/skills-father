import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';
import type { Tag } from '../shared/types';
import chinese from './locales/zh-CN.json';

export type Language = 'zh-CN' | 'en';
export const languageNames: Record<Language, string> = { 'zh-CN': chinese['Simplified Chinese'], en: 'English' };

type Message = keyof typeof chinese;
type Values = Record<string, string | number>;
type Preference = { language: Language; setLanguage(value: Language): void };
const LanguageContext = createContext<Preference>({ language: 'zh-CN', setLanguage() {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('interface-language') === 'en' ? 'en' : 'zh-CN');
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    localStorage.setItem('interface-language', language);
  }, [language]);
  return (
    <LanguageContext.Provider value={{ language, setLanguage }}>
      {children}
    </LanguageContext.Provider>
  );
}

const defaultTagNames: Record<string, Message> = {
  development: 'Development', review: 'Code review', design: 'Design',
  writing: 'Writing', research: 'Research and data', automation: 'Automation',
};

export function useLanguage() {
  const preference = useContext(LanguageContext);
  const { language } = preference;
  function t(key: Message, values?: Values) {
    const message = language === 'zh-CN' ? chinese[key] : key;
    return values ? message.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match)) : message;
  }

  function tagName(tag: Tag) {
    const saved = /^saved(?:-([1-9]\d*))?$/.exec(tag.id);
    if (saved) {
      const suffix = saved[1] ? ' ' + saved[1] : '';
      if (tag.name === 'Saved skills' + suffix) return t('Saved skills') + suffix;
    }
    const original = defaultTagNames[tag.id];
    return original && (tag.name === original || tag.name === chinese[original]) ? t(original) : tag.name;
  }

  function skillCount(count: number) {
    const number = count.toLocaleString(language);
    return language === 'en' ? `${number} ${count === 1 ? 'skill' : 'skills'}` : t('{count} skills', { count: number });
  }

  return { ...preference, t, tagName, skillCount };
}

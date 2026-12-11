import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

export type Theme = 'light' | 'dark' | 'system';

type ThemePreference = { theme: Theme; resolved: 'light' | 'dark'; setTheme(theme: Theme): void };

const ThemeContext = createContext<ThemePreference>({ theme: 'system', resolved: 'light', setTheme() {} });

function systemTheme() {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(() => {
    const stored = localStorage.getItem('interface-theme');
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  });
  const [system, setSystem] = useState<'light' | 'dark'>(systemTheme);
  const resolved = theme === 'system' ? system : theme;

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystem(query.matches ? 'dark' : 'light');
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = resolved;
    localStorage.setItem('interface-theme', theme);
  }, [resolved, theme]);

  return <ThemeContext.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

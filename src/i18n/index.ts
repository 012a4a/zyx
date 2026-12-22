import { useMemo } from 'react';
import { useTheme } from '../theme/ThemeProvider';
import { en, Language, StringKey } from './strings';

export type { Language, StringKey } from './strings';
export { LANGUAGES } from './strings';

const TABLES: Record<Language, Record<StringKey, string>> = { en };

export type Translate = (key: StringKey, vars?: Record<string, string | number>) => string;

export function makeT(lang: Language): Translate {
  const table = TABLES[lang] ?? en;
  return (key, vars) => {
    let s = table[key] ?? en[key] ?? key;
    if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k]));
    return s;
  };
}

// In a screen: const t = useT(); t('home.seeAll')
export function useT(): Translate {
  const { theme } = useTheme();
  return useMemo(() => makeT(theme.language), [theme.language]);
}

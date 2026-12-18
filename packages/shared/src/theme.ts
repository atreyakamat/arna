/** Light and dark mode: the person's choice, and how it turns into the theme actually shown. Shared by web and phone. */
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = 'light' | 'dark';

/** Anything that is not one of the three known values (a stale or edited stored value) means "match my device". */
export const parseThemePreference = (v: unknown): ThemePreference =>
  (THEME_PREFERENCES as readonly unknown[]).includes(v) ? (v as ThemePreference) : 'system';

/** True when a stored value is one of the three real choices. */
export const hasThemeChoice = (v: unknown): boolean => (THEME_PREFERENCES as readonly unknown[]).includes(v);

export const resolveTheme = (pref: ThemePreference, systemIsDark: boolean): ResolvedTheme =>
  pref === 'system' ? (systemIsDark ? 'dark' : 'light') : pref;

export const nextThemePreference = (pref: ThemePreference): ThemePreference =>
  THEME_PREFERENCES[(THEME_PREFERENCES.indexOf(pref) + 1) % THEME_PREFERENCES.length]!;

export const themeLabel = (pref: ThemePreference): string => (pref === 'system' ? 'Match my device' : pref === 'light' ? 'Light' : 'Dark');

export const THEME_STORAGE_KEY = 'arna-theme';

// Light / dark mode for the phone app. The choice is kept in secure storage (already used for sign-in), the device
// setting is followed while the choice is "Match my device". Colours are live values in ui.tsx; changing mode swaps
// them and remounts the screens underneath so every component picks the new ones up.
import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { nextThemePreference, paletteFor, parseThemePreference, resolveTheme, THEME_STORAGE_KEY, type ResolvedTheme, type ThemePreference } from '@arna/shared';
import { applyPalette } from './components/ui';

interface ThemeValue { preference: ThemePreference; mode: ResolvedTheme; cycle: () => void }
const Ctx = createContext<ThemeValue>({ preference: 'system', mode: 'light', cycle: () => undefined });
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const device = useColorScheme();
  // Nothing saved means "match my phone": the app never asks at first launch, it just follows the device
  // until someone picks Light or Dark in Profile - Appearance.
  const [preference, setPreference] = useState<ThemePreference>('system');
  useEffect(() => {
    let live = true;
    SecureStore.getItemAsync(THEME_STORAGE_KEY).then((v) => { if (live) setPreference(parseThemePreference(v)); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const mode = resolveTheme(preference, device === 'dark');
  applyPalette(paletteFor(mode)); // before the children render, so they read the right colours
  const value = useMemo<ThemeValue>(() => ({
    preference, mode,
    cycle: () => {
      const next = nextThemePreference(preference);
      setPreference(next);
      SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => undefined); // not saved = lasts until the app closes
    },
  }), [preference, mode]);
  return <Ctx.Provider value={value}><Fragment key={mode}>{children}</Fragment></Ctx.Provider>;
}

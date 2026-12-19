// Light / dark mode for the phone app. The choice is kept in secure storage (already used for sign-in), the device
// setting is followed while the choice is "Match my device". Colours are live values in ui.tsx; changing mode swaps
// them and remounts the screens underneath so every component picks the new ones up.
import { createContext, Fragment, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Modal, Pressable, Text, useColorScheme, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { hasThemeChoice, nextThemePreference, paletteFor, THEME_PREFERENCES, themeLabel, parseThemePreference, resolveTheme, THEME_STORAGE_KEY, type ResolvedTheme, type ThemePreference } from '@arna/shared';
import { applyPalette } from './components/ui';

interface ThemeValue { preference: ThemePreference; mode: ResolvedTheme; cycle: () => void }
const Ctx = createContext<ThemeValue>({ preference: 'system', mode: 'light', cycle: () => undefined });
export const useTheme = () => useContext(Ctx);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const device = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>('system');
  const [asking, setAsking] = useState(false); // first launch: nothing saved yet
  useEffect(() => {
    let live = true;
    SecureStore.getItemAsync(THEME_STORAGE_KEY).then((v) => { if (!live) return; setPreference(parseThemePreference(v)); setAsking(!hasThemeChoice(v)); }).catch(() => { if (live) setAsking(true); });
    return () => { live = false; };
  }, []);
  const mode = resolveTheme(preference, device === 'dark');
  applyPalette(paletteFor(mode)); // before the children render, so they read the right colours
  const choose = (p: ThemePreference) => {
    setPreference(p); setAsking(false);
    SecureStore.setItemAsync(THEME_STORAGE_KEY, p).catch(() => undefined);
  };
  const value = useMemo<ThemeValue>(() => ({
    preference, mode,
    cycle: () => {
      const next = nextThemePreference(preference);
      setPreference(next);
      SecureStore.setItemAsync(THEME_STORAGE_KEY, next).catch(() => undefined); // not saved = lasts until the app closes
    },
  }), [preference, mode]);
  return <Ctx.Provider value={value}><Fragment key={mode}>{children}</Fragment>
    <Modal visible={asking} transparent animationType="fade" onRequestClose={() => choose('system')}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', padding: 24 }}>
        <View accessibilityViewIsModal style={{ backgroundColor: paletteFor(mode).card, borderRadius: 20, padding: 20, gap: 10 }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: paletteFor(mode).ink }}>Choose how Arna One looks</Text>
          <Text style={{ color: paletteFor(mode).muted, marginBottom: 6 }}>You can change this any time in Profile → Appearance.</Text>
          {THEME_PREFERENCES.map((p) => (
            <Pressable key={p} accessibilityRole="button" onPress={() => choose(p)}
              style={{ borderWidth: 1, borderColor: paletteFor(mode).outline, borderRadius: 14, padding: 14 }}>
              <Text style={{ fontSize: 16, fontWeight: '600', color: paletteFor(mode).ink }}>{themeLabel(p)}</Text>
              <Text style={{ color: paletteFor(mode).muted, fontSize: 13 }}>{p === 'system' ? 'Follows your phone, day and night' : p === 'light' ? 'Bright background' : 'Easier on the eyes in low light'}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal></Ctx.Provider>;
}

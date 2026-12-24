import { createContext, useContext, type ReactNode } from 'react';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { createInMemoryServices, createSupabaseServices, type Services } from '@arna/services';

// Expo inlines EXPO_PUBLIC_* only when referenced statically. Public (publishable) values only.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
export const usingSupabase = Boolean(url && key);

// Auth tokens live in the device's secure storage, not plain AsyncStorage.
export const secureStorage = {
  getItem: (k: string) => SecureStore.getItemAsync(k),
  setItem: (k: string, v: string) => SecureStore.setItemAsync(k, v),
  removeItem: (k: string) => SecureStore.deleteItemAsync(k),
};

export const defaultServices: Services =
  url && key
    ? createSupabaseServices(
        createClient(url, key, {
          auth: { storage: secureStorage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
        }),
        // opened with no signal, the app still opens from the last good session, so a check-in can be saved (0036)
        { offlineStore: secureStorage },
      )
    : createInMemoryServices({ seed: 'full', requireMfa: true });

const Ctx = createContext<Services>(defaultServices);
export const ServicesProvider = ({ value, children }: { value?: Services; children: ReactNode }) => (
  <Ctx.Provider value={value ?? defaultServices}>{children}</Ctx.Provider>
);
export const useServices = () => useContext(Ctx);

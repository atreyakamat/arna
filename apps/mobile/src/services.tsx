import { createContext, useContext, type ReactNode } from 'react';
import { createInMemoryServices, type Services } from '@arna/services';

// Sprint 1 runs on the in-memory adapter (demo data). A Supabase adapter replaces this later.
const defaultServices = createInMemoryServices({ seed: 'full', requireMfa: true });

const Ctx = createContext<Services>(defaultServices);
export const ServicesProvider = ({ value, children }: { value?: Services; children: ReactNode }) => (
  <Ctx.Provider value={value ?? defaultServices}>{children}</Ctx.Provider>
);
export const useServices = () => useContext(Ctx);

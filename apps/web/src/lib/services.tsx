import { createContext, useContext, type ReactNode } from 'react'
import { createClient } from '@supabase/supabase-js'
import { createInMemoryServices, createSupabaseServices, type Services } from '@arna/services'

// With VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY (public values only) the app talks to Supabase.
// Without them it runs on in-memory demo data, so previews and tests work with no backend.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
export const usingSupabase = Boolean(url && key)

export const defaultServices: Services =
  url && key
    ? createSupabaseServices(createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } }))
    : createInMemoryServices({ seed: 'full', requireMfa: true })

const Ctx = createContext<Services>(defaultServices)
export const ServicesProvider = ({ value, children }: { value?: Services; children: ReactNode }) => (
  <Ctx.Provider value={value ?? defaultServices}>{children}</Ctx.Provider>
)
export const useServices = () => useContext(Ctx)

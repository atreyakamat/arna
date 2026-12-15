import { z } from 'zod'

const schema = z.object({
  VITE_SUPABASE_URL: z.string().url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(1),
})

// Fails fast with a clear message. Only public (anon) values belong here —
// the service-role key must never reach a client bundle.
export const env = schema.parse(import.meta.env)

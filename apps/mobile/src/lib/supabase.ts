import { createClient } from '@supabase/supabase-js';
import { env } from './env';

// TODO(Sprint 1): add a secure session storage adapter (expo-secure-store) for auth.
export const supabase = createClient(env.EXPO_PUBLIC_SUPABASE_URL, env.EXPO_PUBLIC_SUPABASE_ANON_KEY);

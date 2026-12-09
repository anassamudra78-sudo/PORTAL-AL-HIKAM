import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env ? import.meta.env.VITE_SUPABASE_URL : undefined) as string | undefined;
const rawAnonKey = (import.meta.env ? import.meta.env.VITE_SUPABASE_ANON_KEY : undefined) as
  | string
  | undefined;

export const SUPABASE_URL = (rawUrl || 'https://wlklwierujftnbqseviv.supabase.co')
  .trim()
  .replace(/\/+$/, '');
export const SUPABASE_ANON_KEY = (
  rawAnonKey ||
  'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV'
).trim();

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

let cachedClient: SupabaseClient | null | undefined;

export function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient !== undefined) {
    return cachedClient;
  }
  if (!isSupabaseConfigured()) {
    cachedClient = null;
    return null;
  }
  try {
    cachedClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  } catch {
    cachedClient = null;
  }
  return cachedClient;
}

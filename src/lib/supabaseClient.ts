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
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indsa2x3aWVydWpmdG5icXNldml2Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMzI1OTAsImV4cCI6MjExMTcwODU5MH0.0prhWZkK6eP0hFDU0Isby1-WBvew4drVaC4tlFwf8bs'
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

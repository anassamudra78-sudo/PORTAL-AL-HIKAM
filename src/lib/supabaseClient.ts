import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_SUPABASE_URL = 'https://wlklwierujftnbqseviv.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_lCgWxulpD0JLVR10YUIlCA_qwuH0SgV';

function isPlaceholderValue(value: string): boolean {
  const lower = value.toLowerCase();
  return (
    !lower ||
    lower === 'undefined' ||
    lower === 'null' ||
    lower.includes('placeholder') ||
    lower.includes('your-') ||
    lower.includes('your_') ||
    lower.includes('example.com') ||
    lower.includes('<')
  );
}

function resolveSupabaseUrl(raw: unknown): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^["']|["']$/g, '').replace(/\/+$/, '');
    if (cleaned && !isPlaceholderValue(cleaned)) {
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          return parsed.origin;
        }
      } catch {
        // Fallback ke URL resmi proyek PORTAL AL-HIKAM
      }
    }
  }
  return DEFAULT_SUPABASE_URL;
}

function resolveSupabaseAnonKey(raw: unknown): string {
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/^["']|["']$/g, '');
    if (cleaned && !isPlaceholderValue(cleaned)) {
      return cleaned;
    }
  }
  return DEFAULT_SUPABASE_ANON_KEY;
}

const rawUrl = (import.meta.env ? import.meta.env.VITE_SUPABASE_URL : undefined) as string | undefined;
const rawAnonKey = (import.meta.env ? import.meta.env.VITE_SUPABASE_ANON_KEY : undefined) as
  | string
  | undefined;

export const SUPABASE_URL = resolveSupabaseUrl(rawUrl);
export const SUPABASE_ANON_KEY = resolveSupabaseAnonKey(rawAnonKey);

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
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
  } catch {
    cachedClient = null;
  }
  return cachedClient;
}


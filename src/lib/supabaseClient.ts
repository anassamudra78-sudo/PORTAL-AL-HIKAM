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

export const SUPABASE_PAYMENT_BLOCK_STORAGE_KEY = 'alhikam_supabase_402_blocked_until';
export const SUPABASE_PAYMENT_BLOCK_EVENT = 'alhikam:supabase-402-blocked';
export const SUPABASE_PAYMENT_BLOCK_TTL_MS = 45 * 60 * 1000; // 45 menit
export const SUPABASE_PAYMENT_BLOCK_MESSAGE =
  'Koneksi Supabase sedang dibatasi (HTTP 402 Payment Required). Menggunakan snapshot lokal sementara.';

let supabasePaymentBlockedUntil = 0;
let supabasePaymentBlockWarned = false;

export function isPaymentRequiredError(status?: number | null, err?: unknown): boolean {
  if (status === 402) return true;
  if (err && typeof err === 'object') {
    const e = err as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown };
    if (e.status === 402 || e.statusCode === 402) return true;
    const code = typeof e.code === 'string' ? e.code.trim() : '';
    if (code === '402') return true;
    const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
    if (
      msg.includes('402') ||
      msg.includes('payment required') ||
      msg.includes('quota') ||
      msg.includes('egress') ||
      msg.includes('exceed_egress_quota')
    ) {
      return true;
    }
  }
  if (typeof err === 'string') {
    const lower = err.toLowerCase();
    if (
      lower.includes('402') ||
      lower.includes('payment required') ||
      lower.includes('exceed_egress_quota')
    ) {
      return true;
    }
  }
  return false;
}

export function isSupabasePaymentBlocked(): boolean {
  const now = Date.now();
  if (supabasePaymentBlockedUntil > now) return true;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const stored = window.localStorage.getItem(SUPABASE_PAYMENT_BLOCK_STORAGE_KEY);
      if (stored) {
        const until = Number(stored);
        if (Number.isFinite(until) && until > now) {
          supabasePaymentBlockedUntil = until;
          return true;
        }
        window.localStorage.removeItem(SUPABASE_PAYMENT_BLOCK_STORAGE_KEY);
      }
    } catch {
      // Abaikan jika localStorage dibatasi
    }
  }
  return false;
}

export function tripSupabasePaymentBlock(reason?: string): void {
  const until = Date.now() + SUPABASE_PAYMENT_BLOCK_TTL_MS;
  supabasePaymentBlockedUntil = until;
  if (typeof window !== 'undefined') {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(SUPABASE_PAYMENT_BLOCK_STORAGE_KEY, String(until));
      }
    } catch {
      // Abaikan jika localStorage dibatasi
    }
    try {
      window.dispatchEvent(
        new CustomEvent(SUPABASE_PAYMENT_BLOCK_EVENT, {
          detail: { until, reason: reason || SUPABASE_PAYMENT_BLOCK_MESSAGE },
        })
      );
    } catch {
      // Abaikan jika CustomEvent gagal
    }
  }
  if (!supabasePaymentBlockWarned) {
    supabasePaymentBlockWarned = true;
    console.warn(
      `[Supabase] Circuit breaker HTTP 402 aktif selama 45 menit. ${reason || SUPABASE_PAYMENT_BLOCK_MESSAGE}`
    );
  }
}

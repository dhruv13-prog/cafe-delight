import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type StaffPortal = 'owner' | 'manager';
export type SupabasePortal = StaffPortal | 'public';

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
const supabaseAnonKey =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const REALTIME_CONFIG = {
  params: {
    eventsPerSecond: 10,
  },
};

function buildClient(storageKey: string, persistSession: boolean): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      storageKey,
      persistSession,
      autoRefreshToken: persistSession,
      detectSessionInUrl: false,
    },
    realtime: REALTIME_CONFIG,
  });
}

// Separate auth storage keys prevent Kitchen Manager logins from overwriting
// an active Owner session in another tab (and vice versa).
export const ownerSupabaseClient: SupabaseClient | null = buildClient(
  'tadka_sb_owner_auth_v1',
  true,
);

export const kitchenSupabaseClient: SupabaseClient | null = buildClient(
  'tadka_sb_kitchen_auth_v1',
  true,
);

// Public / customer QR client never persists staff tokens.
export const supabaseClient: SupabaseClient | null = buildClient(
  'tadka_sb_public_auth_v1',
  false,
);

export function getSupabaseClientForPortal(portal: SupabasePortal): SupabaseClient | null {
  if (portal === 'owner') return ownerSupabaseClient;
  if (portal === 'manager') return kitchenSupabaseClient;
  return supabaseClient;
}

export function getPortalFromPathname(pathname: string): SupabasePortal {
  if (pathname.startsWith('/owner')) return 'owner';
  if (pathname.startsWith('/kitchen')) return 'manager';
  return 'public';
}

export function createEphemeralSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

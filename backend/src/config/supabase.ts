import { createClient } from '@supabase/supabase-js';
import { env } from './env.js';

/**
 * Backend-only privileged Supabase client using Service Role key.
 * NEVER import or expose this in the frontend!
 */
export const supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

/**
 * Ephemeral auth client using anon key for password sign-in verification.
 */
export function createAuthClient() {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Broadcasts live domain events over Supabase Realtime so public QR customers
 * (who do not hold direct RLS SELECT rights on `orders`) receive instant updates
 * without exposing other tables' or restaurants' data.
 */
export async function broadcastRestaurantEvent(
  channelTopic: string,
  event: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    const channel = supabaseAdmin.channel(channelTopic);
    await channel.send({
      type: 'broadcast',
      event,
      payload,
    });
    await supabaseAdmin.removeChannel(channel);
  } catch {
    // Non-fatal if Realtime broadcast is temporarily unreachable
  }
}

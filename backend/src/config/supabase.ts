import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

let supabaseClient: SupabaseClient | null = null;

export const isSupabaseConfigured = (): boolean => {
  return (
    env.SUPABASE_SERVICE_ROLE_KEY !== 'placeholder_service_role_key' &&
    env.SUPABASE_URL.startsWith('http') &&
    !env.SUPABASE_URL.includes('placeholder')
  );
};

export const getSupabase = (): SupabaseClient => {
  if (!supabaseClient) {
    if (!isSupabaseConfigured()) {
      logger.warn(
        'Supabase credentials not configured or using placeholders. Database service will use in-memory store for local testing.'
      );
    }
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    const adminUrl = new URL('/auth/v1/admin/', env.SUPABASE_URL).href;
    supabaseClient = createClient(env.SUPABASE_URL, key, {
      global: key.startsWith('sb_secret_')
        ? {
            fetch(input, init) {
              const request = input instanceof Request ? input : null;
              if (!(request?.url ?? String(input)).startsWith(adminUrl)) {
                return fetch(input, init);
              }

              const headers = new Headers(init?.headers ?? request?.headers);
              // Hosted Auth Admin accepts opaque secret keys on apikey.
              // The SDK also adds the key as a Bearer value by default.
              if (headers.get('authorization') === `Bearer ${key}`) {
                headers.delete('authorization');
              }
              headers.set('apikey', key);
              return fetch(input, { ...init, headers });
            },
          }
        : undefined,
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseClient;
};

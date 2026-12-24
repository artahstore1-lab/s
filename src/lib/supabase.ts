import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export const ROOT_ADMIN_EMAIL = 'artah.store1@gmail.com';

const buildUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const buildAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

function isTrustedSupabaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'https:' && url.hostname.endsWith('.supabase.co')) ||
      url.hostname === 'localhost' ||
      url.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

const authOptions = {
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: true,
  flowType: 'pkce' as const,
};

let clientInstance: SupabaseClient | null =
  buildUrl && buildAnonKey && isTrustedSupabaseUrl(buildUrl)
    ? createClient(buildUrl, buildAnonKey, { auth: authOptions })
    : null;

let configLoaded = Boolean(clientInstance);
let configPromise: Promise<SupabaseClient | null> | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(clientInstance);
}

export function getSupabaseClient(): SupabaseClient | null {
  return clientInstance;
}

export async function initSupabaseClient(): Promise<SupabaseClient | null> {
  if (clientInstance) return clientInstance;
  if (configLoaded) return clientInstance;
  if (!configPromise) {
    configPromise = (async () => {
      try {
        const resp = await fetch('/api/public-config');
        if (!resp.ok) {
          configLoaded = true;
          return null;
        }
        const data = (await resp.json()) as {
          configured?: boolean;
          supabaseUrl?: string;
          supabaseAnonKey?: string;
        };
        if (
          data.configured &&
          data.supabaseUrl &&
          data.supabaseAnonKey &&
          isTrustedSupabaseUrl(data.supabaseUrl)
        ) {
          clientInstance = createClient(data.supabaseUrl, data.supabaseAnonKey, {
            auth: authOptions,
          });
        }
      } catch {
        // Public config endpoint unavailable in static-only preview without backend
      } finally {
        configLoaded = true;
      }
      return clientInstance;
    })();
  }
  return configPromise;
}

export async function getAccessToken(): Promise<string | null> {
  const client = await initSupabaseClient();
  if (!client) return null;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ?? null;
}

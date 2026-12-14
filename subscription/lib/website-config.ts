import { BASE_PATH } from './base-path';
import { optionalEnv } from './env';

/**
 * Players sign in on bannerlordcoop.com (Supabase Auth). Its session cookie (`sb-<project>-auth-token`,
 * Path=/) reaches /subscription too, so this app reads that session instead of keeping its own. The
 * Patreon membership comes from the website's `website-account` Edge Function, authorized by the
 * player's own access token. The URL and publishable key are public: the website ships both to browsers.
 */
const DEFAULT_WEBSITE_SUPABASE_URL = 'https://wfvqnijwuyqjibhlcrhz.supabase.co';
const DEFAULT_WEBSITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_tseZMeJ-RYeSHI0KwU2p0g_PE4GVtN6';

/** Same-host paths on bannerlordcoop.com that this app links players to. */
export const WEBSITE_LOGIN_PATH = `/login?next=${encodeURIComponent(BASE_PATH)}`;
export const WEBSITE_ACCOUNT_PATH = '/account';

/** The website's Supabase URL and publishable key, overridable by environment variables; defaults are the website's public values. */
export function websiteSupabaseConfig(): { url: string; publishableKey: string } {
  return {
    url: optionalEnv('WEBSITE_SUPABASE_URL', DEFAULT_WEBSITE_SUPABASE_URL),
    publishableKey: optionalEnv('WEBSITE_SUPABASE_PUBLISHABLE_KEY', DEFAULT_WEBSITE_SUPABASE_PUBLISHABLE_KEY),
  };
}


import 'server-only';
import { optionalEnv } from './env';

/**
 * Players sign in on bannerlordcoop.com (Supabase Auth). Its session cookie (`sb-<project>-auth-token`,
 * Path=/) reaches /subscription too, so this app reads that session instead of keeping its own. The
 * Patreon membership comes from the website's `website-account` Edge Function, authorized by the
 * player's own access token. The URL and publishable key are public: the website ships both to browsers.
 */
const DEFAULT_WEBSITE_SUPABASE_URL = 'https://wfvqnijwuyqjibhlcrhz.supabase.co';
const DEFAULT_WEBSITE_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_tseZMeJ-RYeSHI0KwU2p0g_PE4GVtN6';

/** The website's session cookie, `sb-<project>-auth-token`, with a `.<n>` suffix when it is split into chunks. */
const WEBSITE_SESSION_COOKIE = /^sb-[a-z0-9]+-auth-token(\.\d+)?$/;

/** Whether a cookie name is (a chunk of) the website's session cookie, so the request may be signed in. */
export function isWebsiteSessionCookie(name: string): boolean {
  return WEBSITE_SESSION_COOKIE.test(name);
}

/** The website's Supabase URL and publishable key, overridable by environment variables; defaults are the website's public values. */
export function websiteSupabaseConfig(): { url: string; publishableKey: string } {
  return {
    url: optionalEnv('WEBSITE_SUPABASE_URL', DEFAULT_WEBSITE_SUPABASE_URL),
    publishableKey: optionalEnv('WEBSITE_SUPABASE_PUBLISHABLE_KEY', DEFAULT_WEBSITE_SUPABASE_PUBLISHABLE_KEY),
  };
}


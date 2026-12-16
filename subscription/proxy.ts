import { createServerClient, serializeCookieHeader, type CookieOptions } from '@supabase/ssr';
import { isAuthError } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { isSignedOutAuthError } from '@/lib/auth-errors';
import { isWebsiteSessionCookie, websiteSupabaseConfig } from '@/lib/website-config';

/** Refresh a session this close to expiry, the same margin as the website's own middleware. */
const REFRESH_BEFORE_EXPIRY_SECONDS = 5 * 60;

/**
 * Whether the session needs a refresh now: it expires within REFRESH_BEFORE_EXPIRY_SECONDS, and
 * getSession has not already refreshed it during this request.
 */
export function shouldRefreshSession({ expiresAt, alreadyRefreshed, nowSeconds }: {
  expiresAt: number | undefined;
  alreadyRefreshed: boolean;
  nowSeconds: number;
}): boolean {
  return !alreadyRefreshed && expiresAt !== undefined && expiresAt - nowSeconds < REFRESH_BEFORE_EXPIRY_SECONDS;
}

/**
 * Logs a refresh that failed for any reason other than a real sign-out. The request still goes on:
 * pages then read the session themselves and show signed out or unavailable, and this line says why.
 */
function logRefreshFailure(error: unknown): void {
  if (isAuthError(error) && isSignedOutAuthError(error)) return;
  console.error(JSON.stringify({ event: 'session_refresh_failed', error: String(error) }));
}

/**
 * Refreshes the bannerlordcoop.com Supabase session before pages and routes read it, mirroring the
 * website's own middleware: the website's middleware never runs for /subscription, so an expired
 * access token would otherwise look signed out here. Refreshed cookies keep the website's name and
 * Path=/, so the website and this app keep sharing one session.
 */
export async function proxy(request: NextRequest) {
  if (!request.cookies.getAll().some(({ name }) => isWebsiteSessionCookie(name))) return NextResponse.next();

  const { url, publishableKey } = websiteSupabaseConfig();
  const written = new Map<string, { value: string; options: CookieOptions }>();
  let cacheHeaders: Record<string, string> = {};
  let writes = 0;
  const client = createServerClient(url, publishableKey, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(cookies, headers) {
        for (const { name, value, options } of cookies) {
          // Pages and routes read the forwarded values and find nothing left to refresh.
          if (value) request.cookies.set(name, value);
          else request.cookies.delete(name);
          written.set(name, { value, options });
        }
        cacheHeaders = { ...cacheHeaders, ...headers };
        writes += 1;
      },
    },
  });
  try {
    const before = writes;
    const { data: { session }, error: sessionError } = await client.auth.getSession();
    if (sessionError) logRefreshFailure(sessionError);
    // getSession refreshes an already-expired token itself and writes cookies when it does; the write
    // counter tells us it did, so the token is not refreshed twice.
    const alreadyRefreshed = writes !== before;
    if (shouldRefreshSession({ expiresAt: session?.expires_at, alreadyRefreshed, nowSeconds: Date.now() / 1000 })) {
      const { error: refreshError } = await client.auth.refreshSession();
      if (refreshError) logRefreshFailure(refreshError);
    }
  } catch (error) {
    // Pages and routes still authenticate on their own; this only records why the refresh failed.
    logRefreshFailure(error);
  }
  if (written.size === 0) return NextResponse.next();

  const response = NextResponse.next({ request: { headers: request.headers } });
  for (const [name, { value, options }] of written) {
    response.headers.append('set-cookie', serializeCookieHeader(name, value, { ...options, path: '/' }));
  }
  for (const [name, value] of Object.entries(cacheHeaders)) response.headers.set(name, value);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|equipment/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)'],
};

import { createServerClient, serializeCookieHeader, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { websiteSupabaseConfig } from '@/lib/website-config';

/** Refresh a session this close to expiry, the same margin as the website's own middleware. */
const REFRESH_BEFORE_EXPIRY_SECONDS = 5 * 60;

/**
 * Refreshes the bannerlordcoop.com Supabase session before pages and routes read it, mirroring the
 * website's own middleware: the website's middleware never runs for /subscription, so an expired
 * access token would otherwise look signed out here. Refreshed cookies keep the website's name and
 * Path=/, so the website and this app keep sharing one session.
 */
export async function proxy(request: NextRequest) {
  if (!request.cookies.getAll().some(({ name }) => name.startsWith('sb-'))) return NextResponse.next();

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
    const { data: { session } } = await client.auth.getSession();
    // getSession refreshes an already-expired token itself and writes cookies when it does; the write
    // counter tells us it did, so the token is not refreshed twice.
    const alreadyRefreshed = writes !== before;
    const expiresSoon = session?.expires_at !== undefined
      && session.expires_at - Date.now() / 1000 < REFRESH_BEFORE_EXPIRY_SECONDS;
    if (!alreadyRefreshed && expiresSoon) await client.auth.refreshSession();
  } catch { /* Pages and routes authenticate independently and treat a failure as signed out. */ }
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

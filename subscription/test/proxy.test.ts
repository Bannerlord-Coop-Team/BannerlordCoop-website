import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
import { proxy, shouldRefreshSession } from '../proxy';
import { websiteSupabaseConfig } from '../lib/website-config';

const { url } = websiteSupabaseConfig();
const cookieName = `sb-${new URL(url).hostname.split('.')[0]}-auth-token`;

function session(expiresInSeconds: number, accessToken = 'old-access') {
  const now = Math.floor(Date.now() / 1000);
  return {
    access_token: accessToken,
    refresh_token: 'refresh-token',
    token_type: 'bearer',
    expires_in: expiresInSeconds,
    expires_at: now + expiresInSeconds,
    user: { id: 'aaaaaaaa-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
  };
}

function requestWith(cookie?: string): NextRequest {
  return new NextRequest('https://bannerlordcoop.com/subscription/editor', {
    headers: cookie ? { cookie } : {},
  });
}

function sessionCookie(expiresInSeconds: number): string {
  return `${cookieName}=base64-${Buffer.from(JSON.stringify(session(expiresInSeconds))).toString('base64url')}`;
}

describe('session refresh proxy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('never calls Supabase for a request without a website session cookie', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    const response = await proxy(requestWith('theme=dark'));

    expect(fetch).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('passes a session that is not close to expiry straight through', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    const response = await proxy(requestWith(sessionCookie(3600)));

    expect(fetch).not.toHaveBeenCalled();
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('refreshes a session expiring within five minutes once and shares the new cookie on Path=/', async () => {
    const fetch = vi.fn(async () => Response.json(session(3600, 'new-access')));
    vi.stubGlobal('fetch', fetch);

    const response = await proxy(requestWith(sessionCookie(180)));

    expect(fetch).toHaveBeenCalledOnce();
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain('/auth/v1/token?grant_type=refresh_token');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${cookieName}=`);
    expect(setCookie).toMatch(/Path=\/(;|,|$)/);
  });

  it('refreshes an already-expired session once', async () => {
    // getSession refreshes an expired token itself. The new token here is short-lived too, so without
    // the proxy's write counter it would look "expiring soon" and be refreshed a second time.
    const fetch = vi.fn(async () => Response.json(session(180, 'new-access')));
    vi.stubGlobal('fetch', fetch);

    const response = await proxy(requestWith(sessionCookie(-60)));

    expect(fetch).toHaveBeenCalledOnce();
    expect(String((fetch.mock.calls[0] as unknown[])[0])).toContain('/auth/v1/token?grant_type=refresh_token');
    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain(`${cookieName}=`);
    expect(setCookie).toMatch(/Path=\/(;|,|$)/);
  });

  it('logs a refresh that Supabase Auth rate-limits, and still lets the request through', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ message: 'rate limited', error_code: 'over_request_rate_limit' }, { status: 429 })));

    const response = await proxy(requestWith(sessionCookie(180)));

    expect(response.status).toBe(200);
    const logged = consoleError.mock.calls.map(([line]) => JSON.parse(String(line)));
    expect(logged).toContainEqual(expect.objectContaining({ event: 'session_refresh_failed' }));
  });
});

describe('session refresh decision', () => {
  const nowSeconds = 1_000_000;

  it.each([
    ['expires in more than five minutes', nowSeconds + 300, false, false],
    ['expires in just under five minutes', nowSeconds + 299, false, true],
    ['has already expired', nowSeconds - 60, false, true],
    ['was already refreshed by getSession', nowSeconds + 60, true, false],
    ['has no expiry', undefined, false, false],
  ])('a session that %s', (_label, expiresAt, alreadyRefreshed, expected) => {
    expect(shouldRefreshSession({ expiresAt, alreadyRefreshed, nowSeconds })).toBe(expected);
  });
});

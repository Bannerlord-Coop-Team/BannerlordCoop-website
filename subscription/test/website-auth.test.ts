import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { isSignedOutAuthError, memberFromAuthResult, requestPatreonEntitlement } from '../lib/website-auth';

describe('Supabase Auth errors', () => {
  it.each([
    ['a missing session', new AuthSessionMissingError()],
    ['a rejected token', new AuthApiError('invalid JWT', 401, 'bad_jwt')],
    ['a 403 from Auth', new AuthApiError('forbidden', 403, undefined)],
  ])('reads %s as signed out', (_label, error) => {
    expect(isSignedOutAuthError(error)).toBe(true);
  });

  it.each([
    ['an Auth outage', new AuthApiError('unavailable', 503, undefined)],
    ['a rate limit', new AuthApiError('rate limited', 429, 'over_request_rate_limit')],
    ['a network failure', new AuthRetryableFetchError('fetch failed', 0)],
  ])('does not read %s as signed out', (_label, error) => {
    expect(isSignedOutAuthError(error)).toBe(false);
  });
});

describe('member from the Supabase Auth result', () => {
  const authUser = { id: 'aaaaaaaa-1111-4111-8111-111111111111', email: 'member@example.com' };
  afterEach(() => vi.restoreAllMocks());

  it('hands a validated session on to the entitlement request', () => {
    expect(memberFromAuthResult({ accessToken: 'token', user: authUser, userError: null }))
      .toEqual({ state: 'session', accessToken: 'token', user: authUser });
  });

  it.each([
    ['no session', { accessToken: undefined, user: null, userError: new AuthSessionMissingError() }],
    ['a token Auth rejected', { accessToken: 'token', user: null, userError: new AuthApiError('invalid JWT', 401, 'bad_jwt') }],
    ['a session without a user', { accessToken: 'token', user: null, userError: null }],
    ['a user without an access token', { accessToken: undefined, user: authUser, userError: null }],
  ])('signs out for %s', (_label, result) => {
    expect(memberFromAuthResult(result)).toEqual({ state: 'signed_out' });
  });

  it('keeps the player signed in as unavailable during an Auth outage', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const userError = new AuthApiError('unavailable', 503, undefined);
    expect(memberFromAuthResult({ accessToken: 'token', user: null, userError })).toEqual({ state: 'unavailable' });
    expect(JSON.parse(String(consoleError.mock.calls[0][0]))).toMatchObject({ event: 'website_member_unavailable', status: 503 });
  });
});

describe('patreon-entitlement request', () => {
  const settings = { url: 'https://project.supabase.test', publishableKey: 'publishable-key', accessToken: 'access-token' };

  it('posts the patreon-entitlement operation with the member token and the publishable key', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ version: 1 }, { status: 200 }));

    await expect(requestPatreonEntitlement(settings, fetchImpl)).resolves.toEqual({ status: 200, body: { version: 1 }, bodyError: undefined });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://project.supabase.test/functions/v1/website-account');
    expect(init).toMatchObject({
      method: 'POST',
      cache: 'no-store',
      redirect: 'manual',
      headers: { apikey: 'publishable-key', authorization: 'Bearer access-token', 'content-type': 'application/json' },
    });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({ operation: 'patreon-entitlement' });
  });

  it('reports a body that is not JSON as null with the reason', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>', { status: 502 }));
    const response = await requestPatreonEntitlement(settings, fetchImpl);
    expect(response).toMatchObject({ status: 502, body: null });
    expect(response.bodyError).toMatch(/SyntaxError/);
  });

  it('rejects when the request itself fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));
    await expect(requestPatreonEntitlement(settings, fetchImpl)).rejects.toThrow('fetch failed');
  });
});

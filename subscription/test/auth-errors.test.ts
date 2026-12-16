import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { isSignedOutAuthError } from '../lib/auth-errors';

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

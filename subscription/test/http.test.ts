import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/errors';
import { assertSameOrigin, readJson, routeError } from '../lib/http';

const SUBMIT_URL = 'https://bannerlordcoop.com/subscription/api/submit-pr';

function submission(headers: Record<string, string>, body = '{}'): NextRequest {
  return new NextRequest(SUBMIT_URL, { method: 'POST', headers: { host: 'bannerlordcoop.com', ...headers }, body });
}

function caught(run: () => unknown): AppError {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error('Expected an AppError.');
}

describe('same-origin guard', () => {
  it('accepts a submission from the site itself', () => {
    expect(() => assertSameOrigin(submission({ origin: 'https://bannerlordcoop.com' }))).not.toThrow();
  });

  it.each([
    ['is missing', {}],
    ['names another host', { origin: 'https://evil.example' }],
    ['is not a URL', { origin: 'null' }],
  ])('rejects a submission whose Origin %s', (_label, headers) => {
    expect(caught(() => assertSameOrigin(submission(headers)))).toMatchObject({ status: 403, code: 'invalid_origin' });
  });
});

describe('JSON body guard', () => {
  it('returns the parsed body', async () => {
    await expect(readJson(submission({}, '{"editor":"npc"}'))).resolves.toEqual({ editor: 'npc' });
  });

  it('rejects a body over the limit even without Content-Length', async () => {
    const request = submission({}, JSON.stringify({ xml: 'x'.repeat(200) }));
    expect(request.headers.get('content-length')).toBeNull();
    await expect(readJson(request, 100)).rejects.toMatchObject({ status: 413, code: 'payload_too_large' });
  });

  it('rejects a declared Content-Length over the limit before reading', async () => {
    await expect(readJson(submission({ 'content-length': '101' }), 100)).rejects.toMatchObject({ status: 413, code: 'payload_too_large' });
  });

  it('rejects a body that is not JSON', async () => {
    await expect(readJson(submission({}, 'not json'))).rejects.toMatchObject({ status: 400, code: 'invalid_json' });
  });
});

describe('routeError', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const GENERIC = 'The service could not complete the request.';

  afterEach(() => vi.restoreAllMocks());

  it('keeps a 4xx message, because it is written for the player', async () => {
    const response = routeError(new AppError(409, 'editor_already_claimed', 'This editor was already used.'));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: 'This editor was already used.',
      code: 'editor_already_claimed',
      requestId: expect.stringMatching(UUID),
    });
  });

  it('hides a 5xx message behind a generic one and logs it under the request ID', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = routeError(new AppError(502, 'github_submission_failed', 'secret path'));
    const body = await response.json() as { requestId: string };
    expect(response.status).toBe(502);
    expect(body).toEqual({ error: GENERIC, code: 'github_submission_failed', requestId: expect.stringMatching(UUID) });
    expect(JSON.stringify(body)).not.toContain('secret path');
    expect(consoleError).toHaveBeenCalledWith(`[${body.requestId}] github_submission_failed`, expect.any(AppError));
  });

  it('turns any other error into a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = routeError(new Error('D1 said something internal'));
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body).toEqual({ error: GENERIC, code: 'unexpected_error', requestId: expect.stringMatching(UUID) });
  });
});

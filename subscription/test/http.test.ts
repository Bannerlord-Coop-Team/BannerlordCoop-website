import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { AppError } from '../lib/errors';
import { assertSameOrigin, readJson } from '../lib/http';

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

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AppError } from './errors';

const RESPONSE_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

/** The body every API route answers with on failure; the browser shows `error` and quotes `requestId`. */
export interface RouteErrorBody {
  error: string;
  code: string;
  requestId: string;
}

/** A JSON response with `cache-control: no-store` and `nosniff`, which every API route uses. */
export function json<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: RESPONSE_HEADERS });
}

/**
 * Parses the request body as JSON, capped at `maximumBytes` (1 MiB by default): a larger Content-Length or
 * body throws 413 payload_too_large, and invalid JSON throws 400 invalid_json. The body is checked again
 * after reading because Content-Length can be absent or wrong. The result is not validated against `T`.
 */
export async function readJson<T>(request: Request, maximumBytes = 1_048_576): Promise<T> {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maximumBytes) {
    throw new AppError(413, 'payload_too_large', 'The request body is too large.');
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > maximumBytes) {
    throw new AppError(413, 'payload_too_large', 'The request body is too large.');
  }

  try {
    return JSON.parse(raw) as T;
  } catch (error) {
    throw new AppError(400, 'invalid_json', 'The request body must be valid JSON.', { cause: error });
  }
}

/**
 * CSRF guard for state-changing routes: throws 403 invalid_origin unless the Origin header is present and
 * its host equals the Host header.
 */
export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origin || !host) {
    throw new AppError(403, 'invalid_origin', 'The request origin is not allowed.');
  }

  if (!URL.canParse(origin) || new URL(origin).host !== host) {
    throw new AppError(403, 'invalid_origin', 'The request origin is not allowed.');
  }
}

/**
 * Turns a thrown error into the JSON error response, tagged with a fresh requestId. An AppError below 500
 * shows its message; a 5xx AppError or any other error is logged with the requestId and answered with a
 * generic message, so internal details never reach the client.
 */
export function routeError(error: unknown): NextResponse {
  const requestId = randomUUID();
  if (error instanceof AppError) {
    if (error.status >= 500) console.error(`[${requestId}] ${error.code}`, error);
    return json<RouteErrorBody>(
      {
        error: error.status >= 500 ? 'The service could not complete the request.' : error.message,
        code: error.code,
        requestId,
      },
      error.status,
    );
  }

  console.error(`[${requestId}] unexpected_error`, error);
  return json<RouteErrorBody>(
    { error: 'The service could not complete the request.', code: 'unexpected_error', requestId },
    500,
  );
}

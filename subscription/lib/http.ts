import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AppError } from './errors';

const RESPONSE_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: RESPONSE_HEADERS });
}

export async function readJson<T>(request: Request, maximumBytes = 1_048_576): Promise<{ raw: string; body: T }> {
  const contentLength = Number(request.headers.get('content-length') || 0);
  if (contentLength > maximumBytes) {
    throw new AppError(413, 'payload_too_large', 'The request body is too large.');
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > maximumBytes) {
    throw new AppError(413, 'payload_too_large', 'The request body is too large.');
  }

  try {
    return { raw, body: JSON.parse(raw) as T };
  } catch (error) {
    throw new AppError(400, 'invalid_json', 'The request body must be valid JSON.', { cause: error });
  }
}

export function assertSameOrigin(request: NextRequest): void {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (!origin || !host) {
    throw new AppError(403, 'invalid_origin', 'The request origin is not allowed.');
  }

  try {
    if (new URL(origin).host !== host) {
      throw new AppError(403, 'invalid_origin', 'The request origin is not allowed.');
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(403, 'invalid_origin', 'The request origin is not allowed.', { cause: error });
  }
}

export function routeError(error: unknown): NextResponse {
  const requestId = randomUUID();
  if (error instanceof AppError) {
    if (error.status >= 500) console.error(`[${requestId}] ${error.code}`, error);
    return json(
      {
        error: error.status >= 500 ? 'The service could not complete the request.' : error.message,
        code: error.code,
        requestId,
      },
      error.status,
    );
  }

  console.error(`[${requestId}] unexpected_error`, error);
  return json(
    { error: 'The service could not complete the request.', code: 'unexpected_error', requestId },
    500,
  );
}

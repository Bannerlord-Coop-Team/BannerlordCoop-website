import { record } from '@/lib/guards';

export type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; prUrl: string };

/**
 * Turns the /api/submit-pr response into what the form shows. `body` is the parsed JSON, or
 * undefined when the response had none that parsed, which is treated like a network failure.
 */
export function submissionOutcome(
  status: number,
  body: unknown,
  failureMessage: string,
): SubmissionState {
  if (body === undefined) return { kind: 'error', message: `${failureMessage} Please try again.` };

  const result = record(body);
  const ok = status >= 200 && status < 300;
  if (ok && result?.ok === true && typeof result.prUrl === 'string' && result.prUrl) {
    return { kind: 'success', prUrl: result.prUrl };
  }

  const message = typeof result?.error === 'string' && result.error ? result.error : failureMessage;
  const requestId = typeof result?.requestId === 'string' && result.requestId
    ? ` (reference: ${result.requestId})`
    : '';
  return { kind: 'error', message: `${message}${requestId}` };
}

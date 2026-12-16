import { describe, expect, it } from 'vitest';
import { submissionOutcome } from '../app/editor/submission-outcome';

const FAILURE = 'The pull request could not be created.';

describe('submissionOutcome', () => {
  it('reports the pull request of a successful submission', () => {
    expect(submissionOutcome(200, { ok: true, prUrl: 'https://github.com/o/r/pull/1' }, FAILURE))
      .toEqual({ kind: 'success', prUrl: 'https://github.com/o/r/pull/1' });
  });

  it("shows the server's message for a rejected submission", () => {
    const body = { error: 'You have already submitted this character.', code: 'already_claimed' };

    expect(submissionOutcome(409, body, FAILURE))
      .toEqual({ kind: 'error', message: 'You have already submitted this character.' });
  });

  it('appends the request ID so the member can quote it', () => {
    const body = { error: 'GitHub is unavailable.', code: 'github_unavailable', requestId: 'req-123' };

    expect(submissionOutcome(503, body, FAILURE))
      .toEqual({ kind: 'error', message: 'GitHub is unavailable. (reference: req-123)' });
  });

  it('falls back to the failure message when a success has no pull request URL', () => {
    expect(submissionOutcome(200, { ok: true }, FAILURE)).toEqual({ kind: 'error', message: FAILURE });
  });

  it('asks for a retry when the body could not be parsed', () => {
    expect(submissionOutcome(502, undefined, FAILURE))
      .toEqual({ kind: 'error', message: `${FAILURE} Please try again.` });
  });
});

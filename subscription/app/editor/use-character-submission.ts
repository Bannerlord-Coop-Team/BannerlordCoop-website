'use client';

import { type FormEvent, useState } from 'react';
import { withBasePath } from '@/lib/base-path';
import type { EditorTab } from '@/lib/editor-tabs';
import type { SubmitPrRequest, SubmitPrResponse } from '@/lib/submit-pr-contract';
import { submissionOutcome, type SubmissionState } from './submission-outcome';

export type { SubmissionState } from './submission-outcome';

interface CharacterSubmissionOptions {
  /** Whether the form is complete; request and confirm do nothing while it is false. */
  canSubmit: boolean;
  /** Shown when the server rejects the submission without its own message. */
  failureMessage: string;
}

/**
 * Drives one editor's submission: open the confirmation dialog, then POST the
 * payload to /api/submit-pr and track the result.
 */
export function useCharacterSubmission(
  editor: EditorTab,
  buildPayload: () => Omit<SubmitPrRequest, 'editor'>,
  { canSubmit, failureMessage }: CharacterSubmissionOptions,
) {
  const [submission, setSubmission] = useState<SubmissionState>({ kind: 'idle' });
  const [confirmationOpen, setConfirmationOpen] = useState(false);

  function request(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    setConfirmationOpen(true);
  }

  async function confirm() {
    if (!canSubmit) return;
    setConfirmationOpen(false);
    setSubmission({ kind: 'submitting' });

    const payload: SubmitPrRequest = { editor, ...buildPayload() };
    let status = 0;
    let body: SubmitPrResponse | undefined;
    try {
      const response = await fetch(withBasePath('/api/submit-pr'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      status = response.status;
      body = (await response.json()) as SubmitPrResponse;
    } catch {
      // A network failure or an unparseable body leaves body undefined, so the form asks for a retry.
    }
    setSubmission(submissionOutcome(status, body, failureMessage));
  }

  return {
    editor,
    /** Whether the form is complete, which also enables the submit button. */
    canSubmit,
    submission,
    confirmationOpen,
    request,
    confirm,
    cancel: () => setConfirmationOpen(false),
    /** Clears an earlier error or success after the form changes. */
    reset: () => setSubmission({ kind: 'idle' }),
  };
}

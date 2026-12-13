'use client';

import { type FormEvent, useState } from 'react';
import { withBasePath } from '@/lib/base-path';
import type { EditorTab } from '@/lib/editor-tabs';

export type SubmissionState =
  | { kind: 'idle' }
  | { kind: 'submitting' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; prUrl: string };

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
  buildPayload: () => Record<string, string>,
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

    let response: Response;
    let result: { error?: string; prUrl?: string };
    try {
      response = await fetch(withBasePath('/api/submit-pr'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ editor, ...buildPayload() }),
      });
      result = (await response.json()) as { error?: string; prUrl?: string };
    } catch {
      setSubmission({ kind: 'error', message: `${failureMessage} Please try again.` });
      return;
    }

    if (!response.ok || !result.prUrl) {
      setSubmission({ kind: 'error', message: result.error || failureMessage });
      return;
    }
    setSubmission({ kind: 'success', prUrl: result.prUrl });
  }

  return {
    submission,
    confirmationOpen,
    request,
    confirm,
    cancel: () => setConfirmationOpen(false),
    /** Clears an earlier error or success after the form changes. */
    reset: () => setSubmission({ kind: 'idle' }),
  };
}

'use client';

import { editorLabel } from '@/lib/editor-tabs';
import { SubmissionConfirmation } from './submission-confirmation';
import type { useCharacterSubmission } from './use-character-submission';

interface SubmissionPanelProps {
  submission: ReturnType<typeof useCharacterSubmission>;
  prompt: string;
  detail: string;
  submitLabel: string;
  submittingLabel: string;
}

/** The submit button, its status line, and the final confirmation dialog shared by every editor. */
export function SubmissionPanel({
  submission: { editor, canSubmit, submission, confirmationOpen, confirm, cancel },
  prompt,
  detail,
  submitLabel,
  submittingLabel,
}: SubmissionPanelProps) {
  const submitting = submission.kind === 'submitting';
  return (
    <div className="form-submission-panel">
      <div className="submission-copy">
        <strong>{prompt}</strong>
        <span>{detail}</span>
      </div>
      <button
        className="primary-button submit-button"
        type="submit"
        disabled={!canSubmit || submitting}
      >
        <span>{submitting ? submittingLabel : submitLabel}</span>
        <span className="button-arrow" aria-hidden="true">→</span>
      </button>
      <div className="submission-status" aria-live="polite">
        {submission.kind === 'error' ? <p className="form-error">{submission.message}</p> : null}
        {submission.kind === 'success' ? (
          <p className="success-message">
            Pull request created.{' '}
            <a href={submission.prUrl} target="_blank" rel="noreferrer">Open it on GitHub -&gt;</a>
          </p>
        ) : null}
      </div>
      {/* The modal renders in the top layer; inside the form its type="button" buttons never submit. */}
      {confirmationOpen ? (
        <SubmissionConfirmation
          subject={editorLabel(editor)}
          submitting={submitting}
          onCancel={cancel}
          onConfirm={() => void confirm()}
        />
      ) : null}
    </div>
  );
}

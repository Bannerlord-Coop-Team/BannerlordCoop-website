'use client';

import { useEffect, useRef } from 'react';
import type { EditorLabel } from '@/lib/editor-tabs';

interface SubmissionConfirmationProps {
  subject: EditorLabel;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * The modal "are you sure" dialog before a one-time submission. Escape and backdrop clicks cancel, except
 * while submitting, when the dialog cannot be dismissed.
 */
export function SubmissionConfirmation({
  subject,
  submitting,
  onCancel,
  onConfirm,
}: SubmissionConfirmationProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      className="submission-confirmation"
      ref={dialogRef}
      aria-labelledby="submission-confirmation-title"
      aria-describedby="submission-confirmation-warning"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitting) onCancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !submitting) onCancel();
      }}
    >
      <div className="submission-confirmation-content">
        <p className="eyebrow">Final confirmation</p>
        <h2 id="submission-confirmation-title">Are you sure?</h2>
        <div className="submission-confirmation-warning" id="submission-confirmation-warning">
          <strong>Your {subject} can only be submitted once.</strong>
          <p>
            If you request changes later, you currently need to contact Bannerlord Coop
            Discord support. Requested changes are not guaranteed.
          </p>
        </div>
        <div className="submission-confirmation-actions">
          <button type="button" className="confirmation-cancel" onClick={onCancel} disabled={submitting} autoFocus>
            Go back
          </button>
          <button type="button" className="primary-button" onClick={onConfirm} disabled={submitting}>
            {submitting ? 'Submitting…' : `Yes, submit my ${subject}`}
          </button>
        </div>
      </div>
    </dialog>
  );
}

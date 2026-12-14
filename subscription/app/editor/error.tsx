'use client';

import { UNAVAILABLE_COPY } from '../unavailable-copy';

/**
 * Shown when the editor page fails to render, for example when D1 cannot find or create the
 * subscription row. Such a failure is a passing outage, so it gets the landing page's unavailable
 * copy and a way back instead of Next's bare error page. The server log has the error under its digest.
 */
export default function EditorError({ error }: { error: Error & { digest?: string } }) {
  return (
    <main className="access-panel editor-error" aria-labelledby="editor-error-title">
      <div className="access-panel-inner">
        <div className="panel-heading">
          <p className="step-label">{UNAVAILABLE_COPY.step}</p>
          <h2 id="editor-error-title">{UNAVAILABLE_COPY.title}</h2>
          <p>{UNAVAILABLE_COPY.body}</p>
        </div>
        <a className="primary-button" href={UNAVAILABLE_COPY.action.href}>
          <span>{UNAVAILABLE_COPY.action.label}</span>
          <span className="button-arrow" aria-hidden="true">→</span>
        </a>
        {error.digest ? <p className="support-note">Reference: {error.digest}</p> : null}
      </div>
    </main>
  );
}

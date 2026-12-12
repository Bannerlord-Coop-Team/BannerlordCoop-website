import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SubmissionConfirmation } from '../app/editor/submission-confirmation';

describe('submission confirmation', () => {
  it.each(['NPC', 'Wanderer', 'Lord'] as const)('warns before submitting a %s', (subject) => {
    const markup = renderToStaticMarkup(
      <SubmissionConfirmation
        subject={subject}
        submitting={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    expect(markup).toContain('Are you sure?');
    expect(markup).toContain(`Your ${subject} can only be submitted once.`);
    expect(markup).toContain('Bannerlord Coop Discord support');
    expect(markup).toContain('Requested changes are not guaranteed.');
    expect(markup).toContain(`Yes, submit my ${subject}`);
  });
});

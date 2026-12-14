import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Editor } from '../app/editor/editor';
import type { EditorStatuses } from '../lib/editor-tabs';

function renderEditor(editors: EditorStatuses): string {
  return renderToStaticMarkup(
    <Editor
      reference="patreon-0123456789abcdef"
      characterIdentifier="4a76db7c"
      editors={editors}
    />,
  );
}

function tabButton(markup: string, tab: string): string {
  return markup.match(new RegExp(`<button[^>]*id="editor-tab-${tab}"[^>]*>`))?.[0] || '';
}

function lockMessage(markup: string, tab: string): string | undefined {
  return markup.match(new RegExp(`id="editor-tab-${tab}-lock-message">([^<]*)<`))?.[1];
}

describe('editor tabs', () => {
  it('shows all tabs and a tier message beneath each locked tab', () => {
    const markup = renderEditor({ npc: 'open', wanderer: 'locked', lord: 'locked' });

    expect(tabButton(markup, 'npc')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).toContain('disabled');
    expect(tabButton(markup, 'lord')).toContain('disabled');
    expect(markup.match(/You need a higher tier/g)).toHaveLength(2);
  });

  it('unlocks all three tabs when every editor is open', () => {
    const markup = renderEditor({ npc: 'open', wanderer: 'open', lord: 'open' });

    expect(tabButton(markup, 'npc')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).not.toContain('disabled');
    expect(tabButton(markup, 'lord')).not.toContain('disabled');
    expect(markup).not.toContain('You need a higher tier');
  });

  it('labels a claimed tab as submitted and a locked one as needing a higher tier', () => {
    const markup = renderEditor({ npc: 'claimed', wanderer: 'locked', lord: 'open' });

    expect(lockMessage(markup, 'npc')).toBe('Already submitted');
    expect(lockMessage(markup, 'wanderer')).toBe('You need a higher tier');
    expect(lockMessage(markup, 'lord')).toBeUndefined();
  });

  it('disables a claimed NPC but opens the next open editor', () => {
    const markup = renderEditor({ npc: 'claimed', wanderer: 'open', lord: 'locked' });

    expect(tabButton(markup, 'npc')).toContain('disabled');
    expect(tabButton(markup, 'wanderer')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).toContain('aria-selected="true"');
    expect(markup).toContain('Already submitted');
    expect(markup).toContain('You need a higher tier');
  });

  it('selects the Lord tab when it is the only open editor', () => {
    const markup = renderEditor({ npc: 'locked', wanderer: 'locked', lord: 'open' });

    expect(tabButton(markup, 'lord')).toContain('aria-selected="true"');
    expect(markup).not.toContain('This editor is coming soon.');
  });

  it('shows a completion message when no editor is open', () => {
    const markup = renderEditor({ npc: 'claimed', wanderer: 'locked', lord: 'locked' });

    expect(markup).toContain('All available editors have been submitted.');
    expect(markup).not.toContain('Create your town character.');
  });
});

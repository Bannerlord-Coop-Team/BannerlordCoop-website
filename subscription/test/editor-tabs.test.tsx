import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Editor } from '../app/editor/editor';

function renderEditor(
  access: { npc: boolean; wanderer: boolean; lord: boolean },
  claimed = { npc: false, wanderer: false, lord: false },
): string {
  return renderToStaticMarkup(
    <Editor
      platform="patreon"
      reference="patreon-0123456789abcdef"
      npcIdentifier="4a76db7c"
      access={access}
      claimed={claimed}
    />,
  );
}

function tabButton(markup: string, tab: string): string {
  return markup.match(new RegExp(`<button[^>]*id="editor-tab-${tab}"[^>]*>`))?.[0] || '';
}

describe('editor tabs', () => {
  it('shows all tabs and a tier message beneath each locked tab', () => {
    const markup = renderEditor({ npc: true, wanderer: false, lord: false });

    expect(tabButton(markup, 'npc')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).toContain('disabled');
    expect(tabButton(markup, 'lord')).toContain('disabled');
    expect(markup.match(/You need a higher tier/g)).toHaveLength(2);
    expect(markup).toContain('Create your town character.');
    expect(markup).toContain('<span>Location</span>');
    expect(markup).toContain('<option value="tavern" selected="">Tavern (tavern)</option>');
    expect(markup).toContain('<option value="lordshall">Lord&#x27;s Hall (lordshall)</option>');
    expect(markup).toContain('<option value="prison">Prison (prison)</option>');
  });

  it('renders all three tabs unlocked for Tera Supporters', () => {
    const markup = renderEditor({ npc: true, wanderer: true, lord: true });

    expect(tabButton(markup, 'npc')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).not.toContain('disabled');
    expect(tabButton(markup, 'lord')).not.toContain('disabled');
    expect(markup).not.toContain('You need a higher tier');
  });

  it('disables a claimed NPC but opens the next entitled editor', () => {
    const markup = renderEditor(
      { npc: true, wanderer: true, lord: false },
      { npc: true, wanderer: false, lord: false },
    );

    expect(tabButton(markup, 'npc')).toContain('disabled');
    expect(tabButton(markup, 'wanderer')).not.toContain('disabled');
    expect(tabButton(markup, 'wanderer')).toContain('aria-selected="true"');
    expect(markup).toContain('Already submitted');
    expect(markup).toContain('You need a higher tier');
    expect(markup).toContain('Create your Wanderer.');
    expect(markup).toContain('Introduction story');
    expect(markup).toContain('Skill archetype');
  });

  it('limits Wanderer equipment to the inexpensive civilian catalogue', () => {
    const markup = renderEditor(
      { npc: false, wanderer: true, lord: false },
      { npc: false, wanderer: false, lord: false },
    );

    expect(markup).toContain('Simple Cloth Tunic');
    expect(markup).toContain('Leather Gloves');
    expect(markup).not.toContain('bearhead');
    expect(markup).not.toContain('leopard_pelt');
    expect(markup).not.toContain('decorated_imperial_gauntlets');
    expect(markup).not.toContain('decorated_imperial_boots');
  });

  it('renders the Lord editor with every native command archetype', () => {
    const markup = renderEditor(
      { npc: false, wanderer: false, lord: true },
      { npc: false, wanderer: false, lord: false },
    );

    expect(tabButton(markup, 'lord')).toContain('aria-selected="true"');
    expect(markup).toContain('Create your Lord.');
    expect(markup).toContain('Choose battle and civilian outfits independently');
    expect(markup).toContain('<span>Battle outfit and skill preset</span>');
    expect(markup).toContain('<span>Civilian outfit preset</span>');
    expect(markup).toContain('<span>Character sex</span>');
    expect(markup).toContain('<option value="true">Female</option>');
    expect(markup).toContain('0/50 characters');
    expect(markup).toContain('spc_skolderbrotva_leader_0');
    expect(markup).toContain('spc_eleftheroi_leader_3');
    expect(markup).not.toContain('This editor is coming soon.');
  });

  it('shows a completion message when every entitled editor is claimed', () => {
    const markup = renderEditor(
      { npc: true, wanderer: false, lord: false },
      { npc: true, wanderer: false, lord: false },
    );

    expect(markup).toContain('All available editors have been submitted.');
    expect(markup).not.toContain('Create your town character.');
  });
});

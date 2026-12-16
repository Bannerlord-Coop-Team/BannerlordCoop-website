import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  enableNpcCharacterAttribute,
  mergeFixedTownNpcXml,
} from '../lib/xml-roster';

const ROSTER = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <!-- Keep this comment and every existing entry. -->
  <NPCCharacter id="coop_fixed_npc_existing" />
</NPCCharacters>
`;
const CONTRIBUTION = `<NPCCharacter
  id="coop_fixed_npc_new"
  name="{=!}New member">
  <skills />
</NPCCharacter>
`;

describe('fixed-town NPC roster merging', () => {
  it('inserts one indented NPC before the roster closing tag', () => {
    const merged = mergeFixedTownNpcXml(ROSTER, CONTRIBUTION);

    expect(XMLValidator.validate(merged)).toBe(true);
    expect(merged).toContain('<!-- Keep this comment and every existing entry. -->');
    expect(merged).toContain('  <NPCCharacter\n    id="coop_fixed_npc_new"');
    expect(merged.indexOf('coop_fixed_npc_existing')).toBeLessThan(merged.indexOf('coop_fixed_npc_new'));
    expect(merged.indexOf('coop_fixed_npc_new')).toBeLessThan(merged.indexOf('</NPCCharacters>'));
  });

  it('rejects an NPC ID that is already in the roster', () => {
    const duplicate = CONTRIBUTION.replace('coop_fixed_npc_new', 'coop_fixed_npc_existing');

    expect(() => mergeFixedTownNpcXml(ROSTER, duplicate)).toThrow(/already contains/i);
  });

  it('reports a broken roster as 502 but a broken contribution as 409', () => {
    expect(() => mergeFixedTownNpcXml('<NPCCharacter />', CONTRIBUTION))
      .toThrow(expect.objectContaining({ status: 502, code: 'invalid_github_roster' }));
    expect(() => mergeFixedTownNpcXml(ROSTER, '<Other />'))
      .toThrow(expect.objectContaining({ status: 409, code: 'invalid_npc_contribution' }));
  });

  it('does not mistake attribute-like dialogue text for coop_enabled', () => {
    const roster = `<NPCCharacters>
  <NPCCharacter
    id='coop_fixed_npc_4a76db7c'
    coop_dialogue='The words coop_enabled="true" are dialogue.'
    coop_enabled="false" />
</NPCCharacters>`;

    const enabled = enableNpcCharacterAttribute(roster, 'coop_fixed_npc_4a76db7c', 'coop_enabled', 'fixed-town roster');

    expect(enabled).toContain(`coop_dialogue='The words coop_enabled="true" are dialogue.'`);
    expect(enabled).toContain('coop_enabled="true" />');
  });

  it.each([
    ['a self-closing tag', '<NPCCharacter id="coop_fixed_npc_4a76db7c" />', '<NPCCharacter id="coop_fixed_npc_4a76db7c"  coop_enabled="true"/>'],
    ['an open tag', '<NPCCharacter id="coop_fixed_npc_4a76db7c"><face /></NPCCharacter>', '<NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="true"><face /></NPCCharacter>'],
  ])('adds a missing coop_enabled attribute to %s', (_label, character, expected) => {
    const enabled = enableNpcCharacterAttribute(`<NPCCharacters>\n  ${character}\n</NPCCharacters>`, 'coop_fixed_npc_4a76db7c', 'coop_enabled', 'fixed-town roster');

    expect(enabled).toBe(`<NPCCharacters>\n  ${expected}\n</NPCCharacters>`);
    expect(XMLValidator.validate(enabled)).toBe(true);
  });

  it('rejects an enable request when the subscriber NPC is not in the roster', () => {
    expect(() => enableNpcCharacterAttribute(ROSTER, 'coop_fixed_npc_missing', 'coop_enabled', 'fixed-town roster')).toThrow(/could not find/i);
  });

  it.each([
    ['NPC', 'coop_fixed_npc_', 'coop_enabled'],
    ['Wanderer', 'coop_wanderer_', 'is_template'],
    ['Lord', 'coop_team_lord_', 'is_template'],
  ] as const)('sets only the matching %s %s attribute back to true', (_label, prefix, attribute) => {
    const roster = `<NPCCharacters>
  <NPCCharacter id="${prefix}4a76db7c" ${attribute}="false" />
  <NPCCharacter id="${prefix}other" ${attribute}="false" />
</NPCCharacters>`;

    const enabled = enableNpcCharacterAttribute(roster, `${prefix}4a76db7c`, attribute, 'roster');

    expect(XMLValidator.validate(enabled)).toBe(true);
    expect(enabled).toContain(`id="${prefix}4a76db7c" ${attribute}="true"`);
    expect(enabled).toContain(`id="${prefix}other" ${attribute}="false"`);
    expect(enableNpcCharacterAttribute(enabled, `${prefix}4a76db7c`, attribute, 'roster')).toBe(enabled);
  });
});

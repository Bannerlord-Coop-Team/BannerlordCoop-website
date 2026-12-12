import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  disableFixedTownNpcXml,
  enableFixedTownNpcXml,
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

  it('rejects a target file that is not the shared NPCCharacters roster', () => {
    expect(() => mergeFixedTownNpcXml('<NPCCharacter />', CONTRIBUTION)).toThrow(/NPCCharacters/i);
  });

  it('changes only the matching NPC coop_enabled attribute to false', () => {
    const roster = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <NPCCharacter
    id="coop_fixed_npc_4a76db7c"
    name="{=!}Member NPC"
    coop_enabled="true">
    <skills />
  </NPCCharacter>
  <NPCCharacter id="coop_fixed_npc_other" coop_enabled="true" />
</NPCCharacters>
`;

    const disabled = disableFixedTownNpcXml(roster, 'coop_fixed_npc_4a76db7c');

    expect(XMLValidator.validate(disabled)).toBe(true);
    expect(disabled).toContain('id="coop_fixed_npc_4a76db7c"\n    name="{=!}Member NPC"\n    coop_enabled="false"');
    expect(disabled).toContain('id="coop_fixed_npc_other" coop_enabled="true"');
  });

  it('does not mistake attribute-like dialogue text for coop_enabled', () => {
    const roster = `<NPCCharacters>
  <NPCCharacter
    id='coop_fixed_npc_4a76db7c'
    coop_dialogue='The words coop_enabled="true" are dialogue.'
    coop_enabled="true" />
</NPCCharacters>`;

    const disabled = disableFixedTownNpcXml(roster, 'coop_fixed_npc_4a76db7c');

    expect(disabled).toContain(`coop_dialogue='The words coop_enabled="true" are dialogue.'`);
    expect(disabled).toContain('coop_enabled="false" />');
  });

  it('rejects a disable request when the subscriber NPC is not in the roster', () => {
    expect(() => disableFixedTownNpcXml(ROSTER, 'coop_fixed_npc_missing')).toThrow(/could not find/i);
  });

  it('changes only the matching NPC coop_enabled attribute back to true', () => {
    const roster = `<NPCCharacters>
  <NPCCharacter id="coop_fixed_npc_4a76db7c" coop_enabled="false" />
  <NPCCharacter id="coop_fixed_npc_other" coop_enabled="false" />
</NPCCharacters>`;

    const enabled = enableFixedTownNpcXml(roster, 'coop_fixed_npc_4a76db7c');

    expect(XMLValidator.validate(enabled)).toBe(true);
    expect(enabled).toContain('id="coop_fixed_npc_4a76db7c" coop_enabled="true"');
    expect(enabled).toContain('id="coop_fixed_npc_other" coop_enabled="false"');
    expect(enableFixedTownNpcXml(enabled, 'coop_fixed_npc_4a76db7c')).toBe(enabled);
  });
});

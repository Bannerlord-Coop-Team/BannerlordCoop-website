import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  enableNpcCharacterAttribute,
  mergeMinorFactionLordXml,
  mergeMinorFactionTemplateXml,
} from '../lib/xml-roster';

const LORD_ROSTER = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <NPCCharacter id="coop_team_lord_deadbeef" is_template="true" />
</NPCCharacters>
`;
const LORD = `<NPCCharacter id="coop_team_lord_4a76db7c" is_template="true" />\n`;
const FACTIONS = `<?xml version="1.0" encoding="utf-8"?>
<Factions>
  <Faction id="coop_team">
    <minor_faction_character_templates>
      <template id="NPCCharacter.coop_team_lord_deadbeef" />
    </minor_faction_character_templates>
  </Faction>
</Factions>
`;

describe('minor-faction Lord roster merging and lifecycle', () => {
  it('adds the Lord and its Coop Team faction reference without replacing existing entries', () => {
    const lords = mergeMinorFactionLordXml(LORD_ROSTER, LORD);
    const factions = mergeMinorFactionTemplateXml(FACTIONS, 'coop_team_lord_', '4a76db7c');

    expect(XMLValidator.validate(lords)).toBe(true);
    expect(XMLValidator.validate(factions)).toBe(true);
    expect(lords).toContain('coop_team_lord_deadbeef');
    expect(lords).toContain('coop_team_lord_4a76db7c');
    expect(factions).toContain('NPCCharacter.coop_team_lord_deadbeef');
    expect(factions).toContain('NPCCharacter.coop_team_lord_4a76db7c');
  });

  it('sets only the matching Lord is_template state', () => {
    const disabled = `<NPCCharacters>
  <NPCCharacter id="coop_team_lord_deadbeef" is_template="false" />
  <NPCCharacter id="coop_team_lord_0badf00d" is_template="false" />
</NPCCharacters>`;
    expect(enableNpcCharacterAttribute(disabled, 'coop_team_lord_deadbeef', 'is_template', 'Lord roster')).toBe(`<NPCCharacters>
  <NPCCharacter id="coop_team_lord_deadbeef" is_template="true" />
  <NPCCharacter id="coop_team_lord_0badf00d" is_template="false" />
</NPCCharacters>`);
  });

  it('rejects duplicate Lord and faction reference IDs', () => {
    expect(() => mergeMinorFactionLordXml(
      LORD_ROSTER,
      LORD.replace('coop_team_lord_4a76db7c', 'coop_team_lord_deadbeef'),
    )).toThrow(/already contains/i);
    expect(() => mergeMinorFactionTemplateXml(
      FACTIONS,
      'coop_team_lord_',
      'deadbeef',
    )).toThrow(/already contains/i);
  });
});

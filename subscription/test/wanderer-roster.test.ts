import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  enableNpcCharacterAttribute,
  mergeWandererStringsXml,
  mergeWandererXml,
} from '../lib/xml-roster';

const WANDERER_ROSTER = `<?xml version="1.0" encoding="utf-8"?>
<NPCCharacters>
  <NPCCharacter id="coop_wanderer_existing" is_template="true" />
</NPCCharacters>
`;
const WANDERER = `<NPCCharacter
  id="coop_wanderer_4a76db7c"
  is_template="true" />
`;
const STRING_ROSTER = `<?xml version="1.0" encoding="utf-8"?>
<strings>
  <string id="prebackstory.coop_wanderer_existing" text="{=!}Existing" />
</strings>
`;
const STRINGS = `<strings>
  <string id="prebackstory.coop_wanderer_4a76db7c" text="{=!}Opening" />
  <string id="generic_backstory.coop_wanderer_4a76db7c" text="{=!}Summary" />
</strings>
`;

describe('Wanderer roster merging and lifecycle', () => {
  it('merges a Wanderer and its strings without replacing existing records', () => {
    const roster = mergeWandererXml(WANDERER_ROSTER, WANDERER);
    const strings = mergeWandererStringsXml(STRING_ROSTER, STRINGS);

    expect(XMLValidator.validate(roster)).toBe(true);
    expect(XMLValidator.validate(strings)).toBe(true);
    expect(roster).toContain('coop_wanderer_existing');
    expect(roster).toContain('coop_wanderer_4a76db7c');
    expect(strings).toContain('prebackstory.coop_wanderer_existing');
    expect(strings).toContain('generic_backstory.coop_wanderer_4a76db7c');
  });

  it('sets only the matching Wanderer is_template state', () => {
    const disabled = `<NPCCharacters>
  <NPCCharacter id="coop_wanderer_existing" is_template="false" />
  <NPCCharacter id="coop_wanderer_other" is_template="false" />
</NPCCharacters>`;
    expect(enableNpcCharacterAttribute(disabled, 'coop_wanderer_existing', 'is_template', 'Wanderer roster')).toBe(`<NPCCharacters>
  <NPCCharacter id="coop_wanderer_existing" is_template="true" />
  <NPCCharacter id="coop_wanderer_other" is_template="false" />
</NPCCharacters>`);
  });

  it('rejects duplicate Wanderer and string IDs', () => {
    expect(() => mergeWandererXml(
      WANDERER_ROSTER,
      WANDERER.replace('coop_wanderer_4a76db7c', 'coop_wanderer_existing'),
    )).toThrow(/already contains/i);
    expect(() => mergeWandererStringsXml(
      STRING_ROSTER,
      STRINGS.replaceAll('coop_wanderer_4a76db7c', 'coop_wanderer_existing'),
    )).toThrow(/already contain/i);
  });
});

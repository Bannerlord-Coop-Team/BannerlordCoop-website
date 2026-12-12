import { describe, expect, it } from 'vitest';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateFixedTownNpcXml,
  NPC_GREETING_MAX_LENGTH,
  type FixedTownNpcInput,
} from '../lib/xml-client';
import { validateSubmittedXml } from '../lib/xml-server';

const REFERENCE = 'patreon-0123456789abcdef';
const NPC_IDENTIFIER = '4a76db7c';
const NPC: FixedTownNpcInput = {
  uniqueId: NPC_IDENTIFIER,
  displayName: 'Alexa & the Brave',
  isFemale: true,
  culture: 'empire',
  settlement: 'town_ES1',
  location: 'arena',
  greeting: 'Welcome to "my" tavern & stay awhile.',
  faceTemplate: 'townswoman_empire',
  equipment: {
    head: 'leather_cap',
    cape: '',
    body: 'empire_dress',
    gloves: '',
    leg: 'wrapped_shoes',
  },
};

describe('fixed-town NPC XML generation and validation', () => {
  it('replaces the template fields, escapes values, and omits empty armor slots', () => {
    const xml = generateFixedTownNpcXml(NPC);

    expect(xml).toContain('id="coop_fixed_npc_4a76db7c"');
    expect(xml).toContain('name="{=!}Alexa &amp; the Brave"');
    expect(xml).toContain('culture="Culture.empire"');
    expect(xml).toContain('coop_location="arena"');
    expect(xml).toContain('coop_dialogue="Welcome to &quot;my&quot; tavern &amp; stay awhile."');
    expect(xml).toContain('value="BodyProperty.townswoman_empire"');
    expect(xml).toContain('slot="Head" id="Item.leather_cap"');
    expect(xml).not.toContain('slot="Cape"');
    expect(xml).not.toContain('slot="Gloves"');
    expect(xml).not.toContain('REPLACE_ME');
    expect(xml).not.toContain('FIXED-TOWN NPC FORM');
    expect(validateSubmittedXml(xml, REFERENCE, NPC_IDENTIFIER)).toBe(xml);
  });

  it('rejects unsafe XML and changes to fixed template values', () => {
    const valid = generateFixedTownNpcXml(NPC);

    expect(() => validateSubmittedXml(
      valid.replace('coop_location="arena"', 'coop_location="market"'),
      REFERENCE,
      NPC_IDENTIFIER,
    ))
      .toThrow(/invalid required field/i);
    expect(() => validateSubmittedXml(valid, REFERENCE, 'deadbeef')).toThrow(/required field/i);
    expect(() => validateSubmittedXml(
      valid.replace('Item.leather_cap', 'Item.not_a_real_head_item'),
      REFERENCE,
      NPC_IDENTIFIER,
    )).toThrow(/equipment/i);
    expect(() =>
      validateSubmittedXml(
        `<!DOCTYPE NPCCharacter [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>${valid}`,
        REFERENCE,
        NPC_IDENTIFIER,
      ),
    ).toThrow(/DTD|entity/i);
  });

  it('rejects names and greetings over their editor limits', () => {
    const overlongName = generateFixedTownNpcXml({
      ...NPC,
      displayName: 'A'.repeat(CHARACTER_NAME_MAX_LENGTH + 1),
    });
    const overlongGreeting = generateFixedTownNpcXml({
      ...NPC,
      greeting: 'A'.repeat(NPC_GREETING_MAX_LENGTH + 1),
    });

    expect(() => validateSubmittedXml(
      overlongName,
      REFERENCE,
      NPC_IDENTIFIER,
    )).toThrow(/invalid required field/i);
    expect(() => validateSubmittedXml(
      overlongGreeting,
      REFERENCE,
      NPC_IDENTIFIER,
    )).toThrow(/invalid required field/i);
  });

  it('counts escaped XML characters by their visible length', () => {
    const boundaryXml = generateFixedTownNpcXml({
      ...NPC,
      displayName: '&'.repeat(CHARACTER_NAME_MAX_LENGTH),
      greeting: '<'.repeat(NPC_GREETING_MAX_LENGTH),
    });

    expect(validateSubmittedXml(boundaryXml, REFERENCE, NPC_IDENTIFIER)).toBe(boundaryXml);
  });
});

import { describe, expect, it } from 'vitest';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateFixedTownNpcXml,
  NPC_GREETING_MAX_LENGTH,
  type FixedTownNpcInput,
} from '../lib/xml-client';
import { AppError } from '../lib/errors';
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

function thrownCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    if (error instanceof AppError) return error.code;
    throw error;
  }
  return undefined;
}

const NAME = 'name="{=!}Alexa &amp; the Brave"';
const GREETING = 'coop_dialogue="Welcome to &quot;my&quot; tavern &amp; stay awhile."';
const HEAD = '<equipment slot="Head" id="Item.leather_cap" />';

const NPC_TAMPERS: [string, (xml: string) => string, string][] = [
  ['default_group changed', (xml) => xml.replace('default_group="Infantry"', 'default_group="Cavalry"'), 'invalid_npc_template'],
  ['level raised', (xml) => xml.replace('level="1"', 'level="30"'), 'invalid_npc_template'],
  ['level removed', (xml) => xml.replace('level="1"', ''), 'invalid_npc_template'],
  ['is_hero="true"', (xml) => xml.replace('is_hero="false"', 'is_hero="true"'), 'invalid_npc_template'],
  ['is_template="true"', (xml) => xml.replace('is_template="false"', 'is_template="true"'), 'invalid_npc_template'],
  ['occupation changed', (xml) => xml.replace('occupation="Townsfolk"', 'occupation="Wanderer"'), 'invalid_npc_template'],
  ['shown in the encyclopedia', (xml) => xml.replace('is_hidden_encyclopedia="true"', 'is_hidden_encyclopedia="false"'), 'invalid_npc_template'],
  ['spawn tag changed', (xml) => xml.replace('coop_spawn_tag="npc_common"', 'coop_spawn_tag="npc_special"'), 'invalid_npc_template'],
  ['coop_enabled="false"', (xml) => xml.replace('coop_enabled="true"', 'coop_enabled="false"'), 'invalid_npc_template'],
  ['character id changed', (xml) => xml.replace('id="coop_fixed_npc_4a76db7c"', 'id="coop_fixed_npc_deadbeef"'), 'invalid_npc_fields'],
  ['character id prefix changed', (xml) => xml.replace('id="coop_fixed_npc_4a76db7c"', 'id="coop_wanderer_4a76db7c"'), 'invalid_npc_fields'],
  ['name without the {=!} prefix', (xml) => xml.replace(NAME, 'name="Alexa"'), 'invalid_npc_fields'],
  ['blank name', (xml) => xml.replace(NAME, 'name="{=!}   "'), 'invalid_npc_fields'],
  ['over-long name', (xml) => xml.replace(NAME, `name="{=!}${'A'.repeat(CHARACTER_NAME_MAX_LENGTH + 1)}"`), 'invalid_npc_fields'],
  ['is_female not a boolean', (xml) => xml.replace('is_female="true"', 'is_female="yes"'), 'invalid_npc_fields'],
  ['culture not in the catalog', (xml) => xml.replace('culture="Culture.empire"', 'culture="Culture.nord"'), 'invalid_npc_fields'],
  ['culture without the Culture. prefix', (xml) => xml.replace('culture="Culture.empire"', 'culture="empire"'), 'invalid_npc_fields'],
  ['settlement not in the catalog', (xml) => xml.replace('coop_settlement="town_ES1"', 'coop_settlement="town_XX9"'), 'invalid_npc_fields'],
  ['location not in the catalog', (xml) => xml.replace('coop_location="arena"', 'coop_location="market"'), 'invalid_npc_fields'],
  ['blank greeting', (xml) => xml.replace(GREETING, 'coop_dialogue=" "'), 'invalid_npc_fields'],
  ['over-long greeting', (xml) => xml.replace(GREETING, `coop_dialogue="${'A'.repeat(NPC_GREETING_MAX_LENGTH + 1)}"`), 'invalid_npc_fields'],
  ['face template from the other sex', (xml) => xml.replace('BodyProperty.townswoman_empire', 'BodyProperty.townsman_empire'), 'invalid_npc_structure'],
  ['sex flipped under a female face', (xml) => xml.replace('is_female="true"', 'is_female="false"'), 'invalid_npc_structure'],
  ['face template not in the catalog', (xml) => xml.replace('BodyProperty.townswoman_empire', 'BodyProperty.lord_empire'), 'invalid_npc_structure'],
  ['skills element removed', (xml) => xml.replace('<skills />', ''), 'invalid_npc_structure'],
  ['battle roster instead of civilian', (xml) => xml.replace('civilian="true"', 'civilian="false"'), 'invalid_npc_structure'],
  ['duplicated slot="Head"', (xml) => xml.replace(HEAD, `${HEAD}\n      ${HEAD}`), 'invalid_npc_equipment'],
  ['unknown equipment slot', (xml) => xml.replace('slot="Head"', 'slot="Weapon0"'), 'invalid_npc_equipment'],
  ['unapproved gear item', (xml) => xml.replace('Item.leather_cap', 'Item.not_a_real_head_item'), 'invalid_npc_equipment'],
  ['gear item in the wrong slot', (xml) => xml.replace('Item.leather_cap', 'Item.wrapped_shoes'), 'invalid_npc_equipment'],
  ['gear item without the Item. prefix', (xml) => xml.replace('Item.leather_cap', 'leather_cap'), 'invalid_npc_equipment'],
  ['skill values injected', (xml) => xml.replace('<skills />', '<skills><skill id="OneHanded" value="300" /></skills>'), 'unexpected_xml_content'],
  ['an extra root attribute', (xml) => xml.replace('coop_enabled="true"', 'coop_enabled="true" is_clan_leader="true"'), 'unexpected_xml_content'],
  ['an extra Traits element', (xml) => xml.replace('<skills />', '<skills /><Traits><Trait id="Commander" value="20" /></Traits>'), 'unexpected_xml_content'],
  ['an extra EquipmentSet', (xml) => xml.replace('</Equipments>', '<EquipmentSet id="lord_set" /></Equipments>'), 'unexpected_xml_content'],
];

describe('fixed-town NPC XML generation and validation', () => {
  it.each(NPC_TAMPERS)('rejects tampered NPC XML: %s', (_label, tamper, expectedCode) => {
    const original = generateFixedTownNpcXml(NPC);
    const tampered = tamper(original);

    expect(tampered).not.toBe(original);
    expect(thrownCode(() => validateSubmittedXml(tampered, REFERENCE, NPC_IDENTIFIER))).toBe(expectedCode);
  });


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

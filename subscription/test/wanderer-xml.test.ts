import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { AppError } from '../lib/errors';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateWandererStringsXml,
  generateWandererXml,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
  type WandererInput,
} from '../lib/xml-client';
import {
  validateSubmittedWandererStrings,
  validateSubmittedWandererXml,
} from '../lib/xml-server';

const input: WandererInput = {
  uniqueId: '4a76db7c',
  displayName: 'Hasted & Friends',
  voice: 'ironic',
  age: 27,
  isFemale: false,
  culture: 'sturgia',
  skillTemplate: 'spc_wanderer_sturgia_4_skills',
  faceTemplate: 'fighter_sturgia',
  traits: {
    Calculating: 1,
    Generosity: 0,
    Honor: 0,
    Mercy: -1,
    Valor: 1,
  },
  equipment: {
    head: 'nordic_fur_cap',
    cape: 'battania_cloak',
    body: 'sturgia_light_tunic',
    gloves: 'leather_gloves',
    leg: 'sturgia_boots_a',
  },
  dialogue: {
    prebackstory: 'You want the quick version?',
    backstoryA: 'I crossed the northern roads.',
    backstoryB: 'The work taught me to read tracks.',
    backstoryC: 'My last company broke apart.',
    response1: 'A scout would be useful.',
    response2: 'That story leaves something out.',
    backstoryD: 'If the terms are fair, hire me.',
    genericBackstory: 'A Sturgian scout looking for a capable company.',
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

const HEAD = '<equipment slot="Head" id="Item.nordic_fur_cap" />';
const VALOR = '<Trait id="Valor" value="1" />';

const WANDERER_TAMPERS: [string, (xml: string) => string, string][] = [
  ['occupation changed', (xml) => xml.replace('occupation="Wanderer"', 'occupation="Lord"'), 'invalid_wanderer_template'],
  ['is_hero="true"', (xml) => xml.replace('is_hero="false"', 'is_hero="true"'), 'invalid_wanderer_template'],
  ['is_template="false"', (xml) => xml.replace('is_template="true"', 'is_template="false"'), 'invalid_wanderer_template'],
  ['default_group changed', (xml) => xml.replace('default_group="Infantry"', 'default_group="Cavalry"'), 'invalid_wanderer_template'],
  ['character id changed', (xml) => xml.replace('id="coop_wanderer_4a76db7c"', 'id="coop_wanderer_deadbeef"'), 'invalid_wanderer_fields'],
  ['character id prefix changed', (xml) => xml.replace('id="coop_wanderer_4a76db7c"', 'id="coop_fixed_npc_4a76db7c"'), 'invalid_wanderer_fields'],
  ['name without the {=!} prefix', (xml) => xml.replace('name="{=!}Hasted &amp; Friends"', 'name="Hasted"'), 'invalid_wanderer_fields'],
  ['over-long name', (xml) => xml.replace('name="{=!}Hasted &amp; Friends"', `name="{=!}${'A'.repeat(CHARACTER_NAME_MAX_LENGTH + 1)}"`), 'invalid_wanderer_fields'],
  ['voice not in the list', (xml) => xml.replace('voice="ironic"', 'voice="booming"'), 'invalid_wanderer_fields'],
  ['age below the range', (xml) => xml.replace('age="27"', `age="${WANDERER_MIN_AGE - 1}"`), 'invalid_wanderer_fields'],
  ['age above the range', (xml) => xml.replace('age="27"', `age="${WANDERER_MAX_AGE + 1}"`), 'invalid_wanderer_fields'],
  ['fractional age', (xml) => xml.replace('age="27"', 'age="27.5"'), 'invalid_wanderer_fields'],
  ['non-numeric age', (xml) => xml.replace('age="27"', 'age="old"'), 'invalid_wanderer_fields'],
  ['age with a decimal point', (xml) => xml.replace('age="27"', 'age="27.0"'), 'invalid_wanderer_fields'],
  ['age in hex', (xml) => xml.replace('age="27"', 'age="0x1B"'), 'invalid_wanderer_fields'],
  ['age padded with spaces', (xml) => xml.replace('age="27"', 'age=" 27 "'), 'invalid_wanderer_fields'],
  ['is_female not a boolean', (xml) => xml.replace('is_female="false"', 'is_female="no"'), 'invalid_wanderer_fields'],
  ['culture not in the catalog', (xml) => xml.replace('culture="Culture.sturgia"', 'culture="Culture.nord"'), 'invalid_wanderer_fields'],
  ['skill template from another culture', (xml) => xml.replace('SkillSet.spc_wanderer_sturgia_4_skills', 'SkillSet.spc_wanderer_vlandia_11_skills'), 'invalid_wanderer_fields'],
  ['culture changed under the skill template', (xml) => xml.replace('culture="Culture.sturgia"', 'culture="Culture.vlandia"'), 'invalid_wanderer_fields'],
  ['face from another culture', (xml) => xml.replace('BodyProperty.fighter_sturgia', 'BodyProperty.fighter_vlandia'), 'invalid_wanderer_face'],
  ['face from the other sex', (xml) => xml.replace('BodyProperty.fighter_sturgia', 'BodyProperty.townswoman_sturgia'), 'invalid_wanderer_face'],
  ['sex flipped under a male face', (xml) => xml.replace('is_female="false"', 'is_female="true"'), 'invalid_wanderer_face'],
  ['every trait removed (all neutral)', (xml) => xml.replace(/ *<Trait [^>]*\/>\n/g, ''), 'invalid_wanderer_traits'],
  ['trait value out of range (2)', (xml) => xml.replace(VALOR, '<Trait id="Valor" value="2" />'), 'invalid_wanderer_traits'],
  ['neutral trait written out (0)', (xml) => xml.replace(VALOR, '<Trait id="Valor" value="0" />'), 'invalid_wanderer_traits'],
  ['unknown trait name', (xml) => xml.replace(VALOR, '<Trait id="Cunning" value="1" />'), 'invalid_wanderer_traits'],
  ['command trait added', (xml) => xml.replace(VALOR, `${VALOR}<Trait id="Commander" value="1" />`), 'invalid_wanderer_traits'],
  ['duplicated trait', (xml) => xml.replace(VALOR, `${VALOR}<Trait id="Valor" value="-1" />`), 'invalid_wanderer_traits'],
  ['duplicated slot="Head"', (xml) => xml.replace(HEAD, `${HEAD}\n      ${HEAD}`), 'invalid_wanderer_equipment'],
  ['unknown equipment slot', (xml) => xml.replace('slot="Head"', 'slot="Weapon0"'), 'invalid_wanderer_equipment'],
  ['unapproved gear item', (xml) => xml.replace('Item.nordic_fur_cap', 'Item.not_a_real_head_item'), 'invalid_wanderer_equipment'],
  ['battle roster instead of civilian', (xml) => xml.replace('civilian="true"', 'civilian="false"'), 'invalid_wanderer_equipment'],
  ['equipment template from another culture', (xml) => xml.replace('npc_companion_equipment_template_sturgia', 'npc_companion_equipment_template_vlandia'), 'invalid_wanderer_equipment'],
  ['equipment template marked civilian', (xml) => xml.replace('id="npc_companion_equipment_template_sturgia"', 'id="npc_companion_equipment_template_sturgia" equipmentType="Civilian"'), 'unexpected_xml_content'],
  ['skill values injected', (xml) => xml.replace('<Traits>', '<skills><skill id="OneHanded" value="300" /></skills><Traits>'), 'unexpected_xml_content'],
  ['an extra root attribute', (xml) => xml.replace('occupation="Wanderer"', 'occupation="Wanderer" level="40"'), 'unexpected_xml_content'],
  ['second equipment template', (xml) => xml.replace('</Equipments>', '  <EquipmentSet id="npc_companion_equipment_template_sturgia" />\n  </Equipments>'), 'invalid_wanderer_equipment'],
];

const STRINGS_TAMPERS: [string, (xml: string) => string][] = [
  ['ID for another character', (xml) => xml.replace('prebackstory.coop_wanderer_4a76db7c', 'prebackstory.coop_wanderer_deadbeef')],
  ['unknown dialogue ID', (xml) => xml.replace('prebackstory.coop_wanderer_4a76db7c', 'intro.coop_wanderer_4a76db7c')],
  ['duplicated ID', (xml) => xml.replace('response_2.coop_wanderer_4a76db7c', 'response_1.coop_wanderer_4a76db7c')],
  ['missing entry', (xml) => xml.replace(/ *<string\n *id="backstory_d\.[^/]*\/>\n/, '')],
  ['extra entry', (xml) => xml.replace('</strings>', '  <string id="extra" text="{=!}x" />\n</strings>')],
  ['text without the {=!} prefix', (xml) => xml.replace('text="{=!}You want the quick version?"', 'text="You want the quick version?"')],
  ['blank text', (xml) => xml.replace('text="{=!}You want the quick version?"', 'text="{=!}  "')],
];

describe('Wanderer XML generation and validation', () => {
  it.each(WANDERER_TAMPERS)('rejects tampered Wanderer XML: %s', (_label, tamper, expectedCode) => {
    const original = generateWandererXml(input);
    const tampered = tamper(original);

    expect(tampered).not.toBe(original);
    expect(thrownCode(() => validateSubmittedWandererXml(
      tampered,
      'patreon-0123456789abcdef',
      '4a76db7c',
    ))).toBe(expectedCode);
  });

  it.each(STRINGS_TAMPERS)('rejects tampered Wanderer strings: %s', (_label, tamper) => {
    const original = generateWandererStringsXml(input);
    const tampered = tamper(original);

    expect(tampered).not.toBe(original);
    expect(thrownCode(() => validateSubmittedWandererStrings(
      tampered,
      'patreon-0123456789abcdef',
      '4a76db7c',
    ))).toBe('invalid_wanderer_strings');
  });


  it('creates an approved native Wanderer template and eight dialogue entries', () => {
    const wandererXml = generateWandererXml(input);
    const stringsXml = generateWandererStringsXml(input);
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
    const strings = parser.parse(stringsXml).strings.string;

    expect(XMLValidator.validate(wandererXml)).toBe(true);
    expect(XMLValidator.validate(stringsXml)).toBe(true);
    expect(wandererXml).toContain('id="coop_wanderer_4a76db7c"');
    expect(wandererXml).toContain('name="{=!}Hasted &amp; Friends"');
    expect(wandererXml).toContain('is_template="true"');
    expect(wandererXml).toContain('skill_template="SkillSet.spc_wanderer_sturgia_4_skills"');
    expect(wandererXml).toContain('id="npc_companion_equipment_template_sturgia"');
    expect(strings).toHaveLength(8);
    expect(strings.map((entry: Record<string, string>) => entry['@_id'])).toContain(
      'generic_backstory.coop_wanderer_4a76db7c',
    );
    expect(validateSubmittedWandererXml(
      wandererXml,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(wandererXml);
    expect(validateSubmittedWandererStrings(
      stringsXml,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(stringsXml);
  });

  it('rejects expensive gear outside the Wanderer allow-list', () => {
    const expensive = generateWandererXml({
      ...input,
      equipment: { ...input.equipment, gloves: 'decorated_imperial_gauntlets' },
    });

    expect(() => validateSubmittedWandererXml(
      expensive,
      'boosty-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/expensive or invalid/i);
  });

  it('allows the optional civilian outfit to be left empty', () => {
    const withoutManualGear = generateWandererXml({
      ...input,
      equipment: { head: '', cape: '', body: '', gloves: '', leg: '' },
    });

    expect(validateSubmittedWandererXml(
      withoutManualGear,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(withoutManualGear);
  });

  it('rejects a skill template from a different culture', () => {
    const mismatched = generateWandererXml({
      ...input,
      skillTemplate: 'spc_wanderer_vlandia_11_skills',
    });

    expect(() => validateSubmittedWandererXml(
      mismatched,
      'afdian-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/invalid required field/i);
  });

  it('requires every template-specific dialogue ID', () => {
    const incomplete = generateWandererStringsXml(input)
      .replace(/  <string\n    id="response_2[\s\S]*?" \/>\n/, '');

    expect(() => validateSubmittedWandererStrings(
      incomplete,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/all eight/i);
  });

  it('enforces the purpose-sized name and dialogue limits', () => {
    const overlongName = generateWandererXml({
      ...input,
      displayName: 'A'.repeat(CHARACTER_NAME_MAX_LENGTH + 1),
    });

    expect(() => validateSubmittedWandererXml(
      overlongName,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/invalid required field/i);

    for (const { key, maxLength } of WANDERER_DIALOGUE_FIELDS) {
      const overlongDialogue = generateWandererStringsXml({
        ...input,
        dialogue: { ...input.dialogue, [key]: 'A'.repeat(maxLength + 1) },
      });
      expect(() => validateSubmittedWandererStrings(
        overlongDialogue,
        'patreon-0123456789abcdef',
        '4a76db7c',
      ), key).toThrow(/all eight/i);
    }
  });

  it('counts escaped dialogue characters by their visible length', () => {
    const opening = WANDERER_DIALOGUE_FIELDS.find(({ key }) => key === 'prebackstory');
    if (!opening) throw new Error('Opening dialogue field is missing.');
    const boundaryStrings = generateWandererStringsXml({
      ...input,
      dialogue: {
        ...input.dialogue,
        prebackstory: '&'.repeat(opening.maxLength),
      },
    });

    expect(validateSubmittedWandererStrings(
      boundaryStrings,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(boundaryStrings);
  });
});

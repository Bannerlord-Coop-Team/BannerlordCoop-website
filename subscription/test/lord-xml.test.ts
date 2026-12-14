import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { AppError } from '../lib/errors';
import { isLordFaceTemplate } from '../lib/lord-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateLordXml,
  type LordInput,
} from '../lib/xml-client';
import { validateSubmittedLordXml } from '../lib/xml-server';

const input: LordInput = {
  uniqueId: '4a76db7c',
  displayName: 'Hasted & Company',
  voice: 'ironic',
  isFemale: false,
  faceTemplate: 'fighter_sturgia',
  skillTemplate: 'spc_skolderbrotva_leader_0_skills',
  battleEquipmentSet: 'spc_skolderbrotva_leader_0',
  civilianEquipmentSet: 'spc_skolderbrotva_leader_0',
  traits: {
    Calculating: -1,
    Generosity: -1,
    Honor: 1,
    Mercy: -1,
    Valor: 1,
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

const HONOR = '<Trait id="Honor" value="1" />';
const COMBAT_SET = '<EquipmentSet id="spc_skolderbrotva_leader_0" />';

const LORD_TAMPERS: [string, (xml: string) => string, string][] = [
  ['occupation changed', (xml) => xml.replace('occupation="Lord"', 'occupation="Wanderer"'), 'invalid_lord_template'],
  ['is_hero="true"', (xml) => xml.replace('is_hero="false"', 'is_hero="true"'), 'invalid_lord_template'],
  ['is_template="false"', (xml) => xml.replace('is_template="true"', 'is_template="false"'), 'invalid_lord_template'],
  ['default_group changed', (xml) => xml.replace('default_group="Infantry"', 'default_group="Cavalry"'), 'invalid_lord_template'],
  ['culture changed', (xml) => xml.replace('culture="Culture.sturgia"', 'culture="Culture.vlandia"'), 'invalid_lord_template'],
  ['character id changed', (xml) => xml.replace('id="coop_team_lord_4a76db7c"', 'id="coop_team_lord_deadbeef"'), 'invalid_lord_fields'],
  ['voice not in the list', (xml) => xml.replace('voice="ironic"', 'voice="booming"'), 'invalid_lord_fields'],
  ['is_female not a boolean', (xml) => xml.replace('is_female="false"', 'is_female="no"'), 'invalid_lord_fields'],
  ['face template not approved for Lords', (xml) => xml.replace('BodyProperty.fighter_sturgia', 'BodyProperty.fighter_vlandia'), 'invalid_lord_face'],
  ['face from the other sex', (xml) => xml.replace('BodyProperty.fighter_sturgia', 'BodyProperty.townswoman_sturgia'), 'invalid_lord_face'],
  ['every personality trait removed', (xml) => xml.replace(/ *<Trait id="(?:Calculating|Generosity|Honor|Mercy|Valor)" [^>]*\/>\n/g, ''), 'invalid_lord_traits'],
  ['personality trait out of range (2)', (xml) => xml.replace(HONOR, '<Trait id="Honor" value="2" />'), 'invalid_lord_traits'],
  ['unknown trait name', (xml) => xml.replace(HONOR, '<Trait id="Cunning" value="1" />'), 'invalid_lord_traits'],
  ['duplicated trait', (xml) => xml.replace(HONOR, `${HONOR}<Trait id="Honor" value="-1" />`), 'invalid_lord_traits'],
  ['Commander raised', (xml) => xml.replace('<Trait id="Commander" value="12" />', '<Trait id="Commander" value="20" />'), 'invalid_lord_traits'],
  ['KnightFightingSkills removed', (xml) => xml.replace('<Trait id="KnightFightingSkills" value="7" />', ''), 'invalid_lord_traits'],
  ['battle preset from another archetype', (xml) => xml.replace(COMBAT_SET, '<EquipmentSet id="spc_lakepike_leader_3" />'), 'invalid_lord_equipment'],
  ['skill template from another archetype', (xml) => xml.replace('SkillSet.spc_skolderbrotva_leader_0_skills', 'SkillSet.spc_skolderbrotva_leader_1_skills'), 'invalid_lord_equipment'],
  ['unknown civilian preset', (xml) => xml.replace(/id="spc_skolderbrotva_leader_0"(\s+equipmentType)/, 'id="not_a_native_lord_outfit"$1'), 'invalid_lord_equipment'],
  ['civilian preset made a second battle set', (xml) => xml.replace('equipmentType="Civilian"', ''), 'invalid_lord_equipment'],
  ['third equipment set', (xml) => xml.replace(COMBAT_SET, `${COMBAT_SET}${COMBAT_SET}`), 'invalid_lord_equipment'],
  ['equipment roster added', (xml) => xml.replace(COMBAT_SET, `${COMBAT_SET}<EquipmentRoster><equipment slot="Head" id="Item.leather_cap" /></EquipmentRoster>`), 'unexpected_xml_content'],
  ['skill values injected', (xml) => xml.replace('<Traits>', '<skills><skill id="OneHanded" value="300" /></skills><Traits>'), 'unexpected_xml_content'],
  ['an extra root attribute', (xml) => xml.replace('occupation="Lord"', 'occupation="Lord" age="900"'), 'unexpected_xml_content'],
];

describe('Lord XML generation and validation', () => {
  it.each(LORD_TAMPERS)('rejects tampered Lord XML: %s', (_label, tamper, expectedCode) => {
    const original = generateLordXml(input);
    const tampered = tamper(original);

    expect(tampered).not.toBe(original);
    expect(thrownCode(() => validateSubmittedLordXml(
      tampered,
      'patreon-0123456789abcdef',
      '4a76db7c',
    ))).toBe(expectedCode);
  });


  it('creates the approved Coop Team Lord template', () => {
    const xml = generateLordXml(input);

    expect(XMLValidator.validate(xml)).toBe(true);
    expect(xml).toContain('id="coop_team_lord_4a76db7c"');
    expect(xml).toContain('name="{=!}Hasted &amp; Company"');
    expect(xml).toContain('is_template="true"');
    expect(xml).toContain('is_female="false"');
    expect(xml).toContain('culture="Culture.sturgia"');
    expect(xml).toContain('skill_template="SkillSet.spc_skolderbrotva_leader_0_skills"');
    expect(xml.match(/id="spc_skolderbrotva_leader_0"/g)).toHaveLength(2);
    expect(xml).toContain('<Trait id="Commander" value="12" />');
    expect(xml).toContain('<Trait id="KnightFightingSkills" value="7" />');
    expect(validateSubmittedLordXml(
      xml,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(xml);
  });

  it('allows separate approved battle and civilian outfit presets', () => {
    const xml = generateLordXml({
      ...input,
      skillTemplate: 'spc_lakepike_leader_3_skills',
      battleEquipmentSet: 'spc_lakepike_leader_3',
      civilianEquipmentSet: 'spc_eleftheroi_leader_2',
    });

    expect(xml).toContain('<EquipmentSet id="spc_lakepike_leader_3" />');
    expect(xml).toContain('id="spc_eleftheroi_leader_2"\n      equipmentType="Civilian"');
    expect(validateSubmittedLordXml(
      xml,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(xml);
  });

  it('creates a female Lord with the approved Sturgian female face', () => {
    const xml = generateLordXml({
      ...input,
      isFemale: true,
      faceTemplate: 'townswoman_sturgia',
    });

    expect(xml).toContain('is_female="true"');
    expect(xml).toContain('value="BodyProperty.townswoman_sturgia"');
    expect(validateSubmittedLordXml(
      xml,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toBe(xml);
    expect(isLordFaceTemplate('townswoman_sturgia', true)).toBe(true);
    expect(isLordFaceTemplate('townswoman_sturgia', false)).toBe(false);
  });

  it('rejects an overlong name and a face for the wrong sex', () => {
    const overlongName = generateLordXml({
      ...input,
      displayName: 'A'.repeat(CHARACTER_NAME_MAX_LENGTH + 1),
    });
    const mismatchedFace = generateLordXml({
      ...input,
      isFemale: true,
    });

    expect(() => validateSubmittedLordXml(
      overlongName,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/invalid required field/i);
    expect(() => validateSubmittedLordXml(
      mismatchedFace,
      'patreon-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/face template/i);
  });

  it('rejects mismatched skill and equipment presets', () => {
    const mismatched = generateLordXml({
      ...input,
      skillTemplate: 'spc_lakepike_leader_3_skills',
    });

    expect(() => validateSubmittedLordXml(
      mismatched,
      'boosty-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/skill or equipment preset/i);
  });

  it('rejects an unknown civilian outfit preset', () => {
    const invalid = generateLordXml({
      ...input,
      civilianEquipmentSet: 'not_a_native_lord_outfit',
    });

    expect(() => validateSubmittedLordXml(
      invalid,
      'boosty-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/skill or equipment preset/i);
  });

  it('requires the fixed command traits and Coop Team identity settings', () => {
    const missingCommander = generateLordXml(input)
      .replace('    <Trait id="Commander" value="12" />\n', '');
    const wrongCulture = generateLordXml(input)
      .replace('culture="Culture.sturgia"', 'culture="Culture.empire"');

    expect(() => validateSubmittedLordXml(
      missingCommander,
      'afdian-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/command traits/i);
    expect(() => validateSubmittedLordXml(
      wrongCulture,
      'afdian-0123456789abcdef',
      '4a76db7c',
    )).toThrow(/Coop Team template/i);
  });
});

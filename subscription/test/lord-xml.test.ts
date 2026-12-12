import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  isLordFaceTemplate,
  LORD_ARCHETYPE_OPTIONS,
} from '../lib/lord-options';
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

describe('Lord XML generation and validation', () => {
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

  it('exposes every native minor-faction leader archetype without a value cap', () => {
    expect(LORD_ARCHETYPE_OPTIONS).toHaveLength(60);
    expect(LORD_ARCHETYPE_OPTIONS.map(({ value }) => value)).toContain(
      'spc_eleftheroi_leader_3',
    );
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

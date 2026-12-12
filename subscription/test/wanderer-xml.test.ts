import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import {
  CHARACTER_NAME_MAX_LENGTH,
  generateWandererStringsXml,
  generateWandererXml,
  WANDERER_DIALOGUE_FIELDS,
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

describe('Wanderer XML generation and validation', () => {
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

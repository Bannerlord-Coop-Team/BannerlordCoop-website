import { describe, expect, it } from 'vitest';
import { withSex } from '../lib/character-options';
import type { LordInput, WandererInput } from '../lib/character-rules';
import { isLordFaceTemplate, LORD_ARCHETYPE_OPTIONS, lordFaceOptions, withLordBattlePreset } from '../lib/lord-options';
import {
  isWandererFaceTemplate,
  isWandererSkillTemplate,
  wandererFaceOptions,
  wandererSkillOptions,
  withWandererCulture,
} from '../lib/wanderer-options';

const values = (options: readonly { value: string }[]) => options.map(({ value }) => value);

describe('Wanderer option filters', () => {
  it('lists only the skill archetypes of the chosen culture', () => {
    const options = wandererSkillOptions('sturgia');

    expect(options.length).toBeGreaterThan(0);
    expect(options.every(({ culture }) => culture === 'sturgia')).toBe(true);
    expect(values(options)).toContain('spc_wanderer_sturgia_4_skills');
    expect(wandererSkillOptions('')).toEqual([]);
  });

  it('lists only the face templates of the chosen culture and sex', () => {
    expect(values(wandererFaceOptions('sturgia', true))).toEqual(['townswoman_sturgia']);
    expect(values(wandererFaceOptions('sturgia', false))).toEqual(['fighter_sturgia', 'townsman_sturgia']);
    expect(wandererFaceOptions('not_a_culture', false)).toEqual([]);
  });

  it('accepts exactly the listed templates', () => {
    expect(isWandererSkillTemplate('spc_wanderer_sturgia_4_skills', 'sturgia')).toBe(true);
    expect(isWandererSkillTemplate('spc_wanderer_vlandia_11_skills', 'sturgia')).toBe(false);
    expect(isWandererSkillTemplate('spc_wanderer_sturgia_4_skills', undefined)).toBe(false);
    expect(isWandererFaceTemplate('townswoman_sturgia', 'sturgia', true)).toBe(true);
    expect(isWandererFaceTemplate('townswoman_sturgia', 'sturgia', false)).toBe(false);
    expect(isWandererFaceTemplate('townswoman_sturgia', 'vlandia', true)).toBe(false);
  });
});

describe('Lord option filters', () => {
  it('lists only the face templates of the chosen sex', () => {
    expect(values(lordFaceOptions(true))).toEqual(['townswoman_sturgia']);
    expect(values(lordFaceOptions(false))).not.toContain('townswoman_sturgia');
    expect(isLordFaceTemplate('fighter_lakepike', false)).toBe(true);
    expect(isLordFaceTemplate('fighter_lakepike', true)).toBe(false);
  });
});

describe('field updaters', () => {
  const wanderer = {
    culture: 'sturgia',
    skillTemplate: 'spc_wanderer_sturgia_4_skills',
    faceTemplate: 'fighter_sturgia',
    isFemale: false,
    displayName: 'Kept',
  } as WandererInput;

  it('clears the face template when the sex changes', () => {
    expect(withSex(wanderer, true)).toEqual({ ...wanderer, isFemale: true, faceTemplate: '' });
  });

  it('clears the skill and face templates when a Wanderer changes culture', () => {
    expect(withWandererCulture(wanderer, 'vlandia')).toEqual({
      ...wanderer,
      culture: 'vlandia',
      skillTemplate: '',
      faceTemplate: '',
    });
  });

  it('sets a Lord battle preset together with its skill template', () => {
    const [first, second] = LORD_ARCHETYPE_OPTIONS;
    const lord = { battleEquipmentSet: first.value, skillTemplate: first.skillTemplate, displayName: 'Kept' } as LordInput;

    expect(withLordBattlePreset(lord, second.value)).toEqual({
      ...lord,
      battleEquipmentSet: second.value,
      skillTemplate: second.skillTemplate,
    });
    expect(withLordBattlePreset(lord, 'not_a_preset')).toBe(lord);
  });
});

import { describe, expect, it } from 'vitest';
import {
  hasPersonalityTrait,
  isCulture,
  isPersonalityTrait,
  isVoice,
} from '../lib/character-options';
import { isLordFaceTemplate, lordFaceOptions } from '../lib/lord-options';
import {
  isWandererFaceTemplate,
  isWandererSkillTemplate,
  wandererFaceOptions,
  wandererSkillOptions,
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

describe('shared character options', () => {
  it('validates cultures, voices and personality traits', () => {
    expect(isCulture('khuzait')).toBe(true);
    expect(isCulture('Khuzait')).toBe(false);
    expect(isVoice('softspoken')).toBe(true);
    expect(isVoice('loud')).toBe(false);
    expect(isPersonalityTrait('Mercy')).toBe(true);
    expect(isPersonalityTrait('Commander')).toBe(false);
  });

  it('needs at least one non-neutral personality trait', () => {
    const neutral = { Calculating: 0, Generosity: 0, Honor: 0, Mercy: 0, Valor: 0 } as const;

    expect(hasPersonalityTrait(neutral)).toBe(false);
    expect(hasPersonalityTrait({ ...neutral, Mercy: -1 })).toBe(true);
  });
});

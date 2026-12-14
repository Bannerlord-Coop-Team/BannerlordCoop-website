import { describe, expect, it } from 'vitest';
import { isCulture } from '../lib/character-options';
import {
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
} from '../lib/npc-options';

describe('fixed-town NPC option catalogs', () => {
  it('validates catalog values and keeps face templates sex-specific', () => {
    expect(isCulture('sturgia')).toBe(true);
    expect(isCulture('not_a_culture')).toBe(false);
    expect(isNpcTown('town_S7')).toBe(true);
    expect(isNpcTown('town_V4')).toBe(false);
    expect(isNpcLocation('lordshall')).toBe(true);
    expect(isNpcLocation('market')).toBe(false);
    expect(isNpcFaceTemplate('townswoman_sturgia', true)).toBe(true);
    expect(isNpcFaceTemplate('townswoman_sturgia', false)).toBe(false);
    expect(isNpcGearValue('head', 'bearhead')).toBe(true);
    expect(isNpcGearValue('body', 'bearhead')).toBe(false);
  });
});

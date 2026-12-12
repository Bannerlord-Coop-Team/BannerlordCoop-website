import { describe, expect, it } from 'vitest';
import {
  isNpcCulture,
  isNpcFaceTemplate,
  isNpcGearValue,
  isNpcLocation,
  isNpcTown,
  NPC_CULTURE_OPTIONS,
  NPC_FACE_OPTIONS,
  NPC_GEAR_OPTIONS,
  NPC_LOCATION_OPTIONS,
  NPC_TOWN_OPTIONS,
} from '../lib/npc-options';

describe('fixed-town NPC option catalogs', () => {
  it('contains every option from the team-member guide', () => {
    expect(NPC_CULTURE_OPTIONS).toHaveLength(6);
    expect(NPC_FACE_OPTIONS).toHaveLength(12);
    expect(NPC_TOWN_OPTIONS).toHaveLength(53);
    expect(NPC_LOCATION_OPTIONS).toHaveLength(9);
    expect(NPC_GEAR_OPTIONS.head).toHaveLength(256);
    expect(NPC_GEAR_OPTIONS.cape).toHaveLength(91);
    expect(NPC_GEAR_OPTIONS.body).toHaveLength(246);
    expect(NPC_GEAR_OPTIONS.gloves).toHaveLength(35);
    expect(NPC_GEAR_OPTIONS.leg).toHaveLength(39);
  });

  it('validates catalog values and keeps face templates sex-specific', () => {
    expect(isNpcCulture('sturgia')).toBe(true);
    expect(isNpcCulture('not_a_culture')).toBe(false);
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

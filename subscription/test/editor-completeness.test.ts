import { describe, expect, it } from 'vitest';
import { isLordComplete } from '../lib/lord-options';
import { isFixedTownNpcComplete, NPC_GEAR_OPTIONS } from '../lib/npc-options';
import { isWandererComplete, WANDERER_GEAR_OPTIONS } from '../lib/wanderer-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  NPC_GREETING_MAX_LENGTH,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
  type FixedTownNpcInput,
  type LordInput,
  type WandererInput,
} from '../lib/xml-client';

const noEquipment = { head: '', cape: '', body: '', gloves: '', leg: '' };
const neutralTraits = { Calculating: 0, Generosity: 0, Honor: 0, Mercy: 0, Valor: 0 } as const;

describe('isFixedTownNpcComplete', () => {
  const npc: FixedTownNpcInput = {
    uniqueId: '4a76db7c',
    displayName: 'Hasted',
    isFemale: true,
    culture: 'sturgia',
    settlement: 'town_S7',
    location: 'tavern',
    greeting: 'Well met.',
    faceTemplate: 'townswoman_sturgia',
    equipment: { ...noEquipment, head: NPC_GEAR_OPTIONS.head[0] },
  };

  it('accepts a complete NPC', () => {
    expect(isFixedTownNpcComplete(npc)).toBe(true);
    expect(isFixedTownNpcComplete({ ...npc, equipment: noEquipment })).toBe(true);
  });

  it.each<[string, Partial<FixedTownNpcInput>]>([
    ['a blank name', { displayName: '   ' }],
    ['an overlong name', { displayName: 'x'.repeat(CHARACTER_NAME_MAX_LENGTH + 1) }],
    ['an unknown culture', { culture: 'not_a_culture' }],
    ['an unknown town', { settlement: 'town_V4' }],
    ['an unknown location', { location: 'market' }],
    ['a blank greeting', { greeting: ' ' }],
    ['an overlong greeting', { greeting: 'x'.repeat(NPC_GREETING_MAX_LENGTH + 1) }],
    ['a face template of the other sex', { isFemale: false }],
    ['an item outside the catalogue', { equipment: { ...noEquipment, head: 'not_an_item' } }],
  ])('rejects %s', (_, patch) => {
    expect(isFixedTownNpcComplete({ ...npc, ...patch })).toBe(false);
  });
});

describe('isWandererComplete', () => {
  const wanderer: WandererInput = {
    uniqueId: '4a76db7c',
    displayName: 'Hasted',
    voice: 'ironic',
    age: 27,
    isFemale: false,
    culture: 'sturgia',
    skillTemplate: 'spc_wanderer_sturgia_4_skills',
    faceTemplate: 'fighter_sturgia',
    traits: { ...neutralTraits, Valor: 1 },
    equipment: { ...noEquipment, body: WANDERER_GEAR_OPTIONS.body[0].value },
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

  it('accepts a complete Wanderer', () => {
    expect(isWandererComplete(wanderer)).toBe(true);
    expect(isWandererComplete({ ...wanderer, equipment: noEquipment })).toBe(true);
  });

  it.each<[string, Partial<WandererInput>]>([
    ['a blank name', { displayName: '' }],
    ['an overlong name', { displayName: 'x'.repeat(CHARACTER_NAME_MAX_LENGTH + 1) }],
    ['a fractional age', { age: 27.5 }],
    ['an age below the minimum', { age: WANDERER_MIN_AGE - 1 }],
    ['an age above the maximum', { age: WANDERER_MAX_AGE + 1 }],
    ['an unknown culture', { culture: 'not_a_culture' }],
    ['an unknown voice', { voice: 'not_a_voice' }],
    ['a skill template from another culture', { skillTemplate: 'spc_wanderer_vlandia_11_skills' }],
    ['a face template of the other sex', { isFemale: true }],
    ['only neutral traits', { traits: neutralTraits }],
    ['an item outside the civilian catalogue', { equipment: { ...noEquipment, head: 'bearhead' } }],
    ['a blank dialogue entry', { dialogue: { ...wanderer.dialogue, backstoryB: ' ' } }],
    ['an overlong dialogue entry', { dialogue: { ...wanderer.dialogue, response1: 'x'.repeat(181) } }],
  ])('rejects %s', (_, patch) => {
    expect(isWandererComplete({ ...wanderer, ...patch })).toBe(false);
  });
});

describe('isLordComplete', () => {
  const lord: LordInput = {
    uniqueId: '4a76db7c',
    displayName: 'Hasted',
    voice: 'ironic',
    isFemale: false,
    faceTemplate: 'fighter_sturgia',
    skillTemplate: 'spc_skolderbrotva_leader_0_skills',
    battleEquipmentSet: 'spc_skolderbrotva_leader_0',
    civilianEquipmentSet: 'spc_eleftheroi_leader_3',
    traits: { ...neutralTraits, Honor: -1 },
  };

  it('accepts a complete Lord', () => {
    expect(isLordComplete(lord)).toBe(true);
  });

  it.each<[string, Partial<LordInput>]>([
    ['a blank name', { displayName: ' ' }],
    ['an overlong name', { displayName: 'x'.repeat(CHARACTER_NAME_MAX_LENGTH + 1) }],
    ['an unknown voice', { voice: 'not_a_voice' }],
    ['a face template of the other sex', { isFemale: true }],
    ['a skill template that does not match the battle preset', { skillTemplate: 'spc_lakepike_leader_3_skills' }],
    ['an unknown civilian preset', { civilianEquipmentSet: 'not_a_preset' }],
    ['only neutral traits', { traits: neutralTraits }],
  ])('rejects %s', (_, patch) => {
    expect(isLordComplete({ ...lord, ...patch })).toBe(false);
  });
});

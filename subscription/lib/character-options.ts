// Options shared by more than one character editor. This module imports nothing, so the
// per-editor option modules and xml-client can all depend on it without a cycle.

export interface CharacterOption {
  value: string;
  label: string;
}

export const EQUIPMENT_SLOTS = [
  { key: 'head', label: 'Head', xmlSlot: 'Head' },
  { key: 'cape', label: 'Cape', xmlSlot: 'Cape' },
  { key: 'body', label: 'Body', xmlSlot: 'Body' },
  { key: 'gloves', label: 'Gloves', xmlSlot: 'Gloves' },
  { key: 'leg', label: 'Leg', xmlSlot: 'Leg' },
] as const;

export type EquipmentSlotKey = (typeof EQUIPMENT_SLOTS)[number]['key'];

export const CULTURE_OPTIONS = [
  { value: 'aserai', label: 'Aserai' },
  { value: 'battania', label: 'Battania' },
  { value: 'empire', label: 'Empire' },
  { value: 'khuzait', label: 'Khuzait' },
  { value: 'sturgia', label: 'Sturgia' },
  { value: 'vlandia', label: 'Vlandia' },
] as const satisfies readonly CharacterOption[];

export const VOICE_OPTIONS = [
  { value: 'curt', label: 'Curt' },
  { value: 'earnest', label: 'Earnest' },
  { value: 'ironic', label: 'Ironic' },
  { value: 'softspoken', label: 'Soft-spoken' },
] as const satisfies readonly CharacterOption[];

export const PERSONALITY_TRAIT_IDS = [
  'Calculating',
  'Generosity',
  'Honor',
  'Mercy',
  'Valor',
] as const;

export type PersonalityTraitKey = (typeof PERSONALITY_TRAIT_IDS)[number];
export type PersonalityTraitValue = -1 | 0 | 1;
export type PersonalityTraits = Record<PersonalityTraitKey, PersonalityTraitValue>;

export const PERSONALITY_TRAIT_OPTIONS: readonly { value: PersonalityTraitKey; label: string }[] =
  PERSONALITY_TRAIT_IDS.map((id) => ({ value: id, label: id }));

const cultureValues = new Set<string>(CULTURE_OPTIONS.map(({ value }) => value));
const voiceValues = new Set<string>(VOICE_OPTIONS.map(({ value }) => value));
const traitValues = new Set<string>(PERSONALITY_TRAIT_IDS);

/** Whether `value` is one of the six CULTURE_OPTIONS values (lowercase, without the `Culture.` prefix). */
export function isCulture(value: unknown): value is string {
  return typeof value === 'string' && cultureValues.has(value);
}

/** Whether `value` is one of the VOICE_OPTIONS values. */
export function isVoice(value: unknown): value is string {
  return typeof value === 'string' && voiceValues.has(value);
}

/** Whether `value` is one of the five personality trait IDs; says nothing about the trait's value. */
export function isPersonalityTrait(value: unknown): value is PersonalityTraitKey {
  return typeof value === 'string' && traitValues.has(value);
}

/** Whether at least one personality trait is non-neutral; Wanderers and Lords both need one. */
export function hasPersonalityTrait(traits: PersonalityTraits): boolean {
  return PERSONALITY_TRAIT_IDS.some((trait) => traits[trait] !== 0);
}

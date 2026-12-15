import { hasPersonalityTrait, isVoice } from './character-options';
import { CHARACTER_NAME_MAX_LENGTH, isWithinLength, type LordInput } from './character-rules';

export interface LordCatalogOption {
  value: string;
  label: string;
}

export interface LordArchetypeOption extends LordCatalogOption {
  origin: string;
  skillTemplate: string;
}

export interface LordFaceOption extends LordCatalogOption {
  isFemale: boolean;
}

const LORD_ARCHETYPE_GROUPS = [
  { prefix: 'spc_skolderbrotva_leader_', label: 'Skolderbroda', origin: 'Sturgia', skillSuffix: '_skills' },
  { prefix: 'spc_ghilman_leader_', label: 'Ghilman', origin: 'Aserai', skillSuffix: '' },
  { prefix: 'spc_legion_of_the_betrayed_leader_', label: 'Legion of the Betrayed', origin: 'Empire', skillSuffix: '' },
  { prefix: 'spc_company_of_the_boar_leader_', label: 'Company of the Boar', origin: 'Vlandia', skillSuffix: '' },
  { prefix: 'spc_wolfskins_leader_', label: 'Wolfskins', origin: 'Battania', skillSuffix: '' },
  { prefix: 'spc_beni_zilal_leader_', label: 'Beni Zilal', origin: 'Aserai', skillSuffix: '' },
  { prefix: 'spc_brotherhood_of_woods_leader_', label: 'Brotherhood of the Woods', origin: 'Vlandia', skillSuffix: '' },
  { prefix: 'spc_chosen_of_the_sky_leader_', label: 'Chosen of the Sky', origin: 'Khuzait', skillSuffix: '' },
  { prefix: 'spc_lakepike_leader_', label: 'Lakepike', origin: 'Sturgia', skillSuffix: '_skills' },
  { prefix: 'spc_hidden_hand_leader_', label: 'Hidden Hand', origin: 'Empire', skillSuffix: '' },
  { prefix: 'spc_embers_of_flame_leader_', label: 'Embers of the Flame', origin: 'Empire', skillSuffix: '' },
  { prefix: 'spc_jawwal_leader_', label: 'Jawwal', origin: 'Aserai', skillSuffix: '_skills' },
  { prefix: 'spc_karakhuzaits_leader_', label: 'Karakhuzaits', origin: 'Khuzait', skillSuffix: '' },
  { prefix: 'spc_forest_people_leader_', label: 'Forest People', origin: 'Sturgia', skillSuffix: '' },
  { prefix: 'spc_eleftheroi_leader_', label: 'Eleftheroi', origin: 'Empire', skillSuffix: '' },
] as const;

// Every native minor faction has leader presets numbered 0-3; scripts/generate-equipment-catalog.mjs
// repeats this count because it cannot import TypeScript.
const LEADER_PRESETS_PER_GROUP = 4;

export const LORD_ARCHETYPE_OPTIONS: readonly LordArchetypeOption[] = LORD_ARCHETYPE_GROUPS.flatMap(
  (group) => Array.from({ length: LEADER_PRESETS_PER_GROUP }, (_, index) => {
    const value = `${group.prefix}${index}`;
    return {
      value,
      label: `${group.label} leader ${index + 1}`,
      origin: group.origin,
      skillTemplate: `${value}${group.skillSuffix}`,
    };
  }),
);

export const LORD_FACE_OPTIONS = [
  { value: 'fighter_sturgia', label: 'Sturgian fighter', isFemale: false },
  { value: 'fighter_lakepike', label: 'Lakepike fighter', isFemale: false },
  { value: 'townsman_sturgia', label: 'Sturgian townsman', isFemale: false },
  { value: 'townswoman_sturgia', label: 'Sturgian townswoman', isFemale: true },
] as const satisfies readonly LordFaceOption[];

/** The face templates for a Lord of this sex. */
export function lordFaceOptions(isFemale: boolean): readonly LordFaceOption[] {
  return LORD_FACE_OPTIONS.filter((option) => option.isFemale === isFemale);
}

/** Whether `value` is an approved Lord face template for this sex. */
export function isLordFaceTemplate(value: unknown, isFemale: boolean): value is string {
  return typeof value === 'string'
    && lordFaceOptions(isFemale).some((option) => option.value === value);
}

/**
 * Whether the battle equipment set is a Lord archetype and `skillTemplate` is that same archetype's
 * skill template, so a submission cannot pair one preset's gear with another's skills.
 */
export function isLordArchetype(
  battleEquipmentSet: unknown,
  skillTemplate: unknown,
): battleEquipmentSet is string {
  return typeof battleEquipmentSet === 'string'
    && typeof skillTemplate === 'string'
    && LORD_ARCHETYPE_OPTIONS.some(
      (option) => option.value === battleEquipmentSet && option.skillTemplate === skillTemplate,
    );
}

/** Whether `value` is any Lord archetype preset; the civilian outfit may come from a different archetype than the battle one. */
export function isLordEquipmentSet(value: unknown): value is string {
  return typeof value === 'string'
    && LORD_ARCHETYPE_OPTIONS.some((option) => option.value === value);
}

/**
 * The Lord with `value` as its battle preset and that preset's skill template, or unchanged when `value`
 * is not a Lord archetype.
 */
export function withLordBattlePreset(input: LordInput, value: string): LordInput {
  const archetype = LORD_ARCHETYPE_OPTIONS.find((option) => option.value === value);
  return archetype ? { ...input, battleEquipmentSet: archetype.value, skillTemplate: archetype.skillTemplate } : input;
}

/** Whether every required field of a Lord holds an approved value, so it can be submitted. */
export function isLordComplete(lord: LordInput): boolean {
  return isWithinLength(lord.displayName, CHARACTER_NAME_MAX_LENGTH)
    && isVoice(lord.voice)
    && isLordFaceTemplate(lord.faceTemplate, lord.isFemale)
    && isLordArchetype(lord.battleEquipmentSet, lord.skillTemplate)
    && isLordEquipmentSet(lord.civilianEquipmentSet)
    && hasPersonalityTrait(lord.traits);
}

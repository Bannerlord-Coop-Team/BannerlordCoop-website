import {
  EQUIPMENT_SLOTS,
  hasPersonalityTrait,
  isCulture,
  isVoice,
  type CharacterOption,
  type EquipmentSlotKey,
} from './character-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
  type WandererInput,
} from './character-rules';

export interface WandererCultureOption extends CharacterOption {
  culture: string;
}

export interface WandererFaceOption extends WandererCultureOption {
  isFemale: boolean;
}

export const WANDERER_FACE_OPTIONS = [
  { value: 'fighter_aserai', label: 'Aserai fighter', culture: 'aserai', isFemale: false },
  { value: 'townsman_aserai', label: 'Aserai townsman', culture: 'aserai', isFemale: false },
  { value: 'townswoman_aserai', label: 'Aserai townswoman', culture: 'aserai', isFemale: true },
  { value: 'fighter_battania', label: 'Battanian fighter', culture: 'battania', isFemale: false },
  { value: 'townsman_battania', label: 'Battanian townsman', culture: 'battania', isFemale: false },
  { value: 'townswoman_battania', label: 'Battanian townswoman', culture: 'battania', isFemale: true },
  { value: 'fighter_empire', label: 'Imperial fighter', culture: 'empire', isFemale: false },
  { value: 'townsman_empire', label: 'Imperial townsman', culture: 'empire', isFemale: false },
  { value: 'townswoman_empire', label: 'Imperial townswoman', culture: 'empire', isFemale: true },
  { value: 'fighter_khuzait', label: 'Khuzait fighter', culture: 'khuzait', isFemale: false },
  { value: 'townsman_khuzait', label: 'Khuzait townsman', culture: 'khuzait', isFemale: false },
  { value: 'townswoman_khuzait', label: 'Khuzait townswoman', culture: 'khuzait', isFemale: true },
  { value: 'fighter_sturgia', label: 'Sturgian fighter', culture: 'sturgia', isFemale: false },
  { value: 'townsman_sturgia', label: 'Sturgian townsman', culture: 'sturgia', isFemale: false },
  { value: 'townswoman_sturgia', label: 'Sturgian townswoman', culture: 'sturgia', isFemale: true },
  { value: 'fighter_vlandia', label: 'Vlandian fighter', culture: 'vlandia', isFemale: false },
  { value: 'townsman_vlandia', label: 'Vlandian townsman', culture: 'vlandia', isFemale: false },
  { value: 'townswoman_vlandia', label: 'Vlandian townswoman', culture: 'vlandia', isFemale: true },
] as const satisfies readonly WandererFaceOption[];

export const WANDERER_SKILL_OPTIONS = [
  { value: 'spc_wanderer_aserai_0_skills', label: 'Scholar - desert scholar', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_1_skills', label: 'Golden - wealthy warrior', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_2_skills', label: 'Falcon - desert hunter', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_3_skills', label: 'Swordsman - duelist', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_4_skills', label: 'Prince - noble leader', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_5_skills', label: 'Hyena - scavenger bandit', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_6_skills', label: 'Of the Wastes - desert nomad', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_7_skills', label: 'Wanderer - desert traveller', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_8_skills', label: 'Spicevendor - merchant', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_9_skills', label: 'Leopardess - stealthy warrior', culture: 'aserai' },
  { value: 'spc_wanderer_aserai_10_skills', label: 'Engineer - desert engineer', culture: 'aserai' },
  { value: 'spc_wanderer_battania_0_skills', label: 'Healer - druidic healer', culture: 'battania' },
  { value: 'spc_wanderer_battania_1_skills', label: 'Red - berserker', culture: 'battania' },
  { value: 'spc_wanderer_battania_2_skills', label: 'Fairhair - noble leader', culture: 'battania' },
  { value: 'spc_wanderer_battania_3_skills', label: 'Ironbelly - resilient warrior', culture: 'battania' },
  { value: 'spc_wanderer_battania_4_skills', label: 'Horsethief - cavalry rogue', culture: 'battania' },
  { value: 'spc_wanderer_battania_5_skills', label: 'Ragged - scavenger', culture: 'battania' },
  { value: 'spc_wanderer_battania_6_skills', label: 'Blacktooth - savage warrior', culture: 'battania' },
  { value: 'spc_wanderer_battania_7_skills', label: 'Wanderer - forest guide', culture: 'battania' },
  { value: 'spc_wanderer_battania_8_skills', label: 'Ill-starred - cursed rogue', culture: 'battania' },
  { value: 'spc_wanderer_battania_9_skills', label: 'Cowthief - rural bandit', culture: 'battania' },
  { value: 'spc_wanderer_empire_0_skills', label: 'Scholar - academic', culture: 'empire' },
  { value: 'spc_wanderer_empire_1_skills', label: 'Bull - brute-force warrior', culture: 'empire' },
  { value: 'spc_wanderer_empire_2_skills', label: 'Silent - stealth specialist', culture: 'empire' },
  { value: 'spc_wanderer_empire_3_skills', label: 'Boar - aggressive fighter', culture: 'empire' },
  { value: 'spc_wanderer_empire_4_skills', label: 'Robber - thief and bandit', culture: 'empire' },
  { value: 'spc_wanderer_empire_5_skills', label: 'Butcher - close-quarters fighter', culture: 'empire' },
  { value: 'spc_wanderer_empire_6_skills', label: 'Of the Hills - ranger', culture: 'empire' },
  { value: 'spc_wanderer_empire_7_skills', label: 'Wanderer - explorer', culture: 'empire' },
  { value: 'spc_wanderer_empire_8_skills', label: 'Wronged - vengeful fighter', culture: 'empire' },
  { value: 'spc_wanderer_empire_9_skills', label: 'Black - assassin', culture: 'empire' },
  { value: 'spc_wanderer_empire_10_skills', label: 'Surgeon - medical expert', culture: 'empire' },
  { value: 'spc_wanderer_empire_11_skills', label: 'Dispossessed - survivor', culture: 'empire' },
  { value: 'spc_wanderer_khuzait_0_skills', label: 'Knowing - steppe scholar', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_1_skills', label: 'Hawk - horse archer', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_2_skills', label: 'Fatherless - orphan rogue', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_3_skills', label: 'Ironeye - sharpshooter', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_4_skills', label: 'Outcast - exiled warrior', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_5_skills', label: 'Mad - berserker', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_6_skills', label: 'Grey Falcon - veteran horse archer', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_7_skills', label: 'She-Wolf - warrior', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_8_skills', label: 'Alone - lone survivor', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_9_skills', label: 'Swift - messenger and scout', culture: 'khuzait' },
  { value: 'spc_wanderer_khuzait_10_skills', label: 'Ragged - poor survivor', culture: 'khuzait' },
  { value: 'spc_wanderer_sturgia_0_skills', label: 'Willowbark - herbalist', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_1_skills', label: 'Breakskull - two-handed fighter', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_2_skills', label: 'Lucky - gambler and rogue', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_3_skills', label: 'Bloodaxe - axe warrior', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_4_skills', label: 'Fish - sailor and river fighter', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_5_skills', label: 'Coalbiter - endurance warrior', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_6_skills', label: 'Frostbeard - veteran warrior', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_7_skills', label: 'Accursed - unlucky outcast', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_8_skills', label: 'Shieldmaiden - defensive fighter', culture: 'sturgia' },
  { value: 'spc_wanderer_sturgia_9_skills', label: 'Longknife - skirmisher', culture: 'sturgia' },
  { value: 'spc_wanderer_vlandia_0_skills', label: 'Bitterdraught - apothecary', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_1_skills', label: 'Loud - boastful knight', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_2_skills', label: 'Brave - courageous knight', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_3_skills', label: 'Grizzled - veteran knight', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_4_skills', label: 'Shark - aggressive knight', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_5_skills', label: 'Barrelchest - strong knight', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_6_skills', label: 'Of the Hills - hill fighter', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_7_skills', label: 'Huntress - hunter', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_8_skills', label: 'Smith - weaponsmith', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_9_skills', label: 'Black - knight turned rogue', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_10_skills', label: 'Wainwright - logistics expert', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_11_skills', label: 'Deadeye - crossbow specialist', culture: 'vlandia' },
  { value: 'spc_wanderer_vlandia_12_skills', label: 'Tracker - scout', culture: 'vlandia' },
] as const satisfies readonly WandererCultureOption[];

// This is deliberately narrower than the fixed-NPC catalogue. Every entry is a
// civilian cloth or leather piece with low armour, and high-status or plate gear
// is excluded so recruiting a submitted wanderer is not an equipment-farming shortcut.
export const WANDERER_GEAR_OPTIONS: Record<EquipmentSlotKey, readonly string[]> = {
  head: [
    'headscarf_d',
    'open_head_scarf',
    'desert_cap',
    'tuareg',
    'tied_head_wrapping',
    'wrapped_headcloth',
    'fur_hat',
    'cloth_headwrap',
    'nordic_leather_cap',
    'nordic_fur_cap',
    'roughhide_cap',
    'laced_cloth_coif',
    'imperial_leather_coif',
    'imperial_cloth_coif',
    'leather_cap',
    'pilgrim_hood',
    'head_wrapping',
    'womens_headwrap_b',
  ],
  cape: [
    'desert_fabric_shoulderpad',
    'battania_cloak',
    'a_battania_cloak_a',
    'green_hood',
    'female_hood',
    'female_scarf',
    'scarf',
    'wrapped_scarf',
    'empire_cape_a',
  ],
  body: [
    'long_desert_robe',
    'layered_robe',
    'desert_robe',
    'aserai_civil_b',
    'aserai_civil_e',
    'aserai_civil_f',
    'tassled_southern_robes',
    'burlap_waistcoat',
    'battania_dress_a',
    'battania_dress_b',
    'battania_civil_a',
    'battania_female_civil_a',
    'battania_light_armor_e',
    'steppe_armor',
    'steppe_robe',
    'khuzait_dress',
    'steppe_dress',
    'sackcloth_tunic',
    'cloth_tunic',
    'long_hemp_tunic',
    'long_woolen_tunic',
    'monk_robe',
    'northern_tunic',
    'tundra_tunic',
    'roughcloth_shortcoat',
    'northern_dress',
    'plain_dress',
    'heavy_nordic_tunic',
    'sturgia_light_tunic',
    'peasant_costume',
    'hemp_tunic',
    'tied_cloth_tunic',
    'empire_dress_b',
    'footmans_tunic',
    'tunic_with_shoulder_pads',
    'imperial_robes',
    'burlap_sack_dress',
    'tattered_rags',
    'ragged_robes',
  ],
  gloves: [
    'ragged_armwraps',
    'armwraps',
    'buttoned_leather_bracers',
    'strapped_leather_bracers',
    'roughtied_leather_bracers',
    'eastern_wrapped_armguards',
    'leather_gloves',
  ],
  leg: [
    'southern_moccasins',
    'wrapped_shoes',
    'rough_tied_boots',
    'battania_woodland_boots',
    'battania_fur_boots',
    'highland_boots',
    'wrapped_leather_boots',
    'eastern_leather_boots',
    'khuzait_curved_boots',
    'steppe_leather_boots',
    'leather_boots',
    'sturgia_boots_a',
    'sturgia_boots_b',
    'sturgia_boots_c',
    'sturgia_boots_d',
    'folded_town_boots',
    'leather_shoes',
    'ragged_boots',
  ],
};

const gearValues: Record<EquipmentSlotKey, Set<string>> = {
  head: new Set(WANDERER_GEAR_OPTIONS.head),
  cape: new Set(WANDERER_GEAR_OPTIONS.cape),
  body: new Set(WANDERER_GEAR_OPTIONS.body),
  gloves: new Set(WANDERER_GEAR_OPTIONS.gloves),
  leg: new Set(WANDERER_GEAR_OPTIONS.leg),
};

/** The skill archetypes a Wanderer of this culture can take. */
export function wandererSkillOptions(culture: string): readonly WandererCultureOption[] {
  return WANDERER_SKILL_OPTIONS.filter((option) => option.culture === culture);
}

/** The face templates for a Wanderer of this culture and sex. */
export function wandererFaceOptions(culture: string, isFemale: boolean): readonly WandererFaceOption[] {
  return WANDERER_FACE_OPTIONS.filter(
    (option) => option.culture === culture && option.isFemale === isFemale,
  );
}

/** Whether `value` is an approved Wanderer face template for this culture and sex. */
export function isWandererFaceTemplate(
  value: unknown,
  culture: unknown,
  isFemale: boolean,
): value is string {
  return typeof value === 'string' && typeof culture === 'string'
    && wandererFaceOptions(culture, isFemale).some((option) => option.value === value);
}

/** Whether `value` is an approved Wanderer skill archetype for this culture. */
export function isWandererSkillTemplate(value: unknown, culture: unknown): value is string {
  return typeof value === 'string' && typeof culture === 'string'
    && wandererSkillOptions(culture).some((option) => option.value === value);
}

/** Whether `value` is an approved Wanderer item ID (without the `Item.` prefix) for this equipment slot. */
export function isWandererGearValue(slot: EquipmentSlotKey, value: unknown): value is string {
  return typeof value === 'string' && gearValues[slot].has(value);
}

/** Whether every required field of a Wanderer holds an approved value, so it can be submitted. */
export function isWandererComplete(wanderer: WandererInput): boolean {
  const nameLength = wanderer.displayName.trim().length;
  return nameLength > 0
    && nameLength <= CHARACTER_NAME_MAX_LENGTH
    && Number.isInteger(wanderer.age)
    && wanderer.age >= WANDERER_MIN_AGE
    && wanderer.age <= WANDERER_MAX_AGE
    && isCulture(wanderer.culture)
    && isVoice(wanderer.voice)
    && isWandererSkillTemplate(wanderer.skillTemplate, wanderer.culture)
    && isWandererFaceTemplate(wanderer.faceTemplate, wanderer.culture, wanderer.isFemale)
    && hasPersonalityTrait(wanderer.traits)
    && EQUIPMENT_SLOTS.every(
      ({ key }) => !wanderer.equipment[key] || isWandererGearValue(key, wanderer.equipment[key]),
    )
    && WANDERER_DIALOGUE_FIELDS.every(({ key, maxLength }) => {
      const length = wanderer.dialogue[key].trim().length;
      return length > 0 && length <= maxLength;
    });
}

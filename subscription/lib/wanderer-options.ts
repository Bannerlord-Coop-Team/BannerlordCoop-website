import { isNpcCulture } from './npc-options';
import {
  CHARACTER_NAME_MAX_LENGTH,
  NPC_EQUIPMENT_SLOTS,
  WANDERER_DIALOGUE_FIELDS,
  WANDERER_MAX_AGE,
  WANDERER_MIN_AGE,
  WANDERER_TRAIT_IDS,
  type NpcEquipmentKey,
  type WandererInput,
  type WandererTraitKey,
  type WandererTraitValue,
} from './xml-client';

export interface WandererCatalogOption {
  value: string;
  label: string;
}

export interface WandererCultureOption extends WandererCatalogOption {
  culture: string;
}

export interface WandererFaceOption extends WandererCultureOption {
  isFemale: boolean;
}

export const WANDERER_VOICE_OPTIONS = [
  { value: 'curt', label: 'Curt' },
  { value: 'earnest', label: 'Earnest' },
  { value: 'ironic', label: 'Ironic' },
  { value: 'softspoken', label: 'Soft-spoken' },
] as const satisfies readonly WandererCatalogOption[];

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

export const WANDERER_TRAIT_OPTIONS = [
  { value: 'Calculating', label: 'Calculating' },
  { value: 'Generosity', label: 'Generosity' },
  { value: 'Honor', label: 'Honor' },
  { value: 'Mercy', label: 'Mercy' },
  { value: 'Valor', label: 'Valor' },
] as const satisfies readonly WandererCatalogOption[];

// This is deliberately narrower than the fixed-NPC catalogue. Every entry is a
// civilian cloth or leather piece with low armour, and high-status or plate gear
// is excluded so recruiting a submitted wanderer is not an equipment-farming shortcut.
export const WANDERER_GEAR_OPTIONS: Record<NpcEquipmentKey, readonly WandererCatalogOption[]> = {
  head: [
    { value: 'headscarf_d', label: 'Hijab' },
    { value: 'open_head_scarf', label: 'Open Head Scarf' },
    { value: 'desert_cap', label: 'Wrapped Cap' },
    { value: 'tuareg', label: 'Tribal Turban' },
    { value: 'tied_head_wrapping', label: 'Tied Head Wrapping' },
    { value: 'wrapped_headcloth', label: 'Wrapped Headcloth' },
    { value: 'fur_hat', label: 'Nomad Fur Cap' },
    { value: 'cloth_headwrap', label: 'Cloth Headwrap' },
    { value: 'nordic_leather_cap', label: 'Fur Cap with Ear Flaps' },
    { value: 'nordic_fur_cap', label: 'Fur Rimmed Cap' },
    { value: 'roughhide_cap', label: 'Roughhide Cap' },
    { value: 'laced_cloth_coif', label: 'Laced Cloth Coif' },
    { value: 'imperial_leather_coif', label: 'Leather Coif' },
    { value: 'imperial_cloth_coif', label: 'Cloth Coif' },
    { value: 'leather_cap', label: 'Leather Cap' },
    { value: 'pilgrim_hood', label: 'Pilgrim Hood' },
    { value: 'head_wrapping', label: 'Peasant Head Wrapping' },
    { value: 'womens_headwrap_b', label: 'Head Scarf' },
  ],
  cape: [
    { value: 'desert_fabric_shoulderpad', label: 'Woven Shoulder Pad' },
    { value: 'battania_cloak', label: 'Tartan Cloak' },
    { value: 'a_battania_cloak_a', label: 'Simple Cape' },
    { value: 'green_hood', label: 'Green Hood' },
    { value: 'female_hood', label: 'Cotton Hood' },
    { value: 'female_scarf', label: 'Thick Scarf' },
    { value: 'scarf', label: 'Scarf' },
    { value: 'wrapped_scarf', label: 'Shawl' },
    { value: 'empire_cape_a', label: 'Heavy Cloak' },
  ],
  body: [
    { value: 'long_desert_robe', label: 'Long Simple Robe' },
    { value: 'layered_robe', label: 'Layered Robe' },
    { value: 'desert_robe', label: 'Simple Kaftan' },
    { value: 'aserai_civil_b', label: 'Kaftan with Leather Belt' },
    { value: 'aserai_civil_e', label: 'Thawb' },
    { value: 'aserai_civil_f', label: 'Simple Peasant Robe' },
    { value: 'tassled_southern_robes', label: 'Tassled Robes' },
    { value: 'burlap_waistcoat', label: 'Burlap Waistcoat' },
    { value: 'battania_dress_a', label: 'Plaid Dress' },
    { value: 'battania_dress_b', label: 'Woodland Commoner Dress' },
    { value: 'battania_civil_a', label: 'Tartan Tunic' },
    { value: 'battania_female_civil_a', label: 'Tartan Dress' },
    { value: 'battania_light_armor_e', label: 'Tartan Toga' },
    { value: 'steppe_armor', label: 'Striped Coat' },
    { value: 'steppe_robe', label: 'Steppe Robe' },
    { value: 'khuzait_dress', label: 'Aproned Feminine Coat' },
    { value: 'steppe_dress', label: 'Envelope Dress' },
    { value: 'sackcloth_tunic', label: 'Sackcloth Tunic' },
    { value: 'cloth_tunic', label: 'Simple Cloth Tunic' },
    { value: 'long_hemp_tunic', label: 'Long Hemp Tunic' },
    { value: 'long_woolen_tunic', label: 'Long Woolen Tunic' },
    { value: 'monk_robe', label: 'Scholar Robe' },
    { value: 'northern_tunic', label: 'Varyag Tunic' },
    { value: 'tundra_tunic', label: 'Belted Tunic' },
    { value: 'roughcloth_shortcoat', label: 'Roughcloth Shortcoat' },
    { value: 'northern_dress', label: 'Cold Weather Dress' },
    { value: 'plain_dress', label: 'Plain Dress' },
    { value: 'heavy_nordic_tunic', label: 'Heavy Tunic' },
    { value: 'sturgia_light_tunic', label: 'Long Tunic' },
    { value: 'peasant_costume', label: 'Commoner Clothes' },
    { value: 'hemp_tunic', label: 'Hemp Tunic' },
    { value: 'tied_cloth_tunic', label: 'Tied Cloth Tunic' },
    { value: 'empire_dress_b', label: 'Red Dress' },
    { value: 'footmans_tunic', label: 'Military Tunic' },
    { value: 'tunic_with_shoulder_pads', label: 'Tunic with Shoulder Pads' },
    { value: 'imperial_robes', label: 'Toga' },
    { value: 'burlap_sack_dress', label: 'Burlap Tunic' },
    { value: 'tattered_rags', label: 'Tattered Rags' },
    { value: 'ragged_robes', label: 'Ragged Robes' },
  ],
  gloves: [
    { value: 'ragged_armwraps', label: 'Ragged Armwraps' },
    { value: 'armwraps', label: 'Armwraps' },
    { value: 'buttoned_leather_bracers', label: 'Buttoned Leather Bracers' },
    { value: 'strapped_leather_bracers', label: 'Strapped Leather Bracers' },
    { value: 'roughtied_leather_bracers', label: 'Roughtied Leather Bracers' },
    { value: 'eastern_wrapped_armguards', label: 'Wrapped Armguards' },
    { value: 'leather_gloves', label: 'Leather Gloves' },
  ],
  leg: [
    { value: 'southern_moccasins', label: 'Moccasins' },
    { value: 'wrapped_shoes', label: 'Wrapped Shoes' },
    { value: 'rough_tied_boots', label: 'Rough Tied Boots' },
    { value: 'battania_woodland_boots', label: 'Woodland Boots' },
    { value: 'battania_fur_boots', label: 'Fur Boots' },
    { value: 'highland_boots', label: 'Forester Boots' },
    { value: 'wrapped_leather_boots', label: 'Wrapped Leather Boots' },
    { value: 'eastern_leather_boots', label: 'Leather Riding Boots' },
    { value: 'khuzait_curved_boots', label: 'Curved Boots' },
    { value: 'steppe_leather_boots', label: 'Sturdy Leather Boots' },
    { value: 'leather_boots', label: 'Fur Rimmed Curved Boots' },
    { value: 'sturgia_boots_a', label: 'Simple Leather Boots' },
    { value: 'sturgia_boots_b', label: 'Tied Leather Boots' },
    { value: 'sturgia_boots_c', label: 'Tied Boots' },
    { value: 'sturgia_boots_d', label: 'Wrapped Boots' },
    { value: 'folded_town_boots', label: 'Folded Town Boots' },
    { value: 'leather_shoes', label: 'Leather Shoes' },
    { value: 'ragged_boots', label: 'Ragged Boots' },
  ],
};

const voiceValues = new Set<string>(WANDERER_VOICE_OPTIONS.map(({ value }) => value));
const traitValues = new Set<string>(WANDERER_TRAIT_OPTIONS.map(({ value }) => value));
const gearValues: Record<NpcEquipmentKey, Set<string>> = {
  head: new Set(WANDERER_GEAR_OPTIONS.head.map(({ value }) => value)),
  cape: new Set(WANDERER_GEAR_OPTIONS.cape.map(({ value }) => value)),
  body: new Set(WANDERER_GEAR_OPTIONS.body.map(({ value }) => value)),
  gloves: new Set(WANDERER_GEAR_OPTIONS.gloves.map(({ value }) => value)),
  leg: new Set(WANDERER_GEAR_OPTIONS.leg.map(({ value }) => value)),
};

export function isWandererVoice(value: unknown): value is string {
  return typeof value === 'string' && voiceValues.has(value);
}

export function isWandererFaceTemplate(
  value: unknown,
  culture: unknown,
  isFemale: boolean,
): value is string {
  return typeof value === 'string' && typeof culture === 'string' && WANDERER_FACE_OPTIONS.some(
    (option) => option.value === value && option.culture === culture && option.isFemale === isFemale,
  );
}

export function isWandererSkillTemplate(value: unknown, culture: unknown): value is string {
  return typeof value === 'string' && typeof culture === 'string' && WANDERER_SKILL_OPTIONS.some(
    (option) => option.value === value && option.culture === culture,
  );
}

export function isWandererTrait(value: unknown): value is string {
  return typeof value === 'string' && traitValues.has(value);
}

export function isWandererGearValue(slot: NpcEquipmentKey, value: unknown): value is string {
  return typeof value === 'string' && gearValues[slot].has(value);
}

/** Whether at least one personality trait is non-neutral; Wanderers and Lords both need one. */
export function hasPersonalityTrait(traits: Record<WandererTraitKey, WandererTraitValue>): boolean {
  return WANDERER_TRAIT_IDS.some((trait) => traits[trait] !== 0);
}

/** Whether every required field of a Wanderer holds an approved value, so it can be submitted. */
export function isWandererComplete(wanderer: WandererInput): boolean {
  const nameLength = wanderer.displayName.trim().length;
  return nameLength > 0
    && nameLength <= CHARACTER_NAME_MAX_LENGTH
    && Number.isInteger(wanderer.age)
    && wanderer.age >= WANDERER_MIN_AGE
    && wanderer.age <= WANDERER_MAX_AGE
    && isNpcCulture(wanderer.culture)
    && isWandererVoice(wanderer.voice)
    && isWandererSkillTemplate(wanderer.skillTemplate, wanderer.culture)
    && isWandererFaceTemplate(wanderer.faceTemplate, wanderer.culture, wanderer.isFemale)
    && hasPersonalityTrait(wanderer.traits)
    && NPC_EQUIPMENT_SLOTS.every(
      ({ key }) => !wanderer.equipment[key] || isWandererGearValue(key, wanderer.equipment[key]),
    )
    && WANDERER_DIALOGUE_FIELDS.every(({ key, maxLength }) => {
      const length = wanderer.dialogue[key].trim().length;
      return length > 0 && length <= maxLength;
    });
}

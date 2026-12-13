import {
  CHARACTER_NAME_MAX_LENGTH,
  NPC_EQUIPMENT_SLOTS,
  NPC_GREETING_MAX_LENGTH,
  type FixedTownNpcInput,
  type NpcEquipmentKey,
} from './xml-client';
import { NPC_GEAR_OPTIONS } from './npc-gear-options';

export { NPC_GEAR_OPTIONS } from './npc-gear-options';

export interface NpcCatalogOption {
  value: string;
  label: string;
  culture: string;
}

export interface NpcFaceOption extends NpcCatalogOption {
  isFemale: boolean;
}

export const NPC_CULTURE_OPTIONS = [
  {
    "value": "aserai",
    "label": "Aserai"
  },
  {
    "value": "battania",
    "label": "Battania"
  },
  {
    "value": "empire",
    "label": "Empire"
  },
  {
    "value": "khuzait",
    "label": "Khuzait"
  },
  {
    "value": "sturgia",
    "label": "Sturgia"
  },
  {
    "value": "vlandia",
    "label": "Vlandia"
  }
] as const;

export const NPC_LOCATION_OPTIONS = [
  { value: 'tavern', label: 'Tavern (tavern)' },
  { value: 'center', label: 'Town Center (center)' },
  { value: 'arena', label: 'Arena (arena)' },
  { value: 'lordshall', label: "Lord's Hall (lordshall)" },
  { value: 'prison', label: 'Prison (prison)' },
  { value: 'alley', label: 'Alley (alley)' },
  { value: 'house_1', label: 'House 1 (house_1)' },
  { value: 'house_2', label: 'House 2 (house_2)' },
  { value: 'house_3', label: 'House 3 (house_3)' },
] as const;

export const NPC_FACE_OPTIONS = [
  {
    "value": "townsman_aserai",
    "label": "Aserai male (townsman_aserai)",
    "culture": "aserai",
    "isFemale": false
  },
  {
    "value": "townswoman_aserai",
    "label": "Aserai female (townswoman_aserai)",
    "culture": "aserai",
    "isFemale": true
  },
  {
    "value": "townsman_battania",
    "label": "Battania male (townsman_battania)",
    "culture": "battania",
    "isFemale": false
  },
  {
    "value": "townswoman_battania",
    "label": "Battania female (townswoman_battania)",
    "culture": "battania",
    "isFemale": true
  },
  {
    "value": "townsman_empire",
    "label": "Empire male (townsman_empire)",
    "culture": "empire",
    "isFemale": false
  },
  {
    "value": "townswoman_empire",
    "label": "Empire female (townswoman_empire)",
    "culture": "empire",
    "isFemale": true
  },
  {
    "value": "townsman_khuzait",
    "label": "Khuzait male (townsman_khuzait)",
    "culture": "khuzait",
    "isFemale": false
  },
  {
    "value": "townswoman_khuzait",
    "label": "Khuzait female (townswoman_khuzait)",
    "culture": "khuzait",
    "isFemale": true
  },
  {
    "value": "townsman_sturgia",
    "label": "Sturgia male (townsman_sturgia)",
    "culture": "sturgia",
    "isFemale": false
  },
  {
    "value": "townswoman_sturgia",
    "label": "Sturgia female (townswoman_sturgia)",
    "culture": "sturgia",
    "isFemale": true
  },
  {
    "value": "townsman_vlandia",
    "label": "Vlandia male (townsman_vlandia)",
    "culture": "vlandia",
    "isFemale": false
  },
  {
    "value": "townswoman_vlandia",
    "label": "Vlandia female (townswoman_vlandia)",
    "culture": "vlandia",
    "isFemale": true
  }
] as const satisfies readonly NpcFaceOption[];

export const NPC_TOWN_OPTIONS = [
  {
    "value": "town_A1",
    "label": "Quyaz (town_A1)",
    "culture": "aserai"
  },
  {
    "value": "town_A2",
    "label": "Husn Fulq (town_A2)",
    "culture": "aserai"
  },
  {
    "value": "town_A3",
    "label": "Iyakis (town_A3)",
    "culture": "aserai"
  },
  {
    "value": "town_A4",
    "label": "Razih (town_A4)",
    "culture": "aserai"
  },
  {
    "value": "town_A5",
    "label": "Hubyar (town_A5)",
    "culture": "aserai"
  },
  {
    "value": "town_A6",
    "label": "Sanala (town_A6)",
    "culture": "aserai"
  },
  {
    "value": "town_A7",
    "label": "Askar (town_A7)",
    "culture": "aserai"
  },
  {
    "value": "town_A8",
    "label": "Qasira (town_A8)",
    "culture": "aserai"
  },
  {
    "value": "town_B1",
    "label": "Marunath (town_B1)",
    "culture": "battania"
  },
  {
    "value": "town_B2",
    "label": "Dunglanys (town_B2)",
    "culture": "battania"
  },
  {
    "value": "town_B3",
    "label": "Car Banseth (town_B3)",
    "culture": "battania"
  },
  {
    "value": "town_B4",
    "label": "Seonon (town_B4)",
    "culture": "battania"
  },
  {
    "value": "town_B5",
    "label": "Pen Cannoc (town_B5)",
    "culture": "battania"
  },
  {
    "value": "town_EN1",
    "label": "Epicrotea (town_EN1)",
    "culture": "empire"
  },
  {
    "value": "town_EN2",
    "label": "Diathma (town_EN2)",
    "culture": "empire"
  },
  {
    "value": "town_EN3",
    "label": "Saneopa (town_EN3)",
    "culture": "empire"
  },
  {
    "value": "town_EN4",
    "label": "Argoron (town_EN4)",
    "culture": "empire"
  },
  {
    "value": "town_EN5",
    "label": "Myzea (town_EN5)",
    "culture": "empire"
  },
  {
    "value": "town_EN6",
    "label": "Amprela (town_EN6)",
    "culture": "empire"
  },
  {
    "value": "town_ES1",
    "label": "Danustica (town_ES1)",
    "culture": "empire"
  },
  {
    "value": "town_ES2",
    "label": "Vostrum (town_ES2)",
    "culture": "empire"
  },
  {
    "value": "town_ES3",
    "label": "Poros (town_ES3)",
    "culture": "empire"
  },
  {
    "value": "town_ES4",
    "label": "Lycaron (town_ES4)",
    "culture": "empire"
  },
  {
    "value": "town_ES5",
    "label": "Onira (town_ES5)",
    "culture": "empire"
  },
  {
    "value": "town_ES6",
    "label": "Phycaon (town_ES6)",
    "culture": "empire"
  },
  {
    "value": "town_ES7",
    "label": "Syronea (town_ES7)",
    "culture": "empire"
  },
  {
    "value": "town_EW1",
    "label": "Lageta (town_EW1)",
    "culture": "empire"
  },
  {
    "value": "town_EW2",
    "label": "Zeonica (town_EW2)",
    "culture": "empire"
  },
  {
    "value": "town_EW3",
    "label": "Jalmarys (town_EW3)",
    "culture": "empire"
  },
  {
    "value": "town_EW4",
    "label": "Ortysia (town_EW4)",
    "culture": "empire"
  },
  {
    "value": "town_EW5",
    "label": "Amitatys (town_EW5)",
    "culture": "empire"
  },
  {
    "value": "town_EW6",
    "label": "Rhotae (town_EW6)",
    "culture": "empire"
  },
  {
    "value": "town_K1",
    "label": "Baltakhand (town_K1)",
    "culture": "khuzait"
  },
  {
    "value": "town_K2",
    "label": "Akkalat (town_K2)",
    "culture": "khuzait"
  },
  {
    "value": "town_K3",
    "label": "Makeb (town_K3)",
    "culture": "khuzait"
  },
  {
    "value": "town_K4",
    "label": "Ortongard (town_K4)",
    "culture": "khuzait"
  },
  {
    "value": "town_K5",
    "label": "Chaikand (town_K5)",
    "culture": "khuzait"
  },
  {
    "value": "town_K6",
    "label": "Odokh (town_K6)",
    "culture": "khuzait"
  },
  {
    "value": "town_S1",
    "label": "Varcheg (town_S1)",
    "culture": "sturgia"
  },
  {
    "value": "town_S2",
    "label": "Balgard (town_S2)",
    "culture": "sturgia"
  },
  {
    "value": "town_S3",
    "label": "Omor (town_S3)",
    "culture": "sturgia"
  },
  {
    "value": "town_S4",
    "label": "Varnovapol (town_S4)",
    "culture": "sturgia"
  },
  {
    "value": "town_S5",
    "label": "Tyal (town_S5)",
    "culture": "sturgia"
  },
  {
    "value": "town_S6",
    "label": "Sibir (town_S6)",
    "culture": "sturgia"
  },
  {
    "value": "town_S7",
    "label": "Revyl (town_S7)",
    "culture": "sturgia"
  },
  {
    "value": "town_V1",
    "label": "Sargot (town_V1)",
    "culture": "vlandia"
  },
  {
    "value": "town_V2",
    "label": "Ocs Hall (town_V2)",
    "culture": "vlandia"
  },
  {
    "value": "town_V3",
    "label": "Pravend (town_V3)",
    "culture": "vlandia"
  },
  {
    "value": "town_V5",
    "label": "Galend (town_V5)",
    "culture": "vlandia"
  },
  {
    "value": "town_V6",
    "label": "Jaculan (town_V6)",
    "culture": "vlandia"
  },
  {
    "value": "town_V7",
    "label": "Charas (town_V7)",
    "culture": "vlandia"
  },
  {
    "value": "town_V8",
    "label": "Ostican (town_V8)",
    "culture": "vlandia"
  },
  {
    "value": "town_V9",
    "label": "Rovalt (town_V9)",
    "culture": "vlandia"
  }
] as const satisfies readonly NpcCatalogOption[];

const cultureValues = new Set<string>(NPC_CULTURE_OPTIONS.map((option) => option.value));
const locationValues = new Set<string>(NPC_LOCATION_OPTIONS.map((option) => option.value));
const townValues = new Set<string>(NPC_TOWN_OPTIONS.map((option) => option.value));
const gearValues: Record<NpcEquipmentKey, Set<string>> = {
  head: new Set(NPC_GEAR_OPTIONS.head),
  cape: new Set(NPC_GEAR_OPTIONS.cape),
  body: new Set(NPC_GEAR_OPTIONS.body),
  gloves: new Set(NPC_GEAR_OPTIONS.gloves),
  leg: new Set(NPC_GEAR_OPTIONS.leg),
};

export function isNpcCulture(value: unknown): value is string {
  return typeof value === 'string' && cultureValues.has(value);
}

export function isNpcTown(value: unknown): value is string {
  return typeof value === 'string' && townValues.has(value);
}

export function isNpcLocation(value: unknown): value is string {
  return typeof value === 'string' && locationValues.has(value);
}

export function isNpcFaceTemplate(value: unknown, isFemale?: boolean): value is string {
  return typeof value === 'string' && NPC_FACE_OPTIONS.some(
    (option) => option.value === value && (isFemale === undefined || option.isFemale === isFemale),
  );
}

export function isNpcGearValue(slot: NpcEquipmentKey, value: unknown): value is string {
  return typeof value === 'string' && gearValues[slot].has(value);
}

/** Whether every required field of a fixed-town NPC holds an approved value, so it can be submitted. */
export function isFixedTownNpcComplete(npc: FixedTownNpcInput): boolean {
  const nameLength = npc.displayName.trim().length;
  const greetingLength = npc.greeting.trim().length;
  return nameLength > 0
    && nameLength <= CHARACTER_NAME_MAX_LENGTH
    && isNpcCulture(npc.culture)
    && isNpcTown(npc.settlement)
    && isNpcLocation(npc.location)
    && greetingLength > 0
    && greetingLength <= NPC_GREETING_MAX_LENGTH
    && isNpcFaceTemplate(npc.faceTemplate, npc.isFemale)
    && NPC_EQUIPMENT_SLOTS.every(
      ({ key }) => !npc.equipment[key] || isNpcGearValue(key, npc.equipment[key]),
    );
}

import fs from 'node:fs';
import path from 'node:path';
import { XMLParser } from 'fast-xml-parser';

const projectRoot = process.cwd();
const gameRoot = process.env.BANNERLORD_GAME_ROOT
  || 'D:\\Steam\\steamapps\\common\\Mount & Blade II Bannerlord';
const itemDirectory = path.join(gameRoot, 'Modules', 'SandBoxCore', 'ModuleData', 'items');
const equipmentSetPath = path.join(
  gameRoot,
  'Modules',
  'SandBox',
  'ModuleData',
  'sandbox_equipment_sets.xml',
);
const armorFiles = [
  'head_armors.xml',
  'shoulder_armors.xml',
  'body_armors.xml',
  'arm_armors.xml',
  'leg_armors.xml',
];
const slotNames = ['Head', 'Cape', 'Body', 'Gloves', 'Leg'];
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

function array(value) {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function read(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required Bannerlord file was not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

function displayName(value, fallback) {
  const withoutLocalizationKey = String(value || '').replace(/^\{=[^}]+\}/, '').trim();
  return withoutLocalizationKey || fallback;
}

function npcGearIds() {
  const slots = ['head', 'cape', 'body', 'gloves', 'leg'];
  return slots.flatMap((slot) => {
    const source = read(path.join(projectRoot, 'lib', 'npc-gear', `${slot}.ts`));
    const values = source.match(/= `([\s\S]*?)`\.split\('\\n'\);/)?.[1];
    if (!values) throw new Error(`Could not read the ${slot} NPC gear list.`);
    return values.split(/\s+/).filter(Boolean);
  });
}

function wandererGearIds(itemIds) {
  const source = read(path.join(projectRoot, 'lib', 'wanderer-options.ts'));
  const gearSection = source.match(
    /export const WANDERER_GEAR_OPTIONS[\s\S]*?= \{([\s\S]*?)\n\};/,
  )?.[1];
  if (!gearSection) throw new Error('Could not read the Wanderer gear list.');
  return [...gearSection.matchAll(/\bvalue:\s*'([^']+)'/g)]
    .map((match) => match[1])
    .filter((id) => itemIds.has(id));
}

function lordArchetypeIds() {
  const source = read(path.join(projectRoot, 'lib', 'lord-options.ts'));
  const prefixes = [...source.matchAll(/\bprefix:\s*'([^']+)'/g)].map((match) => match[1]);
  const ids = prefixes.flatMap((prefix) => Array.from({ length: 4 }, (_, index) => `${prefix}${index}`));
  if (ids.length !== 60) throw new Error(`Expected 60 Lord archetypes, found ${ids.length}.`);
  return ids;
}

function selectedArmor(equipmentSet, itemIds, rosterId, kind) {
  const result = {};
  for (const equipment of array(equipmentSet?.Equipment)) {
    const slot = equipment?.['@_slot'];
    if (!slotNames.includes(slot)) continue;
    const id = String(equipment?.['@_id'] || '').replace(/^Item\./, '');
    if (!itemIds.has(id)) {
      throw new Error(`${rosterId} ${kind} outfit references unknown ${slot} item ${id}.`);
    }
    result[slot.toLowerCase()] = id;
  }
  return result;
}

const items = new Map();
for (const fileName of armorFiles) {
  const document = parser.parse(read(path.join(itemDirectory, fileName)));
  for (const item of array(document?.Items?.Item)) {
    const id = item?.['@_id'];
    if (typeof id === 'string' && id.length > 0) {
      items.set(id, { name: displayName(item['@_name'], id) });
    }
  }
}

const fixedNpcIds = npcGearIds();
const fixedNpcIdSet = new Set(fixedNpcIds);
if (fixedNpcIdSet.size !== fixedNpcIds.length) {
  throw new Error('The fixed NPC gear catalog contains duplicate item IDs.');
}
for (const id of fixedNpcIds) {
  if (!items.has(id)) throw new Error(`The fixed NPC gear catalog references unknown item ${id}.`);
}

const wandererIds = wandererGearIds(new Set(items.keys()));
const equipmentDocument = parser.parse(read(equipmentSetPath));
const rosters = new Map(
  array(equipmentDocument?.EquipmentRosters?.EquipmentRoster)
    .map((roster) => [roster?.['@_id'], roster]),
);
const lordOutfits = {};
const lordItemIds = new Set();

for (const rosterId of lordArchetypeIds()) {
  const roster = rosters.get(rosterId);
  if (!roster) throw new Error(`Could not find Lord equipment roster ${rosterId}.`);
  const sets = array(roster.EquipmentSet);
  const battle = sets.find((set) => set?.['@_equipmentType'] === undefined);
  const civilian = sets.find((set) => set?.['@_equipmentType'] === 'Civilian');
  if (!battle || !civilian) throw new Error(`${rosterId} does not contain battle and civilian outfits.`);
  const parsedOutfits = {
    battle: selectedArmor(battle, new Set(items.keys()), rosterId, 'battle'),
    civilian: selectedArmor(civilian, new Set(items.keys()), rosterId, 'civilian'),
  };
  Object.values(parsedOutfits).forEach((outfit) => {
    Object.values(outfit).forEach((id) => lordItemIds.add(id));
  });
  lordOutfits[rosterId] = parsedOutfits;
}

const exportedIds = [...new Set([...fixedNpcIds, ...wandererIds, ...lordItemIds])].sort();
const exportedItems = Object.fromEntries(
  exportedIds.map((id) => [id, items.get(id)]),
);
const catalog = {
  items: exportedItems,
  lordOutfits,
};

fs.writeFileSync(
  path.join(projectRoot, 'lib', 'equipment-catalog.json'),
  `${JSON.stringify(catalog, null, 2)}\n`,
);
fs.writeFileSync(
  path.join(projectRoot, 'scripts', 'bannerlord-thumbnail-exporter', 'item-ids.txt'),
  `${exportedIds.join('\n')}\n`,
);

console.log(
  `Generated ${exportedIds.length} item records and ${Object.keys(lordOutfits).length} Lord outfits.`,
);

// Regenerates the equipment data behind the editors' outfit previews from a Bannerlord install.
//
// Reads the item names from SandBoxCore's armour XML (head, shoulder, body, arm and leg armours)
// and the Lord preset outfits from SandBox's sandbox_equipment_sets.xml, then keeps only the items
// the editors can show: the fixed-NPC gear lists (lib/npc-gear/*.ts), the Wanderer gear list
// (lib/wanderer-options.ts) and the battle and civilian outfits of every Lord preset named in
// lib/lord-options.ts. It fails if any of those IDs is missing from the game files.
//
// Writes:
//   lib/equipment-catalog.json                           item names and Lord outfits for the site
//   scripts/bannerlord-thumbnail-exporter/item-ids.txt  the item list for the thumbnail exporter mod
//                                                       (its BANNERLORD_THUMBNAIL_IDS); run that
//                                                       afterwards to refresh public/equipment/*.png
//
//   BANNERLORD_GAME_ROOT="<game folder>" npm run equipment:catalog
//
// BANNERLORD_GAME_ROOT defaults to the Steam install on D:. Run it from the package root; paths are
// relative to the working directory. This is plain Node with no TypeScript loader, so it reads the
// option lists by matching their source text instead of importing them: keep those lists' shapes
// (and LEADER_PRESETS_PER_GROUP) in step with the patterns below.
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
// Must match LEADER_PRESETS_PER_GROUP in lib/lord-options.ts.
const LEADER_PRESETS_PER_GROUP = 4;
// Must match the number of entries in LORD_ARCHETYPE_GROUPS in lib/lord-options.ts.
const LORD_ARCHETYPE_GROUP_COUNT = 15;
const EXPECTED_LORD_ARCHETYPE_COUNT = LORD_ARCHETYPE_GROUP_COUNT * LEADER_PRESETS_PER_GROUP;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

/** Wraps a parsed XML value in an array: undefined becomes [], a single node becomes [node]. */
function array(value) {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** Reads a file as UTF-8 text, throwing a clear error if it does not exist. */
function read(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Required Bannerlord file was not found: ${filePath}`);
  }
  return fs.readFileSync(filePath, 'utf8');
}

/** Strips a leading {=key} localization tag from an item name, using fallback if nothing is left. */
function displayName(value, fallback) {
  const withoutLocalizationKey = String(value || '').replace(/^\{=[^}]+\}/, '').trim();
  return withoutLocalizationKey || fallback;
}

/** Returns every item ID from the fixed-NPC gear lists in lib/npc-gear/<slot>.ts, in slot order. */
function npcGearIds() {
  const slots = ['head', 'cape', 'body', 'gloves', 'leg'];
  return slots.flatMap((slot) => {
    const source = read(path.join(projectRoot, 'lib', 'npc-gear', `${slot}.ts`));
    const values = source.match(/= `([\s\S]*?)`\.split\('\\n'\);/)?.[1];
    if (!values) throw new Error(`Could not read the ${slot} NPC gear list.`);
    return values.split(/\s+/).filter(Boolean);
  });
}

/** Returns the quoted IDs in WANDERER_GEAR_OPTIONS (lib/wanderer-options.ts) that are known items. */
function wandererGearIds(itemIds) {
  const source = read(path.join(projectRoot, 'lib', 'wanderer-options.ts'));
  const gearSection = source.match(
    /export const WANDERER_GEAR_OPTIONS[\s\S]*?= \{([\s\S]*?)\n\};/,
  )?.[1];
  if (!gearSection) throw new Error('Could not read the Wanderer gear list.');
  // Each slot is an array of quoted item IDs, so every quoted string in the section is an ID.
  return [...gearSection.matchAll(/'([^']+)'/g)]
    .map((match) => match[1])
    .filter((id) => itemIds.has(id));
}

/** Builds every Lord preset roster ID (group prefix plus index) from lib/lord-options.ts and checks the total. */
function lordArchetypeIds() {
  const source = read(path.join(projectRoot, 'lib', 'lord-options.ts'));
  const prefixes = [...source.matchAll(/\bprefix:\s*'([^']+)'/g)].map((match) => match[1]);
  const ids = prefixes.flatMap((prefix) => Array.from(
    { length: LEADER_PRESETS_PER_GROUP },
    (_, index) => `${prefix}${index}`,
  ));
  if (ids.length !== EXPECTED_LORD_ARCHETYPE_COUNT) {
    throw new Error(`Expected ${EXPECTED_LORD_ARCHETYPE_COUNT} Lord archetypes, found ${ids.length}.`);
  }
  return ids;
}

/** Maps an equipment set's armour slots to item IDs (keyed by lowercase slot), throwing on unknown items. */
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

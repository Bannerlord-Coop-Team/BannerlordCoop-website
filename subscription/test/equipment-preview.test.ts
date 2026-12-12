import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import equipmentCatalog from '../lib/equipment-catalog.json';
import {
  equipmentItemName,
  lordEquipmentPreviewSets,
} from '../lib/equipment-preview';
import { LORD_ARCHETYPE_OPTIONS } from '../lib/lord-options';
import { NPC_GEAR_OPTIONS } from '../lib/npc-gear-options';
import { WANDERER_GEAR_OPTIONS } from '../lib/wanderer-options';

describe('equipment previews', () => {
  it('has a native PNG for every catalog item', () => {
    const itemIds = Object.keys(equipmentCatalog.items);
    const imageDirectory = path.join(process.cwd(), 'public', 'equipment');
    const images = fs.readdirSync(imageDirectory).filter((file) => file.endsWith('.png'));

    expect(itemIds).toHaveLength(667);
    expect(images).toHaveLength(itemIds.length);
    for (const itemId of itemIds) {
      const image = fs.readFileSync(path.join(imageDirectory, `${itemId}.png`));
      expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(image.readUInt32BE(16)).toBe(256);
      expect(image.readUInt32BE(20)).toBe(120);
    }
  });

  it('covers every selectable fixed-NPC and Wanderer item', () => {
    for (const itemIds of Object.values(NPC_GEAR_OPTIONS)) {
      itemIds.forEach((itemId) => expect(equipmentItemName(itemId)).not.toBe(itemId));
    }
    for (const options of Object.values(WANDERER_GEAR_OPTIONS)) {
      options.forEach(({ value }) => expect(equipmentCatalog.items).toHaveProperty(value));
    }
  });

  it('maps all 60 Lord presets to battle and civilian armor previews', () => {
    expect(LORD_ARCHETYPE_OPTIONS).toHaveLength(60);
    for (const archetype of LORD_ARCHETYPE_OPTIONS) {
      const sets = lordEquipmentPreviewSets(archetype.value, archetype.value);
      expect(sets.map(({ label }) => label)).toEqual(['Battle outfit', 'Civilian outfit']);
      expect(Object.keys(sets[0].equipment).length).toBeGreaterThan(0);
      expect(Object.keys(sets[1].equipment).length).toBeGreaterThan(0);
    }
  });

  it('combines battle and civilian previews from separate Lord presets', () => {
    const battlePreset = 'spc_skolderbrotva_leader_0';
    const civilianPreset = 'spc_eleftheroi_leader_3';
    const mixed = lordEquipmentPreviewSets(battlePreset, civilianPreset);
    const battle = lordEquipmentPreviewSets(battlePreset, battlePreset);
    const civilian = lordEquipmentPreviewSets(civilianPreset, civilianPreset);

    expect(mixed[0]).toEqual(battle[0]);
    expect(mixed[1]).toEqual(civilian[1]);
  });
});

import equipmentCatalog from './equipment-catalog.json';
import type { EquipmentSlotKey } from './character-options';

export type EquipmentSelection = Partial<Record<EquipmentSlotKey, string>>;

export interface EquipmentPreviewSet {
  label: string;
  equipment: EquipmentSelection;
}

interface EquipmentItemRecord {
  name: string;
}

interface LordOutfitRecord {
  battle: EquipmentSelection;
  civilian: EquipmentSelection;
}

const equipmentItems = equipmentCatalog.items as Record<string, EquipmentItemRecord>;
const lordOutfits = equipmentCatalog.lordOutfits as Record<string, LordOutfitRecord>;

/** The item's in-game name from the equipment catalog, or the item ID itself when the catalog lacks it. */
export function equipmentItemName(itemId: string): string {
  return equipmentItems[itemId]?.name || itemId;
}

/**
 * The preview sets for a Lord: the battle outfit of the battle preset and the civilian outfit of the
 * civilian preset. Empty when either preset is missing from the catalog.
 */
export function lordEquipmentPreviewSets(
  battleEquipmentSet: string,
  civilianEquipmentSet: string,
): EquipmentPreviewSet[] {
  const battleOutfit = lordOutfits[battleEquipmentSet];
  const civilianOutfit = lordOutfits[civilianEquipmentSet];
  if (!battleOutfit || !civilianOutfit) return [];
  return [
    { label: 'Battle outfit', equipment: battleOutfit.battle },
    { label: 'Civilian outfit', equipment: civilianOutfit.civilian },
  ];
}

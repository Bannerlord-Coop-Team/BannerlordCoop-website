import type { EquipmentSlotKey } from './character-options';
import { NPC_BODY_OPTIONS } from './npc-gear/body';
import { NPC_CAPE_OPTIONS } from './npc-gear/cape';
import { NPC_GLOVES_OPTIONS } from './npc-gear/gloves';
import { NPC_HEAD_OPTIONS } from './npc-gear/head';
import { NPC_LEG_OPTIONS } from './npc-gear/leg';

export const NPC_GEAR_OPTIONS: Record<EquipmentSlotKey, readonly string[]> = {
  head: NPC_HEAD_OPTIONS,
  cape: NPC_CAPE_OPTIONS,
  body: NPC_BODY_OPTIONS,
  gloves: NPC_GLOVES_OPTIONS,
  leg: NPC_LEG_OPTIONS,
};


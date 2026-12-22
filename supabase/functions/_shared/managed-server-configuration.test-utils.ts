import type { ManagedModConfiguration, ManagedModConfigurationWire } from './managed-server-configuration.ts';

/** Every setting parsing fills when absent and the wire form omits at its default, written out so tests don't reuse the parser's table. */
export const catalogSettings = [
  // [key, default, changed value]
  ['mapClickChangesTime', true, false],
  ['allowClientTimeControls', true, false],
  ['postBattleAiAmnestySeconds', 0, 30],
  ['spawnRateWanderers', 1, 10],
  ['playerWoundedBattleEntry', true, false],
  ['showPlayerNameplates', true, false],
  ['kingdomDecisionVoteTimeoutSeconds', 60, 120],
  ['clansAfterKingdomDestruction', 'Vanilla', 'KeepClans'],
  ['preferredBattleHosts', [], ['00000000000000000']],
  ['pvpBlockLeave', false, true],
  ['pvpResponseTimerSeconds', 0, 20],
  ['maxClansPerKingdom', 0, 5],
  ['maxClansPerKingdomCountsMercenaries', false, true],
] as const;

/** Copies gameplay settings without any catalog setting, whatever its value. */
export function withoutCatalogSettings(modConfig: ManagedModConfiguration) {
  const copy: ManagedModConfigurationWire = structuredClone(modConfig);
  delete copy.advancedStart;
  for (const [key] of catalogSettings) delete copy.modOptions[key];
  return copy;
}

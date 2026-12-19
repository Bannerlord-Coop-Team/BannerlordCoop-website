import type { ManagedServerConfiguration } from './managed-server-configuration.ts';

/** Every setting ControlPlane omits from a read at the default listed here, written out so tests don't reuse the parser's table. */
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

/** Copies gameplay settings without any catalog setting, whatever its value, as ControlPlane sends them at their defaults. */
export function withoutCatalogSettings(modConfig: ManagedServerConfiguration['modConfig']) {
  const copy = structuredClone(modConfig);
  for (const [key] of catalogSettings) Reflect.deleteProperty(copy.modOptions, key);
  return copy;
}

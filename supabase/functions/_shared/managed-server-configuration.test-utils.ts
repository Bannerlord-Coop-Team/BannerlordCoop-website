import type { ManagedServerConfiguration } from './managed-server-configuration.ts';

/** Every setting ControlPlane omits from a read at the default listed here, written out so tests don't reuse the parser's table. */
export const catalogSettings = [
  ['mapClickChangesTime', true, false, 'true', 'boolean'],
  ['allowClientTimeControls', true, false, 'true', 'boolean'],
  ['postBattleAiAmnestySeconds', 0, 30, 0.5, 'integer'],
  ['spawnRateWanderers', 1, 10, '10', 'integer'],
  ['playerWoundedBattleEntry', true, false, 1, 'boolean'],
  ['showPlayerNameplates', true, false, null, 'boolean'],
  ['kingdomDecisionVoteTimeoutSeconds', 60, 120, 2_147_483_648, 'integer'],
  ['clansAfterKingdomDestruction', 'Vanilla', 'KeepClans', 'keepclans', 'choice'],
  ['preferredBattleHosts', [], ['00000000000000000'], ['1'], 'choice'],
  ['pvpBlockLeave', false, true, 0, 'boolean'],
  ['pvpResponseTimerSeconds', 0, 20, -1, 'integer'],
  ['maxClansPerKingdom', 0, 5, 1.5, 'integer'],
  ['maxClansPerKingdomCountsMercenaries', false, true, 'false', 'boolean'],
] as const;

/** Copies gameplay settings without any catalog setting, whatever its value, as ControlPlane sends them at their defaults. */
export function withoutCatalogSettings(modConfig: ManagedServerConfiguration['modConfig']) {
  const copy = structuredClone(modConfig);
  for (const [key] of catalogSettings) Reflect.deleteProperty(copy.modOptions, key);
  return copy;
}

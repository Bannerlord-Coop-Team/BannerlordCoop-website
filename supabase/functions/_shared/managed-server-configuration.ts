import { advancedStartCatalog } from './advanced-start-catalog.ts';

type AdvancedStartOption = typeof advancedStartCatalog.options[number];
/** The character start choices a server offers, keyed by catalog option. */
export type AdvancedStart = {
  [Option in AdvancedStartOption as Option['key']]: Option['type'] extends 'integer' ? number : boolean;
};
export const advancedStartDefaults = Object.freeze(Object.fromEntries(
  advancedStartCatalog.options.map(({ key, default: value }) => [key, value]),
) as AdvancedStart);

/** The build that introduced every start option; a test asserts the pinned catalog shares one version. */
export const advancedStartAvailableSince = advancedStartCatalog.options[0].availableSince;
// Whether any start choice differs from its catalog default.
export function hasStartOverrides(starts: AdvancedStart): boolean {
  return advancedStartCatalog.options.some(({ key }) => starts[key] !== advancedStartDefaults[key]);
}

export const MANAGED_DIFFICULTY_LEVELS = ['VeryEasy', 'Easy', 'Realistic'] as const;
export type ManagedDifficultyLevel = (typeof MANAGED_DIFFICULTY_LEVELS)[number];

export const MANAGED_GOLD_FOOD_CHANGE_MODES = ['Disabled', 'OneDayMax', 'Enabled'] as const;
export type ManagedGoldFoodChangeMode = (typeof MANAGED_GOLD_FOOD_CHANGE_MODES)[number];

export const MANAGED_LORD_DEFECTION_RETRY_MODES = [
  'Vanilla',
  'NeverExpire',
  'AlwaysRetry',
] as const;
export type ManagedLordDefectionRetryMode =
  (typeof MANAGED_LORD_DEFECTION_RETRY_MODES)[number];

export interface ManagedServerProcessConfiguration {
  autosaveMinutes: number;
  logFile: boolean;
  steam: boolean;
  traceTick: boolean;
  tracePublish: boolean;
  traceBandits: boolean;
}

export interface ManagedDifficultyConfiguration {
  playerReceivedDamage: ManagedDifficultyLevel;
  playerTroopsReceivedDamage: ManagedDifficultyLevel;
  combatAIDifficulty: ManagedDifficultyLevel;
  recruitmentDifficulty: ManagedDifficultyLevel;
  playerMapMovementSpeed: ManagedDifficultyLevel;
  stealthAndDisguiseDifficulty: ManagedDifficultyLevel;
  persuasionSuccessChance: ManagedDifficultyLevel;
  clanMemberDeathChance: ManagedDifficultyLevel;
  battleDeath: ManagedDifficultyLevel;
  birthAndDeath: boolean;
  autoAllocateClanMemberPerks: boolean;
}

export interface ManagedVoiceConfiguration {
  mapFullVolumeDistance: number;
  mapMaximumDistance: number;
  sceneFullVolumeDistance: number;
  sceneMaximumDistance: number;
}

export interface ManagedModOptionsConfiguration extends CatalogModOptions {
  fastForwardEnabled: boolean;
  autoPauseEnabled: boolean;
  mapClickChangesTime: boolean;
  clientsCanUseCheats: boolean;
  goldFoodInfluenceChangeInSettlements: boolean;
  goldFoodInfluenceChangeInBattles: ManagedGoldFoodChangeMode;
  goldFoodInfluenceChangeForDisconnectedPlayers: boolean;
  voiceEnabled: boolean;
  battleSize: number;
  blockAiWarDeclarationsOnOfflinePlayers: boolean;
  playerBattleAiJoinWindowHours: number;
  speedLimitWhilePlayersInBattle: boolean;
  ensureUnaffiliatedWanderers: boolean;
  wandererLimit: number;
  wandererLimitScalesWithPlayers: boolean;
  playerKingdomClanTierRequired: number;
  coopClansEnabled: boolean;
  smithingStaminaRecoveryOutsideSettlements: boolean;
  smithingStaminaRecoveryMultiplier: number;
  maximumLootersMultiplier: number;
  looterPartySizeMultiplier: number;
  lordDefectionRetries: ManagedLordDefectionRetryMode;
  enableHeroExecutions: boolean;
  enablePlayerClanMemberExecutions: boolean;
  enablePlayerExecutions: boolean;
  /** Coop's War Sails (NavalDLC) mode; the dedicated server reads it from mod-config.json. */
  warSails: boolean;
}

export interface ManagedModConfiguration {
  advancedStart: AdvancedStart;
  voice: ManagedVoiceConfiguration;
  difficulty: ManagedDifficultyConfiguration;
  modOptions: ManagedModOptionsConfiguration;
}

/** Mod settings as sent to peers that predate advanced starts and map click time, which omit each at its default. */
export type ManagedModConfigurationWire = Omit<ManagedModConfiguration, 'advancedStart' | 'modOptions'> & {
  advancedStart?: AdvancedStart;
  modOptions: Omit<ManagedModOptionsConfiguration, 'mapClickChangesTime'> & { mapClickChangesTime?: boolean };
};

export interface ManagedServerConfiguration {
  schemaVersion: 1;
  serverConfig: ManagedServerProcessConfiguration;
  modConfig: ManagedModConfiguration;
}

/** A complete configuration in the form sent to another service. */
export type ManagedServerConfigurationWire = Omit<ManagedServerConfiguration, 'modConfig'> & { modConfig: ManagedModConfigurationWire };

export const DEFAULT_MANAGED_SERVER_CONFIGURATION: Readonly<ManagedServerConfiguration> =
  deepFreeze({
    schemaVersion: 1,
    serverConfig: {
      autosaveMinutes: 5,
      logFile: true,
      steam: false,
      traceTick: false,
      tracePublish: false,
      traceBandits: false,
    },
    modConfig: {
      advancedStart: advancedStartDefaults,
      voice: {
        mapFullVolumeDistance: 5,
        mapMaximumDistance: 20,
        sceneFullVolumeDistance: 10,
        sceneMaximumDistance: 50,
      },
      difficulty: {
        playerReceivedDamage: 'VeryEasy',
        playerTroopsReceivedDamage: 'VeryEasy',
        combatAIDifficulty: 'VeryEasy',
        recruitmentDifficulty: 'VeryEasy',
        playerMapMovementSpeed: 'VeryEasy',
        stealthAndDisguiseDifficulty: 'VeryEasy',
        persuasionSuccessChance: 'VeryEasy',
        clanMemberDeathChance: 'VeryEasy',
        battleDeath: 'VeryEasy',
        birthAndDeath: false,
        autoAllocateClanMemberPerks: false,
      },
      modOptions: {
        voiceEnabled: true,
        battleSize: 1000,
        fastForwardEnabled: true,
        autoPauseEnabled: true,
        mapClickChangesTime: true,
        clientsCanUseCheats: false,
        goldFoodInfluenceChangeInSettlements: true,
        goldFoodInfluenceChangeInBattles: 'OneDayMax',
        goldFoodInfluenceChangeForDisconnectedPlayers: false,
        blockAiWarDeclarationsOnOfflinePlayers: false,
        playerBattleAiJoinWindowHours: 24,
        speedLimitWhilePlayersInBattle: true,
        ensureUnaffiliatedWanderers: true,
        wandererLimit: 32,
        wandererLimitScalesWithPlayers: false,
        playerKingdomClanTierRequired: 4,
        coopClansEnabled: true,
        smithingStaminaRecoveryOutsideSettlements: true,
        smithingStaminaRecoveryMultiplier: 0.1,
        maximumLootersMultiplier: 1,
        looterPartySizeMultiplier: 1,
        lordDefectionRetries: 'Vanilla',
        enableHeroExecutions: true,
        enablePlayerClanMemberExecutions: false,
        enablePlayerExecutions: false,
        warSails: false,
      },
    },
  });

export type ManagedConfigurationMessages = {
  root: string;
  version: string;
  shape: string;
  boolean: string;
  integer: string;
  number: string;
  choice: string;
};

const defaultConfigurationMessages: ManagedConfigurationMessages = {
  root: 'Managed server configuration root is invalid',
  version: 'Managed server configuration version is invalid',
  shape: 'Managed server configuration shape is invalid',
  boolean: 'Managed server configuration boolean is invalid',
  integer: 'Managed server configuration integer is invalid',
  number: 'Managed server configuration number is invalid',
  choice: 'Managed server configuration choice is invalid',
};

// Match the CLR numeric types in ControlPlane's managed-config-catalog.ts
// at df0ebe4f3. The catalog adds optional keys to schema-v1 responses.
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const SINGLE_MAX = 3.4028234663852886e38;
const catalogModOptions = {
  allowClientTimeControls: [true, requireBoolean],
  postBattleAiAmnestySeconds: [0, requireInt32],
  spawnRateWanderers: [1, requireInt32],
  playerWoundedBattleEntry: [true, requireBoolean],
  showPlayerNameplates: [true, requireBoolean],
  kingdomDecisionVoteTimeoutSeconds: [60, requireInt32],
  clansAfterKingdomDestruction: ['Vanilla', (value, messages) => requireEnum(value, ['Vanilla', 'KeepClans'], messages)],
  preferredBattleHosts: [[], requirePreferredBattleHosts],
  pvpBlockLeave: [false, requireBoolean],
  pvpResponseTimerSeconds: [0, (value, messages) => requireInteger(value, 0, INT32_MAX, messages)],
  maxClansPerKingdom: [0, requireInt32],
  maxClansPerKingdomCountsMercenaries: [false, requireBoolean],
} satisfies Record<string, [unknown, (value: unknown, messages: ManagedConfigurationMessages) => unknown]>;
type CatalogModOptions = { [Key in keyof typeof catalogModOptions]?: ReturnType<(typeof catalogModOptions)[Key][1]> };

export const CATALOG_MOD_OPTION_DEFAULTS = Object.freeze(Object.fromEntries(
  Object.entries(catalogModOptions).map(([key, [fallback]]) => [key, fallback]),
));
const catalogModOptionKeys = Object.keys(catalogModOptions);

function parseCatalogModOptions(value: Record<string, unknown>, messages: ManagedConfigurationMessages): CatalogModOptions {
  return Object.fromEntries(Object.entries(catalogModOptions)
    .filter(([key]) => Object.hasOwn(value, key))
    .map(([key, [, parse]]) => [key, parse(value[key], messages)]));
}

function requireInt32(value: unknown, messages: ManagedConfigurationMessages): number {
  return requireInteger(value, INT32_MIN, INT32_MAX, messages);
}

function requireSingle(value: unknown, messages: ManagedConfigurationMessages): number {
  return requireNumber(value, -SINGLE_MAX, SINGLE_MAX, messages);
}

function requirePreferredBattleHosts(value: unknown, messages: ManagedConfigurationMessages): string[] {
  if (!Array.isArray(value) || value.length > 32 || value.some((entry) => typeof entry !== 'string' || !/^[0-9]{17}$/u.test(entry))) {
    throw new Error(messages.choice);
  }
  return [...value];
}

// Validates and freezes configuration using caller-provided diagnostics without request dependencies.
export function parseManagedServerConfiguration(
  value: unknown,
  messages: ManagedConfigurationMessages = defaultConfigurationMessages,
): ManagedServerConfiguration {
  if (!isExactRecord(value, ['schemaVersion', 'serverConfig', 'modConfig'])) {
    throw new Error(messages.root);
  }
  if (value.schemaVersion !== 1) throw new Error(messages.version);
  const serverConfig = requireExactRecord(value.serverConfig, [
    'autosaveMinutes',
    'logFile',
    'steam',
    'traceTick',
    'tracePublish',
    'traceBandits',
  ], messages);
  const modConfig = requireCompatibleRecord(value.modConfig, ['difficulty', 'modOptions'], {
    advancedStart: advancedStartDefaults,
    voice: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.voice,
  }, messages);
  const difficulty = requireExactRecord(modConfig.difficulty, [
    'playerReceivedDamage',
    'playerTroopsReceivedDamage',
    'combatAIDifficulty',
    'recruitmentDifficulty',
    'playerMapMovementSpeed',
    'stealthAndDisguiseDifficulty',
    'persuasionSuccessChance',
    'clanMemberDeathChance',
    'battleDeath',
    'birthAndDeath',
    'autoAllocateClanMemberPerks',
  ], messages);
  const modOptions = requireCompatibleRecord(modConfig.modOptions, [
    'fastForwardEnabled',
    'autoPauseEnabled',
    'clientsCanUseCheats',
    'goldFoodInfluenceChangeInSettlements',
    'goldFoodInfluenceChangeInBattles',
    'goldFoodInfluenceChangeForDisconnectedPlayers',
    'playerBattleAiJoinWindowHours',
    'speedLimitWhilePlayersInBattle',
    'wandererLimit',
    'wandererLimitScalesWithPlayers',
    'playerKingdomClanTierRequired',
    'smithingStaminaRecoveryOutsideSettlements',
    'smithingStaminaRecoveryMultiplier',
    'maximumLootersMultiplier',
    'looterPartySizeMultiplier',
    'lordDefectionRetries',
    'enableHeroExecutions',
    'enablePlayerClanMemberExecutions',
  ], {
    voiceEnabled: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.voiceEnabled,
    blockAiWarDeclarationsOnOfflinePlayers: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.blockAiWarDeclarationsOnOfflinePlayers,
    ensureUnaffiliatedWanderers: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.ensureUnaffiliatedWanderers,
    coopClansEnabled: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.coopClansEnabled,
    enablePlayerExecutions: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.enablePlayerExecutions,
    battleSize: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.battleSize,
    warSails: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.warSails,
    mapClickChangesTime: DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions.mapClickChangesTime,
  }, messages, catalogModOptionKeys);
  return deepFreeze({
    schemaVersion: 1,
    serverConfig: {
      autosaveMinutes: requireInteger(serverConfig.autosaveMinutes, 0, 1_440, messages),
      logFile: requireBoolean(serverConfig.logFile, messages),
      steam: requireBoolean(serverConfig.steam, messages),
      traceTick: requireBoolean(serverConfig.traceTick, messages),
      tracePublish: requireBoolean(serverConfig.tracePublish, messages),
      traceBandits: requireBoolean(serverConfig.traceBandits, messages),
    },
    modConfig: {
      advancedStart: parseAdvancedStart(modConfig.advancedStart, messages),
      voice: {
        mapFullVolumeDistance: requireVoiceDistance(modConfig.voice, 'mapFullVolumeDistance', messages),
        mapMaximumDistance: requireVoiceDistance(modConfig.voice, 'mapMaximumDistance', messages),
        sceneFullVolumeDistance: requireVoiceDistance(modConfig.voice, 'sceneFullVolumeDistance', messages),
        sceneMaximumDistance: requireVoiceDistance(modConfig.voice, 'sceneMaximumDistance', messages),
      },
      difficulty: {
        playerReceivedDamage: requireEnum(difficulty.playerReceivedDamage, MANAGED_DIFFICULTY_LEVELS, messages),
        playerTroopsReceivedDamage: requireEnum(difficulty.playerTroopsReceivedDamage, MANAGED_DIFFICULTY_LEVELS, messages),
        combatAIDifficulty: requireEnum(difficulty.combatAIDifficulty, MANAGED_DIFFICULTY_LEVELS, messages),
        recruitmentDifficulty: requireEnum(difficulty.recruitmentDifficulty, MANAGED_DIFFICULTY_LEVELS, messages),
        playerMapMovementSpeed: requireEnum(difficulty.playerMapMovementSpeed, MANAGED_DIFFICULTY_LEVELS, messages),
        stealthAndDisguiseDifficulty: requireEnum(difficulty.stealthAndDisguiseDifficulty, MANAGED_DIFFICULTY_LEVELS, messages),
        persuasionSuccessChance: requireEnum(difficulty.persuasionSuccessChance, MANAGED_DIFFICULTY_LEVELS, messages),
        clanMemberDeathChance: requireEnum(difficulty.clanMemberDeathChance, MANAGED_DIFFICULTY_LEVELS, messages),
        battleDeath: requireEnum(difficulty.battleDeath, MANAGED_DIFFICULTY_LEVELS, messages),
        birthAndDeath: requireBoolean(difficulty.birthAndDeath, messages),
        autoAllocateClanMemberPerks: requireBoolean(difficulty.autoAllocateClanMemberPerks, messages),
      },
      modOptions: {
        voiceEnabled: requireBoolean(modOptions.voiceEnabled, messages),
        // The game clamps battle size to this range.
        battleSize: requireInteger(modOptions.battleSize, 200, 12_000, messages),
        fastForwardEnabled: requireBoolean(modOptions.fastForwardEnabled, messages),
        autoPauseEnabled: requireBoolean(modOptions.autoPauseEnabled, messages),
        mapClickChangesTime: requireBoolean(modOptions.mapClickChangesTime, messages),
        clientsCanUseCheats: requireBoolean(modOptions.clientsCanUseCheats, messages),
        goldFoodInfluenceChangeInSettlements: requireBoolean(
          modOptions.goldFoodInfluenceChangeInSettlements, messages,
        ),
        goldFoodInfluenceChangeInBattles: requireEnum(
          modOptions.goldFoodInfluenceChangeInBattles,
          MANAGED_GOLD_FOOD_CHANGE_MODES, messages,
        ),
        goldFoodInfluenceChangeForDisconnectedPlayers: requireBoolean(
          modOptions.goldFoodInfluenceChangeForDisconnectedPlayers, messages,
        ),
        blockAiWarDeclarationsOnOfflinePlayers: requireBoolean(
          modOptions.blockAiWarDeclarationsOnOfflinePlayers, messages,
        ),
        playerBattleAiJoinWindowHours: requireInt32(modOptions.playerBattleAiJoinWindowHours, messages),
        speedLimitWhilePlayersInBattle: requireBoolean(modOptions.speedLimitWhilePlayersInBattle, messages),
        ensureUnaffiliatedWanderers: requireBoolean(modOptions.ensureUnaffiliatedWanderers, messages),
        wandererLimit: requireInt32(modOptions.wandererLimit, messages),
        wandererLimitScalesWithPlayers: requireBoolean(modOptions.wandererLimitScalesWithPlayers, messages),
        playerKingdomClanTierRequired: requireInt32(modOptions.playerKingdomClanTierRequired, messages),
        coopClansEnabled: requireBoolean(modOptions.coopClansEnabled, messages),
        smithingStaminaRecoveryOutsideSettlements: requireBoolean(
          modOptions.smithingStaminaRecoveryOutsideSettlements, messages,
        ),
        smithingStaminaRecoveryMultiplier: requireSingle(modOptions.smithingStaminaRecoveryMultiplier, messages),
        maximumLootersMultiplier: requireSingle(modOptions.maximumLootersMultiplier, messages),
        looterPartySizeMultiplier: requireSingle(modOptions.looterPartySizeMultiplier, messages),
        lordDefectionRetries: requireEnum(
          modOptions.lordDefectionRetries,
          MANAGED_LORD_DEFECTION_RETRY_MODES, messages,
        ),
        enableHeroExecutions: requireBoolean(modOptions.enableHeroExecutions, messages),
        enablePlayerClanMemberExecutions: requireBoolean(
          modOptions.enablePlayerClanMemberExecutions, messages,
        ),
        enablePlayerExecutions: requireBoolean(modOptions.enablePlayerExecutions, messages),
        warSails: requireBoolean(modOptions.warSails, messages),
        ...parseCatalogModOptions(modOptions, messages),
      },
    },
  });
}

// Omits advancedStart at its defaults and mapClickChangesTime when on, for peers that still validate the original shape.
export function wireModConfiguration(modConfig: ManagedModConfiguration): ManagedModConfigurationWire {
  const { advancedStart, ...legacy } = modConfig;
  const modOptions: ManagedModConfigurationWire['modOptions'] = { ...legacy.modOptions };
  if (modOptions.mapClickChangesTime === true) delete modOptions.mapClickChangesTime;
  if (!hasStartOverrides(advancedStart)) return { ...legacy, modOptions };
  return { advancedStart, ...legacy, modOptions };
}

export function cloneManagedServerConfiguration(
  value: ManagedServerConfiguration,
): ManagedServerConfiguration {
  return parseManagedServerConfiguration(JSON.parse(JSON.stringify(value)) as unknown);
}

export function canonicalManagedServerConfiguration(value: ManagedServerConfiguration): string {
  return JSON.stringify(parseManagedServerConfiguration(value));
}

// Requires exactly the catalog's start choices, each within its catalog type and bounds.
function parseAdvancedStart(value: unknown, messages: ManagedConfigurationMessages): AdvancedStart {
  const settings = requireExactRecord(value, Object.keys(advancedStartDefaults), messages);
  for (const option of advancedStartCatalog.options) {
    if (!isValidStartValue(option, settings[option.key])) throw new Error(option.type === 'integer' ? messages.integer : messages.boolean);
  }
  return Object.fromEntries(advancedStartCatalog.options.map(({ key }) => [key, settings[key]])) as AdvancedStart;
}

// Whether a value is one this start option accepts; parsing and the editor share this rule.
export function isValidStartValue(option: AdvancedStartOption, value: unknown): boolean {
  if (option.type !== 'integer') return typeof value === 'boolean';
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= option.min && value <= option.max;
}

// Requires the existing exact object shape with the selected diagnostic.
function requireExactRecord(
  value: unknown,
  keys: readonly string[],
  messages: ManagedConfigurationMessages,
): Record<string, unknown> {
  if (!isExactRecord(value, keys)) throw new Error(messages.shape);
  return value;
}

// Requires the listed keys and fills the defaults of keys added after schema version 1.
function requireCompatibleRecord(
  value: unknown,
  requiredKeys: readonly string[],
  optionalDefaults: Readonly<Record<string, unknown>>,
  messages: ManagedConfigurationMessages,
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  if (!isPlainRecord(value)) throw new Error(messages.shape);
  const allowed = new Set([...requiredKeys, ...Object.keys(optionalDefaults), ...optionalKeys]);
  const actual = Object.keys(value);
  if (actual.some((key) => !allowed.has(key)) || requiredKeys.some((key) => !Object.hasOwn(value, key))) {
    throw new Error(messages.shape);
  }
  return { ...optionalDefaults, ...value };
}

function requireVoiceDistance(value: unknown, key: string, messages: ManagedConfigurationMessages): number {
  if (!isPlainRecord(value)) throw new Error(messages.shape);
  const distance = requireNumber(value[key], 0, 100_000, messages);
  const pair = key.startsWith('map')
    ? (key === 'mapFullVolumeDistance' ? value.mapMaximumDistance : value.mapFullVolumeDistance)
    : (key === 'sceneFullVolumeDistance' ? value.sceneMaximumDistance : value.sceneFullVolumeDistance);
  if (key.endsWith('MaximumDistance') && distance <= Number(pair)) throw new Error(messages.number);
  if (key.endsWith('FullVolumeDistance') && Number(pair) <= distance) throw new Error(messages.number);
  return distance;
}

function isExactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (
    typeof value !== 'object'
    || value === null
    || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
  ) return false;
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

// Requires a boolean without coercion, using the selected diagnostic.
function requireBoolean(value: unknown, messages: ManagedConfigurationMessages): boolean {
  if (typeof value !== 'boolean') throw new Error(messages.boolean);
  return value;
}

// Requires a safe integer within the unchanged bounds.
function requireInteger(value: unknown, minimum: number, maximum: number, messages: ManagedConfigurationMessages): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum || (value as number) > maximum) {
    throw new Error(messages.integer);
  }
  return value as number;
}

// Requires a finite number within the unchanged bounds.
function requireNumber(value: unknown, minimum: number, maximum: number, messages: ManagedConfigurationMessages): number {
  if (
    typeof value !== 'number'
    || !Number.isFinite(value)
    || value < minimum
    || value > maximum
  ) throw new Error(messages.number);
  return value;
}

// Requires an unchanged configuration choice without translating its stored value.
function requireEnum<const T extends readonly string[]>(value: unknown, values: T, messages: ManagedConfigurationMessages): T[number] {
  if (typeof value !== 'string' || !values.includes(value)) {
    throw new Error(messages.choice);
  }
  return value;
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

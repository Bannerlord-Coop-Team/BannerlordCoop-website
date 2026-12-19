import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_MANAGED_SERVER_CONFIGURATION,
  parseManagedServerConfiguration,
  wireModConfiguration,
  type ManagedConfigurationMessages,
} from './managed-server-configuration';

const messages: ManagedConfigurationMessages = {
  root: 'localized root', version: 'localized version', shape: 'localized shape',
  boolean: 'localized boolean', integer: 'localized integer', number: 'localized number',
  choice: 'localized choice',
};

// Creates independently mutable input for each parser validation path.
function configuration() {
  return structuredClone(DEFAULT_MANAGED_SERVER_CONFIGURATION);
}

// Matrix: each diagnostic retains its default and accepts an injected message without changing rejection.
const invalidInputs: [keyof ManagedConfigurationMessages, () => unknown][] = [
  ['root', () => null],
  ['version', () => ({ ...configuration(), schemaVersion: 2 })],
  ['shape', () => ({ ...configuration(), serverConfig: {} })],
  ['boolean', () => { const value = configuration(); Object.assign(value.serverConfig, { logFile: 'true' }); return value; }],
  ['integer', () => { const value = configuration(); value.serverConfig.autosaveMinutes = 0.5; return value; }],
  ['number', () => { const value = configuration(); value.modConfig.modOptions.maximumLootersMultiplier = Infinity; return value; }],
  ['choice', () => { const value = configuration(); Object.assign(value.modConfig.difficulty, { battleDeath: 'Other' }); return value; }],
];
for (const [kind, input] of invalidInputs) {
  test(`${kind} validation preserves default English and injects only its diagnostic`, () => {
    assert.throws(() => parseManagedServerConfiguration(input()), { message: `Managed server configuration ${kind} is invalid` });
    assert.throws(() => parseManagedServerConfiguration(input(), messages), { message: messages[kind] });
  });
}

test('injected messages preserve accepted values and recursive freezing', () => {
  const input = configuration();
  input.serverConfig.autosaveMinutes = 1440;
  input.modConfig.modOptions.maximumLootersMultiplier = 0.25;
  const result = parseManagedServerConfiguration(input, messages);
  assert.deepEqual(result, parseManagedServerConfiguration(input));
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.modConfig.modOptions), true);
  assert.equal(Object.isFrozen(input), false);
});

test('catalog mod options match the ControlPlane Int32 and Single bounds', () => {
  const input = configuration();
  const options = input.modConfig.modOptions;
  options.wandererLimit = -2_147_483_648;
  options.playerBattleAiJoinWindowHours = 2_147_483_647;
  options.playerKingdomClanTierRequired = 7;
  options.smithingStaminaRecoveryMultiplier = -3.4028234663852886e38;
  options.maximumLootersMultiplier = 3.4028234663852886e38;
  assert.deepEqual(parseManagedServerConfiguration(input).modConfig.modOptions, options);
  options.wandererLimit -= 1;
  assert.throws(() => parseManagedServerConfiguration(input, messages), { message: messages.integer });
  options.wandererLimit += 1;
  options.maximumLootersMultiplier = 3.5e38;
  assert.throws(() => parseManagedServerConfiguration(input, messages), { message: messages.number });
});

test('battle size defaults when omitted and accepts only whole sizes the game applies', () => {
  const omitted = configuration() as { modConfig: { modOptions: Partial<typeof DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions> } };
  delete omitted.modConfig.modOptions.battleSize;
  assert.equal(parseManagedServerConfiguration(omitted).modConfig.modOptions.battleSize, 1000);
  for (const accepted of [200, 1000, 12000]) {
    const value = configuration();
    value.modConfig.modOptions.battleSize = accepted;
    assert.equal(parseManagedServerConfiguration(value).modConfig.modOptions.battleSize, accepted);
  }
  for (const rejected of [199, 12001, 500.5]) {
    const value = configuration();
    value.modConfig.modOptions.battleSize = rejected;
    assert.throws(() => parseManagedServerConfiguration(value, messages), { message: messages.integer });
  }
});

test('War Sails defaults to off when omitted and accepts only a boolean', () => {
  const omitted = configuration() as { modConfig: { modOptions: Partial<typeof DEFAULT_MANAGED_SERVER_CONFIGURATION.modConfig.modOptions> } };
  delete omitted.modConfig.modOptions.warSails;
  assert.equal(parseManagedServerConfiguration(omitted).modConfig.modOptions.warSails, false);
  for (const warSails of [true, false]) {
    const value = configuration();
    value.modConfig.modOptions.warSails = warSails;
    assert.equal(parseManagedServerConfiguration(value).modConfig.modOptions.warSails, warSails);
  }
  const invalid = configuration();
  Object.assign(invalid.modConfig.modOptions, { warSails: 'true' });
  assert.throws(() => parseManagedServerConfiguration(invalid, messages), { message: messages.boolean });
});

// ControlPlane's read omits each of these at the default listed here.
const catalogSettings = [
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

for (const [key, fallback, changed, invalid, problem] of catalogSettings) {
  test(`${key} shows its default when a read omits it, and only a changed value is sent`, () => {
    const withSetting = (value?: unknown) => {
      const modOptions: Record<string, unknown> = { ...configuration().modConfig.modOptions, [key]: value };
      if (value === undefined) delete modOptions[key];
      return { ...configuration(), modConfig: { ...configuration().modConfig, modOptions } };
    };
    const shown = parseManagedServerConfiguration(withSetting()).modConfig;
    assert.deepEqual(shown.modOptions[key], fallback);
    assert.equal(Object.hasOwn(wireModConfiguration(shown).modOptions, key), false);
    const edited = parseManagedServerConfiguration(withSetting(changed)).modConfig;
    assert.deepEqual(wireModConfiguration(edited).modOptions[key], changed);
    assert.throws(() => parseManagedServerConfiguration(withSetting(invalid), messages), { message: messages[problem] });
  });
}

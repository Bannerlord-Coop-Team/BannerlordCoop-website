import assert from 'node:assert/strict';
import test from 'node:test';
import { advancedStartAvailableSince } from './advanced-start';
import { advancedStartCatalog } from './advanced-start-catalog';
import {
  DEFAULT_MANAGED_SERVER_CONFIGURATION,
  parseManagedServerConfiguration,
  wireModConfiguration,
  type ManagedConfigurationMessages,
} from './managed-server-configuration';
import { catalogSettings } from './managed-server-configuration.test-utils';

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

// Creates a default configuration with one gameplay setting replaced.
function configurationWith(key: string, setting: unknown) {
  const value = configuration();
  Object.assign(value.modConfig.modOptions, { [key]: setting });
  return value;
}

for (const [key, fallback, changed] of catalogSettings) {
  test(`${key} shows its default when a read omits it, and only a changed value is sent`, () => {
    const omitted = configuration();
    Reflect.deleteProperty(omitted.modConfig.modOptions, key);
    const shown = parseManagedServerConfiguration(omitted).modConfig;
    assert.deepEqual(shown.modOptions[key], fallback);
    assert.equal(Object.hasOwn(wireModConfiguration(shown).modOptions, key), false);
    const edited = parseManagedServerConfiguration(configurationWith(key, changed)).modConfig;
    assert.deepEqual(wireModConfiguration(edited).modOptions[key], changed);
  });
}

test('catalog settings refuse values outside their type or range', () => {
  for (const [key, invalid, message] of [
    ['mapClickChangesTime', 'true', messages.boolean],
    ['showPlayerNameplates', null, messages.boolean],
    ['kingdomDecisionVoteTimeoutSeconds', 2_147_483_648, messages.integer],
    ['pvpResponseTimerSeconds', -1, messages.integer],
    ['clansAfterKingdomDestruction', 'keepclans', messages.choice],
    ['preferredBattleHosts', ['1'], messages.choice],
  ] as const) {
    assert.throws(() => parseManagedServerConfiguration(configurationWith(key, invalid), messages), { message }, key);
  }
});

test('every pinned start option shares the one x.y.z build that gates them together', () => {
  assert.deepEqual(new Set(advancedStartCatalog.options.map(option => option.availableSince)), new Set([advancedStartAvailableSince]));
  assert.match(advancedStartAvailableSince, /^\d+\.\d+\.\d+$/u);
});

test('the wire form omits advanced starts only at their defaults', () => {
  const config = configuration();
  assert.equal(wireModConfiguration(config.modConfig).advancedStart, undefined);
  const custom = { ...config.modConfig, advancedStart: { ...config.modConfig.advancedStart, king: false } };
  assert.deepEqual(wireModConfiguration(custom).advancedStart, custom.advancedStart);
});

test('rejects an advanced start section that is null, empty or has unknown keys', () => {
  const config = configuration();
  for (const advancedStart of [null, {}, { ...config.modConfig.advancedStart, extra: true }]) {
    assert.throws(() => parseManagedServerConfiguration({ ...config, modConfig: { ...config.modConfig, advancedStart } }, messages), { message: messages.shape });
  }
});

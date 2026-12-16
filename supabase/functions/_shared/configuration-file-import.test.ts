import assert from "node:assert/strict";
import test from "node:test";
import { applyConfigurationImport, omitUnchangedImportDefault, parseConfigurationImport, readConfigurationFile, wireConfigurationImport, type ConfigurationImportMessages } from "./configuration-file-import.ts";
import { DEFAULT_MANAGED_SERVER_CONFIGURATION as defaults } from "./managed-server-configuration.ts";

const messages = {
    invalidImport: "localized import", noServerSettings: "localized empty server", chooseFile: "localized selection",
    noGameplaySettings: "localized empty gameplay", tooLarge: "localized size", unreadable: "localized unreadable",
    combinedBackup: "localized combined", olderBackup: "localized older", expectedMod: "localized mod", expectedServer: "localized server",
    duplicateNames: "localized duplicate", unknownSettings: "localized unknown", unsupportedValues: "localized unsupported",
    invalidObject: "localized object", unsupportedSetting: "localized setting",
    configuration: { root: "root", version: "version", shape: "shape", boolean: "boolean", integer: "integer", number: "number", choice: "choice" },
} satisfies ConfigurationImportMessages;

// Exercises distinct file rejection paths with detailed default and injected diagnostics.
for (const [text, part, key, english] of [
    ["not json", "server", "unreadable", "We could not read this file."],
    ['{"difficulty":{}}', "server", "expectedMod", "This looks like mod-config.json."],
    ['{"autosaveMinutes":5,"AUTOSAVEMINUTES":6}', "server", "duplicateNames", "This file contains duplicate"],
    ['{"unknown":true}', "server", "unknownSettings", "This file contains settings this website does not recognise."],
    ['{"autosaveMinutes":-1}', "server", "unsupportedValues", "Some settings in this file are missing"],
] as const) {
    test(`preserves and injects the ${key} diagnostic`, () => {
        assert.throws(() => readConfigurationFile(text, part), (error: Error) => error.message.startsWith(english));
        assert.throws(() => readConfigurationFile(text, part, messages), { message: messages[key] });
    });
}

// Keeps imported values, omitted settings and ignored-value privacy independent of presentation.
test("localized import preserves the original parsed result and private ignored values", () => {
    const text = '{"AutoSaveMinutes":"10", "password":"private-value", "saveName":"private-path"}';
    const original = readConfigurationFile(text, "server");
    const localized = readConfigurationFile(text, "server", messages);
    assert.deepEqual(localized, original);
    assert.deepEqual(localized.ignoredSettings, ["password", "saveName"]);
    assert.doesNotMatch(JSON.stringify(localized), /private-value|private-path/);
    assert.deepEqual(applyConfigurationImport(defaults, localized.input, messages), applyConfigurationImport(defaults, original.input));
    assert.equal(applyConfigurationImport(defaults, localized.input, messages).serverConfig.autosaveMinutes, 10);
});

test("imports native Coop settings and reports the legacy network block as ignored", () => {
    const parsed = readConfigurationFile(`{
        "voice": { "mapFullVolumeDistance": 5, "mapMaximumDistance": 20, "sceneFullVolumeDistance": 10, "sceneMaximumDistance": 50 },
        "network": { "movementIncomingMiBPerSecond": 1, "movementOutgoingMiBPerSecond": 1 },
        "modOptions": {
            "voiceEnabled": false,
            "blockAiWarDeclarationsOnOfflinePlayers": true,
            "ensureUnaffiliatedWanderers": false,
            "coopClansEnabled": false,
            "enablePlayerExecutions": true
        }
    }`, "mod");
    assert.deepEqual(parsed.ignoredSettings, ["network"]);
    const updated = applyConfigurationImport(defaults, parsed.input);
    assert.equal(updated.modConfig.voice.sceneMaximumDistance, 50);
    assert.deepEqual({
        voiceEnabled: updated.modConfig.modOptions.voiceEnabled,
        blockAiWarDeclarationsOnOfflinePlayers: updated.modConfig.modOptions.blockAiWarDeclarationsOnOfflinePlayers,
        ensureUnaffiliatedWanderers: updated.modConfig.modOptions.ensureUnaffiliatedWanderers,
        coopClansEnabled: updated.modConfig.modOptions.coopClansEnabled,
        enablePlayerExecutions: updated.modConfig.modOptions.enablePlayerExecutions,
    }, {
        voiceEnabled: false,
        blockAiWarDeclarationsOnOfflinePlayers: true,
        ensureUnaffiliatedWanderers: false,
        coopClansEnabled: false,
        enablePlayerExecutions: true,
    });
});

test("names unknown native settings in the import error", () => {
    assert.throws(() => readConfigurationFile('{"modOptions":{"futureOption":true}}', "mod"), /modOptions\.futureOption/u);
});

// Confirms direct parser validation also receives the nested configuration diagnostics.
test("injects direct import and configuration validation without changing rules", () => {
    assert.throws(() => parseConfigurationImport({}, messages), { message: messages.invalidImport });
    assert.throws(() => parseConfigurationImport({ configPart: "server", settings: { autosaveMinutes: -1 } }, messages), { message: "integer" });
});

test("imports supported native mod options and includes catalog options", () => {
    const parsed = readConfigurationFile('{"modOptions":{"battleSize":"600","pvpResponseTimerSeconds":"20","showPlayerNameplates":true}}', "mod");
    assert.deepEqual(parsed.ignoredSettings, []);
    const modOptions = applyConfigurationImport(defaults, parsed.input).modConfig.modOptions;
    assert.equal(modOptions.showPlayerNameplates, true);
    assert.equal(modOptions.battleSize, 600);
    assert.equal(modOptions.pvpResponseTimerSeconds, 20);
    assert.throws(() => readConfigurationFile('{"modOptions":{"battleSize":12001}}', "mod", messages), { message: messages.unsupportedValues });
});

// Builds a configuration whose War Sails mode is `warSails`.
function withWarSails(warSails: boolean) {
    return { ...defaults, modConfig: { ...defaults.modConfig, modOptions: { ...defaults.modConfig.modOptions, warSails } } };
}

test("a native War Sails setting is reported as ignored and never imported", () => {
    const parsed = readConfigurationFile('{"modOptions":{"battleSize":600,"WarSails":true}}', "mod");
    assert.deepEqual(parsed.ignoredSettings, ["warSails"]);
    assert.deepEqual(parsed.input, { configPart: "mod", settings: { modOptions: { battleSize: 600 } } });
    assert.equal(applyConfigurationImport(withWarSails(true), parsed.input).modConfig.modOptions.warSails, true);
    assert.equal(applyConfigurationImport(defaults, parsed.input).modConfig.modOptions.warSails, false);
});

test("a backup's War Sails setting is reported as ignored and every import keeps the server's mode", () => {
    const parsed = readConfigurationFile(JSON.stringify(withWarSails(true)), "combined");
    assert.deepEqual(parsed.ignoredSettings, ["warSails"]);
    assert.equal(applyConfigurationImport(defaults, parsed.input).modConfig.modOptions.warSails, false);
    assert.equal(applyConfigurationImport(withWarSails(true), { managedConfig: defaults }).modConfig.modOptions.warSails, true);
    const patch = parseConfigurationImport({ configPart: "mod", settings: { modOptions: { warSails: true } } });
    assert.equal(applyConfigurationImport(defaults, patch).modConfig.modOptions.warSails, false);
    const older = structuredClone(defaults) as { modConfig: { modOptions: Partial<typeof defaults.modConfig.modOptions> } };
    delete older.modConfig.modOptions.warSails;
    assert.deepEqual(readConfigurationFile(JSON.stringify(older), "combined").ignoredSettings, []);
});

test("refuses fractional timer values and released-bounds violations in a native import", () => {
    for (const options of [{ pvpResponseTimerSeconds: 1.5 }, { wandererLimit: 1001 }]) {
        assert.throws(() => readConfigurationFile(JSON.stringify({ modOptions: options }), "mod", messages), { message: messages.unsupportedValues });
    }
});

test("previews server-only and unchanged gameplay imports with a saved value above the released cap", () => {
    const saved = { ...defaults, modConfig: { ...defaults.modConfig,
        modOptions: { ...defaults.modConfig.modOptions, wandererLimit: 1001 } } };
    const server = readConfigurationFile('{"autosaveMinutes":15}', "server", messages, "read");
    const preview = applyConfigurationImport(saved, server.input, messages);
    assert.equal(preview.serverConfig.autosaveMinutes, 15);
    assert.equal(preview.modConfig.modOptions.wandererLimit, 1001);
    const unchanged = readConfigurationFile('{"modOptions":{"wandererLimit":1001,"voiceEnabled":false}}', "mod", messages, "read");
    assert.equal(applyConfigurationImport(saved, unchanged.input, messages).modConfig.modOptions.wandererLimit, 1001);
    const changed = readConfigurationFile('{"modOptions":{"wandererLimit":1002}}', "mod", messages, "read");
    assert.throws(() => applyConfigurationImport(saved, changed.input, messages), { message: messages.configuration.integer });
});

// Supplies a current configuration with the given map click value and counts how often it is read.
function currentMapClick(mapClickChangesTime: boolean) {
    const reads = { count: 0 };
    const read = async () => {
        reads.count++;
        return { ...defaults, modConfig: { ...defaults.modConfig, modOptions: { ...defaults.modConfig.modOptions, mapClickChangesTime } } };
    };
    return { reads, read };
}

test("a native mod-config.json naming map clicks changing time is accepted", () => {
    for (const value of [true, false]) {
        const { input, ignoredSettings } = readConfigurationFile(`{"modOptions":{"MapClickChangesTime":${value},"battleSize":600}}`, "mod");
        assert.deepEqual(input, { configPart: "mod", settings: { modOptions: { mapClickChangesTime: value, battleSize: 600 } } });
        assert.deepEqual(ignoredSettings, []);
        assert.equal(applyConfigurationImport(defaults, input).modConfig.modOptions.mapClickChangesTime, value);
    }
});

test("a patch drops a default map click value only when the server already has the default", async () => {
    const patch = readConfigurationFile('{"modOptions":{"mapClickChangesTime":true,"battleSize":600}}', "mod").input;
    assert.deepEqual(await omitUnchangedImportDefault(patch, currentMapClick(true).read),
        { configPart: "mod", settings: { modOptions: { battleSize: 600 } } });
    // Omitted patch settings keep their current value, so turning the setting back on must name it.
    assert.equal(await omitUnchangedImportDefault(patch, currentMapClick(false).read), patch);
});

test("imports that cannot be stripped are unchanged without reading the server", async () => {
    for (const text of ['{"modOptions":{"mapClickChangesTime":false}}', '{"modOptions":{"battleSize":600}}',
        '{"modOptions":{"mapClickChangesTime":true}}']) {
        const input = readConfigurationFile(text, "mod").input;
        const current = currentMapClick(true);
        assert.equal(await omitUnchangedImportDefault(input, current.read), input);
        assert.equal(current.reads.count, 0);
    }
});

test("a full-settings import omits only the default map click value on the wire", () => {
    const wired = wireConfigurationImport({ managedConfig: defaults });
    assert.ok("managedConfig" in wired);
    assert.equal(Object.hasOwn(wired.managedConfig.modConfig.modOptions, "mapClickChangesTime"), false);
    const patch = readConfigurationFile('{"modOptions":{"mapClickChangesTime":true}}', "mod").input;
    assert.equal(wireConfigurationImport(patch), patch);
});

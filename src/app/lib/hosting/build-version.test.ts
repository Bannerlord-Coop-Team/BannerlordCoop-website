import assert from "node:assert/strict";
import test from "node:test";
import { supportsVersion } from "./build-version";

test("a build supports a feature from its minimum version, compared by number in each part", () => {
    for (const [installed, expected] of [
        ["0.1.10", true], ["v0.1.10", true], ["coop-v0.1.10-nightly", true], ["0.1.11", true], ["0.2.0", true], ["1.0.0", true],
        ["0.1.9", false], ["v0.1.9-rc1", false], ["0.0.99", false],
    ] as const) assert.equal(supportsVersion(installed, "0.1.10", { allowUnknown: false }), expected, installed);
});

test("a build with no recognizable version follows the caller's unknown-build policy", () => {
    for (const installed of [null, undefined, "", "nightly", "0.1"]) {
        assert.equal(supportsVersion(installed, "0.1.6", { allowUnknown: true }), true, String(installed));
        assert.equal(supportsVersion(installed, "0.1.6", { allowUnknown: false }), false, String(installed));
    }
});

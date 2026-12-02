import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Linux oneshot resilience suite", {
    skip: process.platform !== "linux" && "Run on Linux or WSL.",
}, () => {
    const result = spawnSync("bash", ["scripts/linux-oneshot-resilience-tests.sh"], {
        cwd: root, encoding: "utf8", timeout: 180_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
});

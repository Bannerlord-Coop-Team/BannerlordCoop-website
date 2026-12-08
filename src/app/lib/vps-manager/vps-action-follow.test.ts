import assert from "node:assert/strict";
import { test } from "node:test";
import { vpsIn } from "./test-fixtures";
import type { HostKeys } from "./types";
import { followFor, followSettled } from "./vps-action-follow";

const OLD_KEY = `SHA256:${"a".repeat(43)}`;
const NEW_KEY = `SHA256:${"b".repeat(43)}`;

/** A synthetic host-key read with one key. */
function hostKeys(sha256: string): HostKeys {
    return { providerId: "provider-a", vpsId: "vps-1", ipv4: "192.0.2.10", asOf: "2026-12-01T00:00:00.000Z", trust: "first_use", keys: [{ publicKey: "ssh-ed25519 AAAA", sha256 }] };
}

test("UI4: a reinstall settles only at running with host keys that differ from the baseline; reinstalling never counts", () => {
    const follow = followFor("reinstall", vpsIn("running"), [OLD_KEY]);
    assert.ok(follow);

    assert.equal(followSettled(follow, vpsIn("reinstalling"), hostKeys(NEW_KEY)), false);
    assert.equal(followSettled(follow, vpsIn("running"), hostKeys(OLD_KEY)), false);
    assert.equal(followSettled(follow, vpsIn("running"), null), false);
    assert.equal(followSettled(follow, vpsIn("running"), hostKeys(NEW_KEY)), true);
    assert.equal(followSettled({ action: "reinstall", baseline: null }, vpsIn("running"), hostKeys(OLD_KEY)), true, "a VPS not running before needs only a successful read");
});

test("UI4: a reboot is followed only out of rescue, until running; rescue until rescue", () => {
    assert.equal(followFor("reboot", vpsIn("running"), null), null);
    const fromRescue = followFor("reboot", vpsIn("rescue"), null);
    const rescue = followFor("rescue", vpsIn("running"), null);
    assert.ok(fromRescue && rescue);

    assert.deepEqual([followSettled(fromRescue, vpsIn("rescue"), null), followSettled(fromRescue, vpsIn("running"), null)], [false, true]);
    assert.deepEqual([followSettled(rescue, vpsIn("running"), null), followSettled(rescue, vpsIn("rescue"), null)], [false, true]);
});

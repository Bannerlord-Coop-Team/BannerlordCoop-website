import assert from "node:assert/strict";
import { test } from "node:test";
import { listedVps } from "./test-fixtures";
import type { HostKeys, Vps } from "./types";
import { destructiveActionRefusal, followFor, followSettled, offeredVpsActions } from "./vps-lifecycle";

const OLD_KEY = `SHA256:${"a".repeat(43)}`;
const NEW_KEY = `SHA256:${"b".repeat(43)}`;

/** A synthetic VPS in the given status with the given pending-cancel flag. */
function vpsIn(status: Vps["status"], cancellationPending: boolean | null = null): Vps {
    const vps = listedVps("provider-a", "vps-1", null);
    return { ...vps, status, billing: { ...vps.billing, cancellationPending } };
}

/** A synthetic host-key read with one key. */
function hostKeys(sha256: string): HostKeys {
    return { providerId: "provider-a", vpsId: "vps-1", ipv4: "192.0.2.10", asOf: "2026-12-01T00:00:00.000Z", trust: "first_use", keys: [{ publicKey: "ssh-ed25519 AAAA", sha256 }] };
}

test("TRM1, TRM4, TRM5: a row offers only the actions its provider declares, without a pending cancel's cancel or a settled undo", () => {
    assert.deepEqual(offeredVpsActions(["billing", "reboot", "reinstall"], vpsIn("running")), ["reboot", "reinstall"]);
    assert.deepEqual(offeredVpsActions(["term_control", "undo_cancel"], vpsIn("running", true)), ["undo_cancel"]);
    assert.deepEqual(offeredVpsActions(["term_control", "undo_cancel"], vpsIn("running", false)), ["cancel_at_term_end"]);
    assert.deepEqual(offeredVpsActions(["term_control", "undo_cancel"], vpsIn("running", null)), ["cancel_at_term_end", "undo_cancel"]);
});

test("TRM2: cancel and reinstall are refused for a CP-registered VPS and while the CP host list is unknown; other actions never are", () => {
    const host = { providerId: "provider-a", vendorId: "vps-1", occupiedSlots: 0 };

    assert.match(destructiveActionRefusal("cancel_at_term_end", host) ?? "", /registered/u);
    assert.match(destructiveActionRefusal("reinstall", "unknown") ?? "", /has not loaded/u);
    assert.equal(destructiveActionRefusal("reinstall", "unregistered"), null);
    assert.equal(destructiveActionRefusal("reboot", "unknown"), null);
});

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

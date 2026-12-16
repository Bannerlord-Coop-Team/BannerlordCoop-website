import assert from "node:assert/strict";
import { test } from "node:test";
import { vpsIn } from "./test-fixtures";
import type { HostKeys } from "./types";
import { followFor, followSettled, latchSettled, needsLivePoll, withFollow } from "./vps-action-follow";

const OLD_KEY = `SHA256:${"a".repeat(43)}`;
const NEW_KEY = `SHA256:${"b".repeat(43)}`;
const NO_KEYS = new Map<string, HostKeys | null>();

/** A synthetic host-key read with one key. */
function hostKeys(sha256: string): HostKeys {
    return { providerId: "provider-a", vpsId: "vps-1", ipv4: "192.0.2.10", asOf: "2026-12-01T00:00:00.000Z", trust: "first_use", keys: [{ publicKey: "ssh-ed25519 AAAA", sha256 }] };
}

test("UI4: a reinstall settles only at running with host keys that differ from the baseline; reinstalling never counts", () => {
    const follow = followFor("reinstall", vpsIn("running"), { baseline: [OLD_KEY] });
    assert.ok(follow);

    assert.equal(followSettled(follow, vpsIn("reinstalling"), hostKeys(NEW_KEY)), false);
    assert.equal(followSettled(follow, vpsIn("running"), hostKeys(OLD_KEY)), false);
    assert.equal(followSettled(follow, vpsIn("running"), null), false);
    assert.equal(followSettled(follow, vpsIn("running"), hostKeys(NEW_KEY)), true);
    assert.equal(followSettled({ action: "reinstall", baseline: null }, vpsIn("running"), hostKeys(OLD_KEY)), true, "a VPS not running before needs only a successful read");
});

test("UI4: a reboot is followed only out of rescue, until running; rescue until rescue", () => {
    assert.equal(followFor("reboot", vpsIn("running"), { baseline: null }), null);
    const fromRescue = followFor("reboot", vpsIn("rescue"), { baseline: null });
    const rescue = followFor("rescue", vpsIn("running"), { baseline: null });
    assert.ok(fromRescue && rescue);

    assert.equal(followSettled(fromRescue, vpsIn("rescue"), null), false);
    assert.equal(followSettled(fromRescue, vpsIn("running"), null), true);
    assert.equal(followSettled(rescue, vpsIn("running"), null), false);
    assert.equal(followSettled(rescue, vpsIn("rescue"), null), true);
});

test("UI4: a settled follow stays latched when the VPS changes state later, so the card stops re-reading", () => {
    const following = withFollow(new Map(), "vps-1", { action: "rescue" });
    assert.equal(latchSettled(following, [vpsIn("running")], NO_KEYS), following, "nothing settled leaves the follows unchanged");
    assert.equal(needsLivePoll(following, [vpsIn("running")]), true);

    const settled = latchSettled(following, [vpsIn("rescue")], NO_KEYS);
    const later = latchSettled(settled, [vpsIn("running")], NO_KEYS);

    assert.equal(later.get("vps-1")?.settled, true);
    assert.equal(needsLivePoll(later, [vpsIn("running")]), false);
    assert.equal(needsLivePoll(later, [vpsIn("reinstalling")]), true, "a VPS reinstalling still needs re-reads");
});

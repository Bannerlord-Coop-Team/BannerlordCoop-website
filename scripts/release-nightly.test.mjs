import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { release } from "./release-nightly.mjs";

const sha = "a".repeat(40);
const project = "wfvqnijwuyqjibhlcrhz";
const env = { GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_RUN_ATTEMPT: "1",
    APPROVED_SHA: sha, GITHUB_SHA: sha, ACTION: "check", DRY_RUN: "false", RETIREMENT: "enabled", DISCORD_SEATS_BEFORE: "2" };
const inventory = { discord_seats: 3, discord_codes: 1, website_seats: 1, website_codes: 1,
    ledger: 1, markers: 6, guards: 4, guard_fn: 1, subjects: 1, proofs: 1 };

function fixture({ data = {}, jwt = 0, stale = false, lost = false, setting = "enabled" } = {}) {
    const calls = [], writes = [];
    function request(path, body) {
        calls.push(path);
        if (!path) return { id: project };
        if (path === "/database/query/read-only") {
            assert.match(body.query, /version='20261225080000' and name='nightly_gateway_sponsor_reservations'/u);
            return [{ ...inventory, ...data }];
        }
        if (path === "/functions") return ["nightly-gateway", "nightly-gateway-v2"].map((slug, i) => ({
            slug, version: 1, status: "ACTIVE", verify_jwt: i === 1 && calls.filter((v) => v === path).length === jwt,
        }));
        assert.equal(path, "/secrets");
        return [{ name: "NIGHTLY_SOFT_RETIREMENT", value: createHash("sha256").update(setting).digest("hex") }];
    }
    function exec(...args) {
        writes.push(args);
        if (lost) throw new Error("lost reply");
    }
    async function verify() {
        calls.push("audit");
        if (stale) throw new Error("different release");
    }
    return { calls, writes, run: (overrides) => release({ ...env, ...overrides }, request, exec, verify, () => {}) };
}

test("rejects other branches, mismatched approvals, automatic runs, schema writes and all reruns", async () => {
    const f = fixture();
    for (const override of [{ GITHUB_REF: "refs/heads/other" }, { APPROVED_SHA: "a" }, { APPROVED_SHA: "b".repeat(40) },
        { GITHUB_EVENT_NAME: "push" }, { ACTION: "migrate" }]) await assert.rejects(f.run(override));
    for (const ACTION of ["check", "deploy", "retirement"]) await assert.rejects(f.run({ ACTION, GITHUB_RUN_ATTEMPT: "2" }));
    assert.deepEqual(f.calls, []);
    await assert.rejects(release(env, () => ({ id: "other" })));
});

test("check only reads, accepts new seats and gates deployment on migration markers and kept Discord seats", async () => {
    const f = fixture();
    await f.run({});
    assert.deepEqual(f.calls, ["", "/database/query/read-only"]);
    for (const data of [{ ledger: 0 }, { markers: 5 }, { guards: 3 }, { subjects: 0 }, { proofs: 0 }, { discord_seats: 1 }]) {
        const failed = fixture({ data });
        await assert.rejects(failed.run({ ACTION: "deploy" }));
        assert.deepEqual(failed.writes, []);
    }
    await assert.rejects(f.run({ DISCORD_SEATS_BEFORE: "" }));
    await f.run({ ACTION: "deploy", DRY_RUN: "true" });
    await f.run({ ACTION: "retirement", DRY_RUN: "true" });
    assert.deepEqual(f.writes, []);
});

test("only the approved project, functions, flags and retirement setting are writable", async () => {
    const f = fixture();
    await f.run({ ACTION: "deploy" });
    await f.run({ ACTION: "retirement" });
    await assert.rejects(f.run({ ACTION: "retirement", RETIREMENT: "other" }));
    assert.deepEqual(f.writes, [
        ["supabase", "functions", "deploy", "nightly-gateway", "--project-ref", project, "--use-api"],
        ["supabase", "functions", "deploy", "nightly-gateway-v2", "--project-ref", project, "--use-api"],
        ["supabase", "secrets", "set", "NIGHTLY_SOFT_RETIREMENT=enabled", "--project-ref", project],
    ]);
    const stale = fixture({ stale: true, setting: "paused" });
    await assert.rejects(stale.run({ ACTION: "retirement" }));
    assert.deepEqual(stale.writes, []);
    await stale.run({ ACTION: "retirement", RETIREMENT: "paused" });
});

test("both writes preflight JWT and reconcile the actual release or setting even after CLI failure", async () => {
    for (const ACTION of ["deploy", "retirement"]) {
        const blocked = fixture({ jwt: 1 });
        await assert.rejects(blocked.run({ ACTION }));
        assert.deepEqual(blocked.writes, []);
        const lost = fixture({ lost: true });
        await lost.run({ ACTION });
        assert.equal(lost.writes.length, 1);
        assert.deepEqual(lost.calls.slice(-2), ["/functions", ACTION === "deploy" ? "audit" : "/secrets"]);
        await assert.rejects(fixture({ lost: true, jwt: 2 }).run({ ACTION }));
    }
    await assert.rejects(fixture({ stale: true, lost: true }).run({ ACTION: "deploy" }));
    await assert.rejects(fixture({ setting: "paused", lost: true }).run({ ACTION: "retirement" }));
});

import assert from "node:assert/strict";
import test from "node:test";
import { migrate, release } from "./release-nightly.mjs";

const sha = "a".repeat(40);
const env = { GITHUB_REF: "refs/heads/main", GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_RUN_ATTEMPT: "1",
    APPROVED_SHA: sha, GITHUB_SHA: sha, ACTION: "migrate", DRY_RUN: "false" };
const before = { discord_seats: 2, discord_codes: 1, website_seats: 1, website_codes: 1,
    ledger: 0, markers: 0, guards: 0, guard_fn: 0, subjects: 0, proofs: 0 };
const after = { ...before, ledger: 1, markers: 6, guards: 4, guard_fn: 1, subjects: 1, proofs: 1 };
const project = { id: "wfvqnijwuyqjibhlcrhz" };

test("rejects other branches, abbreviated or mismatched approvals and automatic runs before any request", async () => {
    let calls = 0;
    for (const override of [{ GITHUB_REF: "refs/heads/other" }, { APPROVED_SHA: "a" }, { APPROVED_SHA: "b".repeat(40) }, { GITHUB_EVENT_NAME: "push" }]) {
        await assert.rejects(release({ ...env, ...override }, () => { calls++; }));
    }
    assert.equal(calls, 0);
});

test("wrong project, workflow rerun or unpinned file cannot submit SQL", async () => {
    const checked = [];
    const request = (path) => { checked.push(path); return project; };
    await assert.rejects(release(env, () => ({ id: "other" })));
    await assert.rejects(release({ ...env, GITHUB_RUN_ATTEMPT: "2" }, request));
    await assert.rejects(release(env, request, () => Buffer.from("changed")));
    assert.deepEqual(checked, ["", ""]);
});

test("dry run is read-only and existing ledger or schema markers block application", async () => {
    for (const marker of [null, "ledger", "markers", "guards", "guard_fn", "subjects", "proofs"]) {
        const paths = [];
        const task = migrate((path) => { paths.push(path); return [marker ? { ...before, [marker]: 1 } : before]; }, "fixture", !!marker, () => {});
        if (marker) await assert.rejects(task);
        else await task;
        assert.deepEqual(paths, ["/database/query/read-only"]);
    }
});

test("one apply only, with readback even if the reply is lost or the counts drift", async () => {
    for (const mode of ["ok", "timeout", "missing guard", "seat change"]) {
        const paths = [];
        const result = migrate((path, body) => {
            paths.push(path);
            if (paths.length === 1) return [before];
            if (paths.length === 2) {
                assert.deepEqual(body, { name: "nightly_gateway_sponsor_reservations", query: "fixture" });
                if (mode === "timeout") throw new Error("timeout");
                return {};
            }
            return [mode === "missing guard" ? { ...after, guards: 3 } : mode === "seat change" ? { ...after, discord_seats: 1 } : after];
        }, "fixture", true, () => {});
        if (mode === "ok") await result;
        else await assert.rejects(result);
        assert.deepEqual(paths, ["/database/query/read-only", "/database/migrations", "/database/query/read-only"]);
    }
});

test("deploy targets both gateways and retirement changes only its own setting", async () => {
    const calls = [];
    const exec = (...args) => calls.push(args.slice(1, 4).join(" "));
    const request = (path) => path ? { version: 1, verify_jwt: false, status: "ACTIVE" } : project;
    await release({ ...env, ACTION: "deploy" }, request, exec);
    await release({ ...env, ACTION: "retirement", RETIREMENT: "enabled" }, request, exec);
    await assert.rejects(release({ ...env, ACTION: "retirement", RETIREMENT: "other" }, request, exec));
    assert.deepEqual(calls, ["functions deploy nightly-gateway", "functions deploy nightly-gateway-v2",
        "secrets set NIGHTLY_SOFT_RETIREMENT=enabled"]);
});

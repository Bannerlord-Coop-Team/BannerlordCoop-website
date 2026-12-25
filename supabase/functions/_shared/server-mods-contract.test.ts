import assert from "node:assert/strict";
import test from "node:test";
import legacyMod from "../../../tests/fixtures/legacy-mod-dependency-v1.json" with { type: "json" };
import spacedMod from "../../../tests/fixtures/spaced-mod-id-v1.json" with { type: "json" };
import {
    MOD_UPLOAD_CHUNK_BYTES,
    MOD_UPLOAD_MAXIMUM_BYTES,
    MOD_UPLOAD_MAXIMUM_CHUNKS,
    isModMutationRoute,
    isOwnerModId,
    modChunkCount,
    modChunkLength,
    modRefusalFromErrorMessage,
    parseModChunkDigest,
    parseModChunkQuery,
    parseModChunkReceipt,
    parseModsRequest,
    parseModsResult,
    parseModsState,
    parseModUploadAccepted,
    parseModUploadSession,
    parseModUploadStatus,
} from "./server-mods-contract.ts";

const SERVER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "11111111-1111-4111-8111-111111111111";
const UPLOAD = "33333333-3333-4333-8333-333333333333";
const REVISION = "a".repeat(64);

/** Builds one API mod entry with optional overrides. */
function entry(overrides: Record<string, unknown> = {}) {
    return { id: "SomeMod", name: "Some Mod", version: "v1.2.0", enabled: true, pinned: false, required: false,
        sizeBytes: 1_234, sha256: "b".repeat(64), dependsOn: ["Native"], issues: ["stripped:0Harmony.dll"], ...overrides };
}

/** Returns an entry's runs-on fields that are present. */
function pick(mod: Record<string, unknown>) {
    return Object.fromEntries(["runsOn", "runsOnDefault", "runsOnLocked", "runsOnLockReason"].filter((key) => Object.hasOwn(mod, key)).map((key) => [key, mod[key]]));
}

/** Builds a minimal valid mod list. */
function state(mods: unknown[] = [entry()]) {
    return { revision: REVISION, restartRequired: false, mods: [
        entry({ id: "Native", name: "Native", version: "", pinned: true, sizeBytes: 0, sha256: null, dependsOn: [], issues: [] }),
        ...mods,
    ] };
}

test("accepts each route's exact body and rejects unknown fields and bad identities", () => {
    assert.deepEqual(parseModsRequest("list", { serverId: SERVER }), { route: "list", body: { serverId: SERVER } });
    assert.throws(() => parseModsRequest("list", { serverId: SERVER, actor: "someone" }));
    assert.throws(() => parseModsRequest("list", { serverId: "../../etc" }));
    const order = { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, mods: [{ id: "Native", enabled: true }, { id: "SomeMod", enabled: false }] };
    assert.deepEqual(parseModsRequest("load-order", order).body, order);
    assert.throws(() => parseModsRequest("load-order", { ...order, mods: [{ id: "a", enabled: true }, { id: "A", enabled: true }] }));
    assert.throws(() => parseModsRequest("load-order", { ...order, mods: [{ id: "a/b", enabled: true }] }));
    assert.throws(() => parseModsRequest("load-order", { ...order, expectedRevision: "A".repeat(64) }));
    assert.throws(() => parseModsRequest("load-order", { ...order, mods: Array.from({ length: 134 }, (_, index) => ({ id: `m${index}`, enabled: true })) }));
    const upload = { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, manifest: { id: "SomeMod", name: "Some Mod", version: "v1.2.0" }, totalBytes: 10, sha256: "C".repeat(64) };
    assert.equal((parseModsRequest("uploads", upload).body as { sha256: string }).sha256, "c".repeat(64));
    for (const invalid of [{ ...upload, totalBytes: 0 }, { ...upload, totalBytes: MOD_UPLOAD_MAXIMUM_BYTES + 1 }, { ...upload, sha256: "x" },
        { ...upload, manifest: { id: "SomeMod", name: " padded", version: "v1" } }, { ...upload, manifest: { id: "SomeMod", name: "Mod", version: "1 0" } },
        ...["XIIIc  Armory", " XIIIc", "XIIIc "].map((id) => ({ ...upload, manifest: { ...upload.manifest, id } }))]) {
        assert.throws(() => parseModsRequest("uploads", invalid));
    }
    assert.throws(() => parseModsRequest("complete", { requestId: REQUEST, uploadId: UPLOAD, expectedRevision: REVISION, serverId: SERVER }));
    assert.doesNotThrow(() => parseModsRequest("complete", { requestId: REQUEST, uploadId: UPLOAD, expectedRevision: REVISION }));
    assert.doesNotThrow(() => parseModsRequest("abandon", { requestId: REQUEST, serverId: SERVER, uploadId: UPLOAD }));
    assert.throws(() => parseModsRequest("abandon", { requestId: REQUEST, uploadId: UPLOAD }));
    assert.throws(() => parseModsRequest("abandon", { requestId: REQUEST, serverId: SERVER, uploadId: UPLOAD, actor: {} }));
    assert.doesNotThrow(() => parseModsRequest("status", { serverId: SERVER, uploadId: UPLOAD }));
    assert.doesNotThrow(() => parseModsRequest("delete", { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, modId: "SomeMod" }));
    assert.throws(() => parseModsRequest("delete", { requestId: "not-a-uuid", serverId: SERVER, expectedRevision: REVISION, modId: "SomeMod" }));
    assert.deepEqual(["list", "load-order", "uploads", "complete", "abandon", "status", "delete"].map((route) => isModMutationRoute(route as never)),
        [false, true, true, true, true, false, true]);
});

test("bounds chunk queries and digests and computes chunk geometry", () => {
    assert.deepEqual(parseModChunkQuery(UPLOAD, "12"), { uploadId: UPLOAD, index: 12 });
    for (const index of [String(MOD_UPLOAD_MAXIMUM_CHUNKS), "01", "-1", "1.0", "", undefined]) assert.throws(() => parseModChunkQuery(UPLOAD, index));
    assert.throws(() => parseModChunkQuery("upload", "0"));
    assert.equal(parseModChunkDigest("F".repeat(64)), "f".repeat(64));
    assert.throws(() => parseModChunkDigest("f".repeat(63)));
    assert.equal(modChunkCount(MOD_UPLOAD_CHUNK_BYTES + 1), 2);
    assert.equal(modChunkLength(MOD_UPLOAD_CHUNK_BYTES + 1, 0), MOD_UPLOAD_CHUNK_BYTES);
    assert.equal(modChunkLength(MOD_UPLOAD_CHUNK_BYTES + 1, 1), 1);
    assert.equal(modChunkLength(MOD_UPLOAD_CHUNK_BYTES + 1, 2), 0);
});

test("validates mod lists strictly", () => {
    assert.equal(parseModsState(state()).mods.length, 2);
    assert.throws(() => parseModsState({ ...state(), extra: true }));
    assert.throws(() => parseModsState(state([entry({ pinned: true, required: true })])));
    assert.throws(() => parseModsState(state([entry({ id: "native" })])));
    assert.throws(() => parseModsState(state([entry({ sha256: "B".repeat(64) })])));
    assert.throws(() => parseModsState(state([entry({ issues: ["<script>"] })])));
    assert.throws(() => parseModsState(state([entry({ name: "line\nbreak" })])));
    assert.throws(() => parseModsState({ ...state(), mods: [] }));
    assert.doesNotThrow(() => parseModsState(state([entry({ issues: ["image-module-not-loaded:StoryMode", "future-issue"] })])));
});

test("rejects malformed, reserved, duplicate and oversized server dependency lists", () => {
    for (const serverDependencies of ["One", [".."], ["Native"], ["One", "one"], Array.from({ length: 65 }, (_, i) => "Mod" + i)]) {
        assert.throws(() => parseModsState(state([entry({ serverDependencies })])));
    }
});

test("reads spaced module ids and spaced or legacy dependency ids in catalogs", () => {
    const { modId: id, dependencyId } = legacyMod;
    const catalog = state([entry({ id, dependsOn: [dependencyId, "Other Mod"] }), entry({ id: "XIIIc Armory" })]);
    assert.deepEqual(parseModsResult("list", catalog), catalog);
    assert.throws(() => parseModsState(state([entry({ id: dependencyId })])));
    for (const invalid of ["../path", " padded", "double  space", "name\twith tab"]) {
        assert.throws(() => parseModsState(state([entry({ dependsOn: [invalid] })])));
    }
});

test("preserves a spaced id through upload, load-order, delete and rejection responses", () => {
    const { id, name, version } = spacedMod;
    const manifest = { id, name, version };
    const body = { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, manifest, totalBytes: 10, sha256: "c".repeat(64) };
    assert.deepEqual(parseModsRequest("uploads", body).body, body);
    const order = { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, mods: [{ id, enabled: true }] };
    assert.deepEqual(parseModsRequest("load-order", order).body, order);
    assert.doesNotThrow(() => parseModsRequest("delete", { requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, modId: id }));
    assert.deepEqual(modRefusalFromErrorMessage(`Invalid order. Module: ${id}. Issue: missing-dependency:Other Mod.`),
        { modId: id, issue: "missing-dependency:Other Mod" });
    assert.equal(modRefusalFromErrorMessage("Invalid order. Module: Padded ."), null); // "Padded " fits MOD_ID_CHARACTERS, but isModId refuses the trailing space
});

test("reads optional movement capability independently of core ownership and runs-on fields", () => {
    for (const reorderable of [true, false]) {
        const parsed = parseModsState(state([entry({ reorderable })]));
        assert.equal(parsed.mods[1].reorderable, reorderable);
    }
    const original = { ...state(), mods: [entry({ id: "Native", name: "Native", version: "", pinned: true,
        sizeBytes: 0, sha256: null, reorderable: true, dependsOn: [], issues: [] })] };
    assert.equal(parseModsState(original).mods[0].pinned, true);
    assert.equal(parseModsState(original).mods[0].reorderable, true);
    assert.equal(Object.hasOwn(parseModsState(state()).mods[0], "reorderable"), false);
    for (const reorderable of ["true", 1, null]) assert.throws(() => parseModsState(state([entry({ reorderable })])));
});

test("accepts entries with the whole runs-on set or none of it, the lock reason exactly when locked", () => {
    const parsed = parseModsState(state()).mods[1];
    for (const key of ["runsOn", "runsOnDefault", "runsOnLocked", "runsOnLockReason"]) assert.equal(Object.hasOwn(parsed, key), false, key);
    const open = { runsOn: "players", runsOnDefault: "server", runsOnLocked: false };
    assert.deepEqual(pick(parseModsState(state([entry(open)])).mods[1]), open);
    const harmony = { runsOn: "players", runsOnDefault: "players", runsOnLocked: true, runsOnLockReason: "server-provided" };
    assert.deepEqual(pick(parseModsState(state([entry({ id: "Bannerlord.Harmony", ...harmony })])).mods[1]), harmony);
    // A reason a newer control plane adds is kept, so the website can show it as locked rather than reject the list.
    assert.equal(parseModsState(state([entry({ ...harmony, runsOnLockReason: "future-reason" })])).mods[1].runsOnLockReason, "future-reason");
    for (const invalid of [{ runsOn: "server" }, { runsOnLocked: false }, { runsOn: "server", runsOnLocked: false }, { runsOnDefault: "server" },
        { ...open, runsOn: "both" }, { ...open, runsOnDefault: null }, { ...open, runsOnLocked: "no" }, { ...open, runsOnLockReason: "core-module" },
        { ...harmony, runsOnLockReason: undefined }, { runsOn: "players", runsOnDefault: "players", runsOnLocked: true }, { ...harmony, runsOnLockReason: "Bad Reason" },
        { ...harmony, runsOnLockReason: 1 }, { ...open, runsOnReason: "x" }, { runsOnLockReason: "core-module" }]) {
        assert.throws(() => parseModsState(state([entry(invalid)])), Error, JSON.stringify(invalid));
    }
    assert.doesNotThrow(() => parseModsState(state([entry({ issues: ["no-server-submodule", "no-render-tag-removed", "headless-server-unsupported", "dedicated-server-tag-removed"] })])));
    const f17 = { runsOn: "players", runsOnDefault: "server", runsOnLocked: true, runsOnLockReason: "submodule-invalid" };
    for (const issue of ["submodule-class-missing:FamilyAppearanceEditor.SubModule+Inner", "submodule-dll-missing:My Mod.Core.dll", "submodule-dll-unreadable:Native.Interop.dll"]) {
        assert.doesNotThrow(() => parseModsState(state([entry({ ...f17, issues: [issue] })])), issue);
    }
});

test("accepts a load-order entry's runsOn only when it is a known value", () => {
    const order = (mods: unknown[]) => ({ requestId: REQUEST, serverId: SERVER, expectedRevision: REVISION, mods });
    const changed = order([{ id: "Native", enabled: true }, { id: "SomeMod", enabled: true, runsOn: "players" }]);
    assert.deepEqual(parseModsRequest("load-order", changed).body, changed);
    assert.equal(Object.hasOwn((parseModsRequest("load-order", order([{ id: "SomeMod", enabled: true }])).body as { mods: object[] }).mods[0], "runsOn"), false);
    for (const runsOn of ["both", "", null, true]) assert.throws(() => parseModsRequest("load-order", order([{ id: "SomeMod", enabled: true, runsOn }])));
    assert.throws(() => parseModsRequest("load-order", order([{ id: "SomeMod", enabled: true, runsOnLocked: false }])));
});

test("validates upload results against the request that produced them", () => {
    const session = { uploadId: UPLOAD, chunkBytes: MOD_UPLOAD_CHUNK_BYTES, chunkCount: 2, expiresAt: "2026-10-19T12:00:00.000Z", replaces: false };
    assert.deepEqual(parseModUploadSession(session, MOD_UPLOAD_CHUNK_BYTES + 5), session);
    assert.throws(() => parseModUploadSession(session, 5));
    assert.throws(() => parseModUploadSession({ ...session, chunkBytes: 1_024 }));
    assert.deepEqual(parseModChunkReceipt({ receivedChunks: 1, receivedBytes: 5 }), { receivedChunks: 1, receivedBytes: 5 });
    assert.throws(() => parseModChunkReceipt({ receivedChunks: MOD_UPLOAD_MAXIMUM_CHUNKS + 1, receivedBytes: 5 }));
    assert.deepEqual(parseModUploadAccepted({ uploadId: UPLOAD, status: "validating" }, UPLOAD), { uploadId: UPLOAD, status: "validating" });
    assert.throws(() => parseModUploadAccepted({ uploadId: UPLOAD, status: "receiving" }));
    assert.throws(() => parseModUploadAccepted({ uploadId: REQUEST, status: "validating" }, UPLOAD));
    assert.deepEqual(parseModUploadStatus({ uploadId: UPLOAD, status: "rejected", error: "mod_archive_invalid" }), { uploadId: UPLOAD, status: "rejected", error: "mod_archive_invalid" });
    assert.equal(parseModUploadStatus({ uploadId: UPLOAD, status: "installed", state: state() }).status, "installed");
    assert.deepEqual(parseModUploadStatus({ uploadId: UPLOAD, status: "quarantined" }), { uploadId: UPLOAD, status: "quarantined" });
    assert.throws(() => parseModUploadStatus({ uploadId: UPLOAD, status: "installed" }));
    assert.throws(() => parseModUploadStatus({ uploadId: UPLOAD, status: "failed", error: "x" }));
    const request = parseModsRequest("status", { serverId: SERVER, uploadId: UPLOAD });
    assert.throws(() => parseModsResult("status", { uploadId: REQUEST, status: "failed" }, request));
});

test("recognizes reserved ids and reads the module named in typed error messages", () => {
    for (const id of ["Native", "coop", "CoopNightly", "DedicatedServer.Linux", "dedicatedserver.Other", "..", "StoryMode"]) assert.equal(isOwnerModId(id), false);
    assert.equal(isOwnerModId("Bannerlord.ButterLib"), true);
    assert.deepEqual(modRefusalFromErrorMessage("The requested module order is invalid. Module: Bannerlord.Harmony."), { modId: "Bannerlord.Harmony", issue: null });
    assert.equal(modRefusalFromErrorMessage("The requested module order is invalid."), null);
    assert.deepEqual(modRefusalFromErrorMessage("The requested module order is invalid. Module: FamilyAppearanceEditor. Issue: submodule-class-missing:FamilyAppearanceEditor.SubModule."),
        { modId: "FamilyAppearanceEditor", issue: "submodule-class-missing:FamilyAppearanceEditor.SubModule" });
    assert.deepEqual(modRefusalFromErrorMessage("The requested module order is invalid. Module: Fae. Issue: submodule-dll-missing:Fae Core.dll."), { modId: "Fae", issue: "submodule-dll-missing:Fae Core.dll" });
    assert.equal(modRefusalFromErrorMessage("The requested module order is invalid. Module: Some.Mod. Issue: <script>."), null);
    assert.equal(modRefusalFromErrorMessage("Invalid. Module: ../etc."), null);
});

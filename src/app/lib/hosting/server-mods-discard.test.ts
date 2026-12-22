import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { MOD_UPLOAD_CHUNK_BYTES, type ModsRequest } from "../../../../supabase/functions/_shared/server-mods-contract";
import { browserModResumeStore, createPreparedModArchiveWriter } from "./server-mod-upload-cache";
import { createServerModCatalog, type ServerModsCallResult, type ServerModsTransport } from "./server-mods-client";
import { webSha256 } from "./server-mods-transport";
import type { PendingServerModUpload } from "./server-mods";

Object.assign(globalThis, { indexedDB: new IDBFactory(), IDBKeyRange });
const revision = "a".repeat(64);
const state = { revision, restartRequired: true, mods: [] };
const session = () => ({ uploadId: randomUUID(), chunkBytes: MOD_UPLOAD_CHUNK_BYTES, chunkCount: 1, expiresAt: "2026-10-19T13:00:00.000Z", replaces: false });

async function prepare(id = "FirstMod") {
    const writer = createPreparedModArchiveWriter();
    await writer.append(new Uint8Array([1, 2, 3]));
    return writer.finish({ manifest: { id, name: id, version: "v1" }, fileCount: 1, uncompressedBytes: 3 });
}

async function savedUpload(overrides: Partial<PendingServerModUpload> = {}) {
    const pending = { serverId: randomUUID(), archive: await prepare(), expectedRevision: revision,
        createRequestId: randomUUID(), completeRequestId: randomUUID(), session: session(), ...overrides };
    await browserModResumeStore.save(pending);
    return pending;
}

function browser(send: ServerModsTransport["send"], putChunk: ServerModsTransport["putChunk"] = async () => assert.fail("unexpected chunk")) {
    return createServerModCatalog({ transport: { send, putChunk }, resumeStore: browserModResumeStore, sha256: webSha256,
        now: () => 0, sleep: async () => {}, randomUUID });
}

test("cancels a stalled chunk, ignores its late reply and installs another mod without clearing site data", async () => {
    const serverId = randomUUID();
    const requests: ModsRequest[] = [];
    const first = session(), second = session();
    const entered = Promise.withResolvers<AbortSignal>();
    const late = Promise.withResolvers<Awaited<ReturnType<ServerModsTransport["putChunk"]>>>();
    const catalog = browser(async (_, request) => {
        requests.push(request);
        switch (request.route) {
            case "uploads": return { ok: true, result: request.body.manifest.id === "FirstMod" ? first : second };
            case "abandon": return { ok: true, result: { uploadId: first.uploadId, status: "failed" } };
            case "complete": return { ok: true, result: { uploadId: second.uploadId, status: "validating" } };
            case "status": return { ok: true, result: { uploadId: second.uploadId, status: "installed", state } };
            default: return assert.fail("unexpected route");
        }
    }, async (_, chunk, options) => {
        if (chunk.uploadId === first.uploadId) { entered.resolve(options.signal!); return late.promise; }
        return { ok: true, result: { receivedChunks: 1, receivedBytes: 3 } };
    });
    const archive = await prepare();
    const progress: number[] = [];
    const old = catalog.uploadServerMod(serverId, revision, archive, value => progress.push(value.sentBytes));
    const signal = await entered.promise;
    const pending = await catalog.pendingServerModUpload!(serverId);
    assert.equal(await catalog.discardServerModUpload!(serverId, pending!), "discarded");
    assert.equal(signal.aborted, true);
    assert.equal(await browserModResumeStore.get(serverId), null);
    await assert.rejects(archive.source!.read(0, 1), { code: "browser_storage_unavailable" });
    assert.deepEqual(await catalog.uploadServerMod(serverId, revision, await prepare("SecondMod")), state);
    late.resolve({ ok: true, result: { receivedChunks: 1, receivedBytes: 3 } });
    await assert.rejects(old, { code: "upload_paused" });
    assert.deepEqual(progress, [0, 0]);
    assert.deepEqual(requests.map(r => r.route), ["uploads", "abandon", "uploads", "complete", "status"]);
    assert.equal(requests[1].route === "abandon" && requests[1].body.uploadId, first.uploadId);
    assert.equal(await catalog.pendingServerModUpload!(serverId), null);
});

for (const code of ["upload_expired", "upload_not_found", "network_unavailable", "no_session"]) {
    test(`discard after reload clears IndexedDB and is repeatable for ${code}`, async () => {
        const pending = await savedUpload(code === "no_session" ? { session: undefined } : {});
        const requests: ModsRequest[] = [];
        const catalog = browser(async (_, request) => {
            requests.push(request);
            return { ok: false, error: { code, retryable: code === "network_unavailable", modId: null } };
        });
        const restored = await catalog.pendingServerModUpload!(pending.serverId);
        assert.equal(restored?.archive.source?.id, pending.archive.source!.id);
        const [first, second] = await Promise.all([catalog.discardServerModUpload!(pending.serverId), catalog.discardServerModUpload!(pending.serverId)]);
        assert.equal(first, code === "network_unavailable" ? "local" : "discarded");
        assert.equal(second, first);
        await catalog.discardServerModUpload!(pending.serverId);
        assert.equal(requests.length, pending.session ? 1 : 0);
        if (pending.session) {
            assert.equal(requests[0].route, "abandon");
            assert.equal(requests[0].body.serverId, pending.serverId);
            assert.equal(requests[0].body.uploadId, pending.session.uploadId);
        }
        assert.equal(await browserModResumeStore.get(pending.serverId), null);
        await assert.rejects(pending.archive.source!.read(0, 1), { code: "browser_storage_unavailable" });
    });
}

test("abandons a session returned after discard without recreating the local record", async () => {
    const serverId = randomUUID();
    const late = Promise.withResolvers<ServerModsCallResult<unknown>>();
    const started = Promise.withResolvers<void>();
    const requests: ModsRequest[] = [];
    const created = session();
    const catalog = browser(async (_, request) => {
        requests.push(request);
        if (request.route === "uploads") { started.resolve(); return late.promise; }
        return { ok: true, result: { uploadId: created.uploadId, status: "failed" } };
    });
    const upload = catalog.uploadServerMod(serverId, revision, await prepare());
    await started.promise;
    await catalog.discardServerModUpload!(serverId);
    late.resolve({ ok: true, result: created });
    await assert.rejects(upload, { code: "upload_paused" });
    assert.deepEqual(requests.map(r => r.route), ["uploads", "abandon"]);
    assert.equal(await catalog.pendingServerModUpload!(serverId), null);
});

for (const status of ["validating", "installing", "installed"]) {
    test(`preserves a racing ${status} result and checks status without sending another cancellation`, async () => {
        const { serverId, session: current } = await savedUpload();
        const requests: string[] = [];
        const catalog = browser(async (_, request) => {
            requests.push(request.route);
            return { ok: true, result: request.route === "abandon" ? { uploadId: current!.uploadId, status }
                : { uploadId: current!.uploadId, status: "installed", state } };
        });
        assert.equal(await catalog.discardServerModUpload!(serverId), "verify");
        assert.equal((await browserModResumeStore.get(serverId))?.completionStarted, true);
        assert.equal(await catalog.discardServerModUpload!(serverId), "verify");
        assert.deepEqual(await catalog.resumeServerModUpload!(serverId), state);
        assert.deepEqual(requests, ["abandon", "status"]);
        assert.equal(await browserModResumeStore.get(serverId), null);
    });
}

test("another tab starting completion prevents both local and server discard", async () => {
    const saved = await savedUpload();
    const calls: string[] = [];
    const catalog = browser(async (_, request) => {
        calls.push(request.route);
        return { ok: true, result: { uploadId: saved.session!.uploadId, status: "installed", state } };
    });
    const stale = await catalog.pendingServerModUpload!(saved.serverId);
    await browserModResumeStore.save({ ...saved, completionStarted: true });
    assert.equal(await catalog.discardServerModUpload!(saved.serverId, stale!), "verify");
    assert.equal((await browserModResumeStore.get(saved.serverId))?.completionStarted, true);
    assert.deepEqual(calls, []);
    assert.deepEqual(await catalog.resumeServerModUpload!(saved.serverId), state);
});

test("discard during retry backoff prevents another chunk attempt and completion", async () => {
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const serverId = randomUUID();
    const created = session();
    const requests: string[] = [];
    let chunks = 0;
    const catalog = createServerModCatalog({
        transport: {
            async send(_, request) {
                requests.push(request.route);
                return { ok: true, result: request.route === "uploads" ? created : { uploadId: created.uploadId, status: "failed" } };
            },
            async putChunk() {
                chunks++;
                return { ok: false, error: { code: "network_unavailable", retryable: true, modId: null } };
            },
        },
        randomUUID, sha256: webSha256, now: Date.now, resumeStore: browserModResumeStore,
        sleep: () => { entered.resolve(); return release.promise; },
    });
    const upload = catalog.uploadServerMod(serverId, revision, await prepare());
    await entered.promise;
    await catalog.discardServerModUpload!(serverId);
    release.resolve();
    await assert.rejects(upload, { code: "upload_paused" });
    assert.equal(chunks, 1);
    assert.deepEqual(requests, ["uploads", "abandon"]);
    assert.equal(await catalog.pendingServerModUpload!(serverId), null);
});

test("a stale tab cannot delete a replacement or restore discarded metadata", async () => {
    const old = await savedUpload();
    await browserModResumeStore.clear(old.serverId, old.archive.source!.id, true);
    const replacement = await savedUpload({ serverId: old.serverId });
    await browserModResumeStore.clear(old.serverId, old.archive.source!.id, true);
    await assert.rejects(browserModResumeStore.save(old), { code: "browser_storage_unavailable" });
    assert.equal((await browserModResumeStore.get(old.serverId))?.session?.uploadId, replacement.session?.uploadId);
    await browserModResumeStore.clear(old.serverId);
});

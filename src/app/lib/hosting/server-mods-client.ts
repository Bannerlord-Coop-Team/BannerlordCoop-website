import {
    MOD_UPLOAD_ACTIVE_STATUSES,
    MOD_UPLOAD_CHUNK_BYTES,
    modChunkCount,
    modChunkLength,
    type ModChunkReceipt,
    type ModsRequest,
    type ModUploadSession,
    type ModUploadStatus,
} from "../../../../supabase/functions/_shared/server-mods-contract";
import { readServerModArchive, serverModArchiveSize, ServerModsError, type ModUploadDiscardResult, type PendingServerModUpload, type ServerModArchive, type ServerModCatalog, type ServerModResumeStore, type ServerModsState, type ServerModUploadProgress } from "./server-mods";

// The API-backed ServerModCatalog. It follows the website transport contract's retry rules: identical
// resends under the same requestId (or the same chunk index and digest), backoff on retryable failures
// for at least two minutes, one session refresh after a 401, gentle status polling, and `list` as the
// authority whenever an outcome is unknown.

/** A browser-facing failure from the website's mods routes; `issue` is the control plane's reason for a refused runs-on switch. */
export type ServerModsCallFailure = { code: string; retryable: boolean; modId: string | null; issue?: string };
export type ServerModsCallResult<T> = { ok: true; result: T } | { ok: false; error: ServerModsCallFailure };

/** Sends one mods call to the website's routes; `refreshSession` asks the route to refresh the session first. */
export interface ServerModsTransport {
    send(serverId: string, request: ModsRequest, options: { refreshSession: boolean }): Promise<ServerModsCallResult<unknown>>;
    putChunk(serverId: string, chunk: { uploadId: string; index: number; sha256: string; bytes: Uint8Array<ArrayBuffer> }, options: { refreshSession: boolean; signal?: AbortSignal }): Promise<ServerModsCallResult<ModChunkReceipt>>;
}

export type ServerModCatalogDependencies = {
    transport: ServerModsTransport;
    sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
    randomUUID(): string;
    sleep(milliseconds: number): Promise<void>;
    now(): number;
    resumeStore?: ServerModResumeStore;
};

/** Mutations, chunks and reconciling reads retry for at least two minutes, covering a deployment restart. */
export const MODS_RETRY_WINDOW_MILLISECONDS = 150_000;
/** A plain list read gives up sooner; the panel offers its own retry. */
export const MODS_READ_RETRY_WINDOW_MILLISECONDS = 20_000;
/** Covers a thirty-minute dispatch, its one replay and a final authoritative list. */
export const MOD_INSTALL_SETTLE_MILLISECONDS = 65 * 60_000;
/**
 * Chunks overlap only while each is acknowledged this soon after the one before it. The control plane relays one chunk of an
 * upload at a time, and the Edge Function waits 120 s for a chunk, which then includes the relay ahead of it.
 */
export const MOD_CHUNK_OVERLAP_MILLISECONDS = 45_000;
const RETRY_DELAYS_MILLISECONDS = [1_000, 2_000, 4_000, 8_000, 15_000];
const FIRST_STATUS_POLL_MILLISECONDS = 2_000;
const MAXIMUM_STATUS_POLL_MILLISECONDS = 10_000;
const ACTIVE_STATUSES: ReadonlySet<string> = new Set(MOD_UPLOAD_ACTIVE_STATUSES);

/** The Edge Function, website and browser each report a timeout as an unavailable service. */
function retryWithoutOverlap(error: unknown) {
    return error instanceof ServerModsError && (error.code === "mod_host_storage_low" ||
        (error.retryable && ["control_plane_unavailable", "server_api_unavailable", "network_unavailable"].includes(error.code)));
}

/** Builds the catalog over an injected transport, hashing, ids and time. */
export function createServerModCatalog(dependencies: ServerModCatalogDependencies): ServerModCatalog {
    const { transport, sleep, now, randomUUID } = dependencies;
    const pendingUploads = new Map<string, PendingServerModUpload>();
    const transfers = new WeakMap<PendingServerModUpload, AbortController>();
    const discards = new Map<string, Promise<ModUploadDiscardResult>>();

    function checkPaused(signal?: AbortSignal) {
        if (signal?.aborted) throw new ServerModsError("upload_paused");
    }

    async function pendingUpload(serverId: string): Promise<PendingServerModUpload | null> {
        const pending = pendingUploads.get(serverId);
        if (pending) return pending;
        try {
            const stored = await dependencies.resumeStore?.get(serverId);
            if (stored && !pendingUploads.has(serverId)) pendingUploads.set(serverId, stored);
            return pendingUploads.get(serverId) ?? null;
        } catch {
            // Persistent resume is optional; a small in-memory archive must not require browser storage.
            return null;
        }
    }

    async function remember(upload: PendingServerModUpload) {
        pendingUploads.set(upload.serverId, upload);
        await dependencies.resumeStore?.save(upload);
    }

    async function clear(stored: PendingServerModUpload, discard = false) {
        const { serverId, archive } = stored;
        if (pendingUploads.get(serverId) !== stored) return;
        pendingUploads.delete(serverId);
        const clearing = dependencies.resumeStore?.clear(serverId, archive.source?.id ?? null, discard);
        if (discard) await clearing;
        else await clearing?.catch(() => undefined);
    }

    async function abandon(serverId: string, uploadId: string) {
        try {
            const { status } = await route<{ status: string }>(serverId, { route: "abandon", body: { serverId, uploadId, requestId: randomUUID() } }, 0);
            return status === "failed" || status === "expired" ? "discarded" : "verify";
        } catch (error) {
            return error instanceof ServerModsError && ["upload_expired", "upload_not_found"].includes(error.code) ? "discarded" : "local";
        }
    }

    function discardServerModUpload(serverId: string, expected?: PendingServerModUpload) {
        const existing = discards.get(serverId);
        if (existing) return existing;
        const action = discard(serverId, expected).finally(() => discards.delete(serverId));
        discards.set(serverId, action);
        return action;
    }

    async function discard(serverId: string, expected?: PendingServerModUpload): Promise<ModUploadDiscardResult> {
        const pending = pendingUploads.get(serverId) ?? await pendingUpload(serverId);
        if (!pending || (expected && expected !== pending)) return "discarded";
        if (pending.completionStarted) return "verify";
        transfers.get(pending)?.abort();
        // A second tab may have started completion since this panel was opened.
        if (pending.archive.source) {
            const saved = await dependencies.resumeStore?.get(serverId).catch(() => null);
            if (saved?.archive.source?.id === pending.archive.source.id && saved.completionStarted) {
                pendingUploads.set(serverId, saved);
                return "verify";
            }
        }
        const result = pending.session ? await abandon(serverId, pending.session.uploadId) : "discarded";
        if (pendingUploads.get(serverId) !== pending) return result;
        if (result === "verify") {
            // Completion won the race. Preserve the archive until status confirms the outcome.
            pending.completionStarted = true;
            await remember(pending);
        } else await clear(pending, true);
        return result;
    }

    /** Sends until success, a refusal, or the retry window ends; a 401 refreshes the session and retries once. */
    async function call<T>(send: (refreshSession: boolean) => Promise<ServerModsCallResult<T>>, windowMilliseconds: number, signal?: AbortSignal): Promise<T> {
        const started = now();
        let refreshed = false;
        let refreshNext = false;
        for (let attempt = 0; ; attempt += 1) {
            checkPaused(signal);
            const outcome = await send(refreshNext);
            checkPaused(signal);
            refreshNext = false;
            if (outcome.ok) return outcome.result;
            const { code, retryable, modId, issue } = outcome.error;
            if (code === "unauthenticated" && !refreshed) {
                refreshed = refreshNext = true;
                continue;
            }
            if (!retryable || now() - started >= windowMilliseconds) throw new ServerModsError(code, retryable, modId, issue ?? null);
            await sleep(RETRY_DELAYS_MILLISECONDS[Math.min(attempt, RETRY_DELAYS_MILLISECONDS.length - 1)]);
        }
    }

    /** Sends one JSON route with the given retry window. */
    function route<T>(serverId: string, request: ModsRequest, windowMilliseconds = MODS_RETRY_WINDOW_MILLISECONDS, cancel?: AbortSignal): Promise<T> {
        return call(async refreshSession => {
            const reply = await transport.send(serverId, request, { refreshSession });
            // A create already on the wire may give us its session only after local discard.
            if (cancel?.aborted && request.route === "uploads" && reply.ok) {
                void abandon(serverId, (reply.result as ModUploadSession).uploadId);
            }
            return reply;
        }, windowMilliseconds, cancel) as Promise<T>;
    }

    /** Lists the installed mods; `reconcile` uses the full window because an unknown outcome depends on it. */
    function list(serverId: string, reconcile = false): Promise<ServerModsState> {
        return route(serverId, { route: "list", body: { serverId } }, reconcile ? MODS_RETRY_WINDOW_MILLISECONDS : MODS_READ_RETRY_WINDOW_MILLISECONDS);
    }

    /**
     * Sends every chunk in order, resending the same index and digest after a retryable failure. After a chunk that
     * went through quickly the next two overlap, so one uploads while the control plane still relays the other.
     */
    async function sendChunks(pending: PendingServerModUpload, session: ModUploadSession, report: (progress: ServerModUploadProgress) => void, received: ReadonlySet<number>, signal: AbortSignal) {
        const { serverId, archive } = pending;
        const totalBytes = serverModArchiveSize(archive);
        const indices = Array.from({ length: session.chunkCount }, (_, index) => index).filter(index => !received.has(index));
        const failed = new AbortController();
        const stopped = AbortSignal.any([signal, failed.signal]);
        const inFlight = new Map<number, Promise<number>>();
        const retryAlone: Array<() => Promise<void>> = [];
        let sentBytes = [...received].reduce((sum, index) => sum + modChunkLength(totalBytes, index), 0);
        let overlap = false;
        let acknowledgedAt = now();

        async function acknowledge(length: number) {
            sentBytes += length;
            pending.sentBytes = sentBytes;
            await remember(pending);
            checkPaused(stopped);
            report({ phase: "uploading", sentBytes: pending.sentBytes, totalBytes });
        }

        async function sendChunk(index: number, overlapped: boolean) {
            const bytes = await readServerModArchive(archive, index * MOD_UPLOAD_CHUNK_BYTES, modChunkLength(totalBytes, index));
            const sha256 = await dependencies.sha256(bytes);
            let sends = 0;
            const send = (refreshSession: boolean) => {
                sends += 1;
                return transport.putChunk(serverId, { uploadId: session.uploadId, index, sha256, bytes }, { refreshSession, signal: stopped });
            };
            try {
                await call(send, MODS_RETRY_WINDOW_MILLISECONDS, stopped);
            } catch (error) {
                if (!overlapped || !retryWithoutOverlap(error)) throw error;
                // A relay ahead of us can spend our timeout or temporarily count against free space twice.
                retryAlone.push(async () => {
                    await call(send, 0, stopped);
                    await acknowledge(bytes.byteLength);
                });
                return;
            }
            overlap = sends === 1 && now() - acknowledgedAt <= MOD_CHUNK_OVERLAP_MILLISECONDS;
            acknowledgedAt = now();
            await acknowledge(bytes.byteLength);
        }

        report({ phase: "uploading", sentBytes, totalBytes });
        let next = 0;
        try {
            while (retryAlone.length === 0 && (next < indices.length || inFlight.size > 0)) {
                checkPaused(signal);
                if (next < indices.length && inFlight.size < (overlap ? 2 : 1)) {
                    const index = indices[next++];
                    const overlapped = inFlight.size > 0 || (overlap && next < indices.length);
                    inFlight.set(index, sendChunk(index, overlapped).then(() => index));
                } else inFlight.delete(await Promise.race(inFlight.values()));
            }
            await Promise.all(inFlight.values());
        } catch (error) {
            failed.abort();
            throw error;
        }
        while (retryAlone.length > 0) await retryAlone.shift()!();
        for (; next < indices.length; next += 1) {
            checkPaused(signal);
            await sendChunk(indices[next], false);
        }
    }

    /** Polls `status` no faster than every two seconds until terminal, reconciling unknown outcomes through `list`. */
    async function settle(serverId: string, uploadId: string, archive: ServerModArchive, sha256: string): Promise<ServerModsState> {
        const deadline = now() + MOD_INSTALL_SETTLE_MILLISECONDS;
        let delay = FIRST_STATUS_POLL_MILLISECONDS;
        for (;;) {
            await sleep(delay);
            delay = Math.min(Math.round(delay * 1.5), MAXIMUM_STATUS_POLL_MILLISECONDS);
            let status: ModUploadStatus;
            try {
                status = await route<ModUploadStatus>(serverId, { route: "status", body: { serverId, uploadId } }, 0);
            } catch (error) {
                if (error instanceof ServerModsError && error.retryable && now() < deadline) continue;
                return reconcile(serverId, archive, sha256);
            }
            if (status.status === "installed" && "state" in status) return status.state;
            if (status.status === "rejected" && "error" in status) throw new ServerModsError("upload_rejected", false, archive.manifest.id, status.error);
            if (status.status === "failed") throw new ServerModsError("upload_failed", false, archive.manifest.id);
            if (status.status === "expired") throw new ServerModsError("upload_expired", false, archive.manifest.id);
            if (ACTIVE_STATUSES.has(status.status) && now() < deadline) continue;
            // `unconfirmed`, an unknown status, or an install that outlived the settle window.
            return reconcile(serverId, archive, sha256);
        }
    }

    /** Treats `list` as authoritative: installed exactly when the id is present with the uploaded archive's digest. */
    async function reconcile(serverId: string, archive: ServerModArchive, sha256: string): Promise<ServerModsState> {
        let state: ServerModsState;
        try {
            state = await list(serverId, true);
        } catch (error) {
            // A refused read cannot establish whether an earlier completion installed the mod.
            if (error instanceof ServerModsError && error.code === "server_suspended") {
                throw new ServerModsError("upload_status_unavailable", false, archive.manifest.id);
            }
            throw error;
        }
        if (state.mods.some(mod => mod.id === archive.manifest.id && mod.sha256 === sha256)) return state;
        throw new ServerModsError("upload_unconfirmed", false, archive.manifest.id);
    }

    async function performUpload(serverId: string, expectedRevision: string, archive: ServerModArchive, onProgress: (progress: ServerModUploadProgress) => void, options: { signal?: AbortSignal }): Promise<ServerModsState> {
        checkPaused(options.signal);
        const totalBytes = serverModArchiveSize(archive);
        const sha256 = archive.source?.sha256 ?? await dependencies.sha256(archive.bytes);
        const pending = await pendingUpload(serverId);
        if (discards.has(serverId) || (pending && pending.archive !== archive && (!pending.archive.source || pending.archive.source.id !== archive.source?.id))) {
            throw new ServerModsError("upload_busy");
        }
        const stored: PendingServerModUpload = pending ?? { serverId, archive, expectedRevision, createRequestId: randomUUID(), completeRequestId: randomUUID() };
        const cancel = new AbortController();
        transfers.set(stored, cancel);
        if (!pending) await remember(stored);
        checkPaused(cancel.signal);
        const signal = options.signal ? AbortSignal.any([cancel.signal, options.signal]) : cancel.signal;
        onProgress({ phase: stored.completionStarted ? "verifying" : "creating", sentBytes: stored.sentBytes ?? 0, totalBytes });
        let received: ReadonlySet<number> = new Set();
        const previousSession = stored.session;
        if (previousSession) {
            let status: ModUploadStatus | undefined;
            try {
                status = await route<ModUploadStatus>(serverId, { route: "status", body: { serverId, uploadId: previousSession.uploadId, includeReceivedChunks: true } }, MODS_RETRY_WINDOW_MILLISECONDS, cancel.signal)
                    .catch((error: unknown) => {
                        if (!(error instanceof ServerModsError) || error.code !== "invalid_request") throw error;
                        return route<ModUploadStatus>(serverId, { route: "status", body: { serverId, uploadId: previousSession.uploadId } }, MODS_RETRY_WINDOW_MILLISECONDS, cancel.signal);
                    });
            } catch (error) {
                if (!(error instanceof ServerModsError) || error.code !== "upload_not_found") throw error;
                if (stored.completionStarted) {
                    const state = await reconcile(serverId, archive, sha256);
                    await clear(stored);
                    return state;
                }
                // No completion was sent: a forgotten session cannot install. Reuse the cached archive for a new attempt.
                stored.session = undefined;
                stored.createRequestId = randomUUID();
                stored.completeRequestId = randomUUID();
                await remember(stored);
            }
            if (status !== undefined) {
                if (status.status === "installed" && "state" in status) { await clear(stored); return status.state; }
                if (status.status === "rejected" && "error" in status) { await clear(stored); throw new ServerModsError("upload_rejected", false, archive.manifest.id, status.error); }
                if (status.status === "expired" || status.status === "failed") { await clear(stored); throw new ServerModsError(`upload_${status.status}`, false, archive.manifest.id); }
                if (status.status !== "receiving") {
                    stored.completionStarted = true;
                    onProgress({ phase: "verifying", sentBytes: totalBytes, totalBytes });
                    await remember(stored);
                    const state = await settle(serverId, previousSession.uploadId, archive, sha256);
                    await clear(stored);
                    return state;
                }
                const indices = "receivedIndices" in status ? status.receivedIndices : undefined;
                if (indices?.some(index => index >= previousSession.chunkCount)) throw new ServerModsError("invalid_response", true);
                received = new Set(indices ?? []);
            }
        }
        if (!stored.session) {
            const body = {
                requestId: stored.createRequestId, serverId, expectedRevision: stored.expectedRevision, manifest: archive.manifest,
                totalBytes, uncompressedBytes: archive.uncompressedBytes, sha256,
            };
            try {
                stored.session = await route<ModUploadSession>(serverId, { route: "uploads", body }, MODS_RETRY_WINDOW_MILLISECONDS, cancel.signal);
            } catch (error) {
                if (!(error instanceof ServerModsError) || error.code !== "invalid_request") throw error;
                // Reader-first website rollout: an older CP refuses the optional size hint before admission.
                const { uncompressedBytes: sizeHint, ...legacyBody } = body;
                void sizeHint;
                stored.session = await route<ModUploadSession>(serverId, { route: "uploads", body: legacyBody }, MODS_RETRY_WINDOW_MILLISECONDS, cancel.signal);
            }
            checkPaused(cancel.signal);
            await remember(stored);
        }
        checkPaused(signal);
        const session = stored.session;
        if (session.chunkCount !== modChunkCount(totalBytes)) throw new ServerModsError("invalid_response", false);
        await sendChunks(stored, session, onProgress, received, signal);
        checkPaused(signal);
        stored.completionStarted = true;
        onProgress({ phase: "installing", sentBytes: totalBytes, totalBytes });
        await remember(stored);
        try {
            await route(serverId, { route: "complete", body: { requestId: stored.completeRequestId, uploadId: session.uploadId, expectedRevision: stored.expectedRevision } });
        } catch (error) {
            if (!(error instanceof ServerModsError) || !(error.retryable || error.code === "upload_not_found")) throw error;
            onProgress({ phase: "verifying", sentBytes: totalBytes, totalBytes });
            const state = await reconcile(serverId, archive, sha256);
            await clear(stored);
            return state;
        }
        onProgress({ phase: "verifying", sentBytes: totalBytes, totalBytes });
        const state = await settle(serverId, session.uploadId, archive, sha256);
        await clear(stored);
        return state;
    }

    async function uploadServerMod(serverId: string, expectedRevision: string, archive: ServerModArchive, onProgress: (progress: ServerModUploadProgress) => void = () => {}, options: { signal?: AbortSignal } = {}) {
        try {
            return await performUpload(serverId, expectedRevision, archive, onProgress, options);
        } catch (error) {
            const pending = pendingUploads.get(serverId);
            if (pending?.archive === archive && error instanceof ServerModsError) {
                // A refused admission has no server session or acknowledged bytes to resume.
                const refused = error.code === "mod_host_storage_low" && !pending.session;
                if (refused || ["upload_rejected", "upload_failed", "upload_expired", "revision_conflict", "request_conflict", "upload_chunk_conflict", "invalid_request", "mod_storage_quota_exceeded"].includes(error.code)) await clear(pending);
            }
            throw error;
        }
    }

    return {
        listServerMods: serverId => list(serverId),
        saveServerModOrder: (serverId, expectedRevision, order) =>
            route(serverId, { route: "load-order", body: { requestId: randomUUID(), serverId, expectedRevision, mods: order } }),
        deleteServerMod: (serverId, expectedRevision, modId) =>
            route(serverId, { route: "delete", body: { requestId: randomUUID(), serverId, expectedRevision, modId } }),
        uploadServerMod,
        discardServerModUpload,
        pendingServerModUpload: pendingUpload,
        async resumeServerModUpload(serverId, onProgress, options) {
            const pending = await pendingUpload(serverId);
            if (pending === null) throw new ServerModsError("upload_not_found");
            return uploadServerMod(serverId, pending.expectedRevision, pending.archive, onProgress, options);
        },
    };
}

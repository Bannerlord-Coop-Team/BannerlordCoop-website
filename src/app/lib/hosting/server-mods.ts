import type { ModEntry, ModOrderEntry, ModRunsOn, ModsState, ModUploadManifest } from "../../../../supabase/functions/_shared/server-mods-contract";
import { WAR_SAILS_MODULE } from "./war-sails";

// The Mods tab's domain: installed mods as the control plane lists them, the catalog the panel depends
// on (the API-backed catalog implements it; panel tests use an in-memory one), and pure load-order edits.

/** One installed module. `pinned`: image-owned core; `required`: Coop. `reorderable` controls movement when supplied. */
export type ServerMod = ModEntry;
/** The installed list, its revision for stale-edit protection, and whether a restart would change the running game. */
export type ServerModsState = ModsState;
export type ServerModOrderEntry = ModOrderEntry;
export type ServerModRunsOn = ModRunsOn;

// Runs-on policy (defaults, locks and their reasons) comes from the control plane's entries (contract C3); the
// website keeps no list of mod ids and infers no lock reason.

/** A zipped module folder ready to upload, with the identity read from its `SubModule.xml`. */
export type ServerModArchive = {
    manifest: ModUploadManifest;
    /** Small in-memory fixtures; empty when the production archive has a browser-backed source. */
    bytes: Uint8Array<ArrayBuffer>;
    source?: ServerModArchiveSource;
    fileCount: number;
    uncompressedBytes: number;
};

/** A prepared archive kept in browser storage, read one bounded upload part at a time. */
export interface ServerModArchiveSource {
    readonly id: string;
    readonly sizeBytes: number;
    readonly sha256: string;
    read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

export function serverModArchiveSize(archive: ServerModArchive): number {
    return archive.source?.sizeBytes ?? archive.bytes.byteLength;
}

export function readServerModArchive(archive: ServerModArchive, offset: number, length: number): Promise<Uint8Array<ArrayBuffer>> {
    return archive.source?.read(offset, length) ?? Promise.resolve(archive.bytes.subarray(offset, offset + length));
}

export interface PendingServerModUpload {
    serverId: string;
    archive: ServerModArchive;
    expectedRevision: string;
    createRequestId: string;
    completeRequestId: string;
    sentBytes?: number;
    completionStarted?: boolean;
    session?: { uploadId: string; chunkBytes: number; chunkCount: number; expiresAt: string; replaces: boolean };
}

/** Local-only removal leaves server expiry to release an unreachable session. */
export type ModUploadDiscardResult = "discarded" | "local" | "verify";

/** Local resume metadata, separate from the control plane's authoritative receipts. */
export interface ServerModResumeStore {
    get(serverId: string): Promise<PendingServerModUpload | null>;
    save(upload: PendingServerModUpload): Promise<void>;
    clear(serverId: string, archiveId?: string | null, discard?: boolean): Promise<void>;
}

/** Where an upload is: creating its session, sending chunks, installing on the runner, or confirming the result. */
export type ServerModUploadProgress = { phase: "creating" | "uploading" | "installing" | "verifying"; sentBytes: number; totalBytes: number };

/** The website asks its own route to refresh the Supabase session with this header, once, after a 401. */
export const MODS_REFRESH_SESSION_HEADER = "x-mods-refresh-session";

/** Supplies and changes one server's installed mods; every change is checked against the revision it was based on. */
export interface ServerModCatalog {
    listServerMods(serverId: string): Promise<ServerModsState>;
    saveServerModOrder(serverId: string, expectedRevision: string, order: ServerModOrderEntry[]): Promise<ServerModsState>;
    deleteServerMod(serverId: string, expectedRevision: string, modId: string): Promise<ServerModsState>;
    uploadServerMod(serverId: string, expectedRevision: string, archive: ServerModArchive, onProgress?: (progress: ServerModUploadProgress) => void, options?: { signal?: AbortSignal }): Promise<ServerModsState>;
    pendingServerModUpload?(serverId: string): Promise<PendingServerModUpload | null>;
    discardServerModUpload?(serverId: string, expected?: PendingServerModUpload): Promise<ModUploadDiscardResult>;
    resumeServerModUpload?(serverId: string, onProgress?: (progress: ServerModUploadProgress) => void, options?: { signal?: AbortSignal }): Promise<ServerModsState>;
}

/** A refused or unconfirmed catalog call: the closed code, whether retrying may help, and any module it names. */
export class ServerModsError extends Error {
    /** Records the code, retryability, a named module and a detail: a rejected upload's code, or the issue a refusal names. */
    constructor(readonly code: string, readonly retryable = false, readonly modId: string | null = null, readonly detail: string | null = null) {
        super(code);
        this.name = "ServerModsError";
    }
}

/** Whether a mod is an owner mod: neither a pinned core module nor the required Coop module. */
export function isOwnerMod(mod: ServerMod): boolean {
    return !mod.pinned && !mod.required;
}

/** Movement follows the control plane's flag; older responses retain their fixed core positions. */
export function canMoveServerMod(mod: ServerMod): boolean {
    return mod.reorderable ?? !mod.pinned;
}

/** Moves within the positions the runner exposes; dependency validation belongs to the saved-order request. */
export function moveServerMod(mods: readonly ServerMod[], fromIndex: number, toIndex: number): ServerMod[] {
    const moving = mods[fromIndex];
    if (!moving || !canMoveServerMod(moving)) return [...mods];
    const first = mods.findIndex(canMoveServerMod);
    const last = mods.length - 1 - [...mods].reverse().findIndex(canMoveServerMod);
    const target = Math.min(Math.max(toIndex, first), last);
    if (target === fromIndex) return [...mods];
    const next = mods.filter((_, index) => index !== fromIndex);
    next.splice(target, 0, moving);
    return next;
}

/** Flips an owner mod's enabled flag; pinned and required modules stay enabled. */
export function toggleServerMod(mods: readonly ServerMod[], id: string): ServerMod[] {
    return mods.map(mod => mod.id !== id || !isOwnerMod(mod) ? mod : { ...mod, enabled: !mod.enabled });
}

/** Returns the complete requested order the load-order route takes, naming `runsOn` only for the `changedRunsOn` mods. */
export function serverModLoadOrder(mods: readonly ServerMod[], changedRunsOn: readonly ServerMod[]): ServerModOrderEntry[] {
    const changed = new Set(changedRunsOn.map(mod => mod.id));
    return mods.map(({ id, enabled, runsOn }) => runsOn !== undefined && changed.has(id) ? { id, enabled, runsOn } : { id, enabled });
}

/** Returns the mods whose `runsOn` differs from the same mod in `base`; a list without the field changes nothing. */
export function changedServerModRunsOn(mods: readonly ServerMod[], base: readonly ServerMod[]): ServerMod[] {
    const before = new Map(base.map(mod => [mod.id, mod.runsOn]));
    return mods.filter(mod => mod.runsOn !== undefined && before.get(mod.id) !== undefined && before.get(mod.id) !== mod.runsOn);
}

/** Whether two lists request the same order, enabled flags and runs-on choices. */
export function sameServerModOrder(left: readonly ServerMod[], right: readonly ServerMod[]): boolean {
    return left.length === right.length && left.every((mod, index) => mod.id === right[index].id && mod.enabled === right[index].enabled && mod.runsOn === right[index].runsOn);
}

/** Whether the owner may choose where this mod runs: an owner mod whose control plane reports an unlocked `runsOn`. */
export function canChooseServerModRunsOn(mod: ServerMod): boolean {
    return isOwnerMod(mod) && mod.runsOn !== undefined && mod.runsOnLocked === false;
}

/** Sets where an owner mod runs; locked mods and mods without the field stay unchanged. */
export function setServerModRunsOn(mods: readonly ServerMod[], id: string, runsOn: ServerModRunsOn): ServerMod[] {
    return mods.map(mod => mod.id !== id || !canChooseServerModRunsOn(mod) ? mod : { ...mod, runsOn });
}

/** Whether the owner's players-only choice warrants a warning: the control plane's default for this mod is the server. */
export function isPlayersOnlyAgainstDefault(mod: ServerMod): boolean {
    return mod.runsOn === "players" && mod.runsOnDefault === "server" && canChooseServerModRunsOn(mod);
}

/** Only the required predecessors are evidence of a server dependency. Older lists omit them. */
export function serverModDependencyWarnings(mods: readonly ServerMod[]) {
    const byId = new Map(mods.map(mod => [mod.id.toLowerCase(), mod]));
    return mods.flatMap(mod => {
        if (!isOwnerMod(mod) || !mod.enabled || mod.runsOn !== "server") return [];
        return (mod.serverDependencies ?? []).flatMap(id => {
            const dependency = byId.get(id.toLowerCase());
            if (dependency && (!isOwnerMod(dependency) || dependency.runsOnLockReason === "server-provided"
                || (dependency.enabled && dependency.runsOn !== "players"))) return [];
            const reason = !dependency ? "missing" : dependency.runsOn === "players" && dependency.runsOnLocked ? "locked"
                : !dependency.enabled ? "disabled" : "players";
            return [{ key: mod.id + "/" + id, mod: mod.name, dependency: dependency?.name ?? id, reason }];
        });
    });
}

/** Returns the mods every player must install to join: each enabled owner mod, players-only ones included, in load order. */
export function serverModsPlayersNeed(mods: readonly ServerMod[]): ServerMod[] {
    return mods.filter(mod => isOwnerMod(mod) && mod.enabled);
}

/** One module in a downloaded mod list, at its 1-based position in the players' load order. */
export type ServerModListEntry = { order: number; id: string; name: string; version: string; kind: "core" | "coop" | "mod"; playersOnly: boolean };
/** The downloadable mod list: every module a player enables to join, in load order. */
export type ServerModListFile = { format: "bannerlord-coop-mod-list"; formatVersion: 1; serverId: string; exportedAt: string; mods: ServerModListEntry[] };

/** Whether a module exists only on the dedicated server (`DedicatedServer.*`), so players never load it. */
function isDedicatedServerModule(mod: ServerMod): boolean {
    return mod.id.toLowerCase().startsWith("dedicatedserver.");
}

/** Returns the modules a player enables to join, in load order: every enabled module except the dedicated-server ones. */
export function serverModsPlayerLoadOrder(mods: readonly ServerMod[]): ServerMod[] {
    return mods.filter(mod => mod.enabled && !isDedicatedServerModule(mod));
}

/** Builds the downloadable mod list from the saved list, stamped with the given export time; a War Sails campaign adds NavalDLC. */
export function serverModListFile(serverId: string, mods: readonly ServerMod[], exportedAt: Date, warSails = false): ServerModListFile {
    const entries: Omit<ServerModListEntry, "order">[] = serverModsPlayerLoadOrder(mods).map(mod => ({
        id: mod.id, name: mod.name, version: mod.version,
        kind: mod.required ? "coop" : mod.pinned ? "core" : "mod", playersOnly: mod.runsOn === "players",
    }));
    return {
        format: "bannerlord-coop-mod-list", formatVersion: 1, serverId, exportedAt: exportedAt.toISOString(),
        mods: (warSails ? withWarSailsModule(entries) : entries).map((entry, index) => ({ order: index + 1, ...entry })),
    };
}

/** Inserts the War Sails DLC right after Coop (after the core modules when Coop is missing), unless the list already has it. */
function withWarSailsModule(entries: readonly Omit<ServerModListEntry, "order">[]): Omit<ServerModListEntry, "order">[] {
    if (entries.some(entry => entry.id.toLowerCase() === WAR_SAILS_MODULE.id.toLowerCase())) return [...entries];
    const coop = entries.findIndex(entry => entry.kind === "coop");
    const at = coop >= 0 ? coop + 1 : entries.findLastIndex(entry => entry.kind === "core") + 1;
    return [...entries.slice(0, at), { ...WAR_SAILS_MODULE, version: "", kind: "core", playersOnly: false }, ...entries.slice(at)];
}

/** Counts enabled owner mods, which the control plane caps at 32. */
export function enabledOwnerModCount(mods: readonly ServerMod[]): number {
    return mods.filter(mod => isOwnerMod(mod) && mod.enabled).length;
}

/** Returns the installed mod with this id, compared case-insensitively as the control plane does. */
export function findServerMod(mods: readonly ServerMod[], id: string): ServerMod | undefined {
    const folded = id.toLowerCase();
    return mods.find(mod => mod.id.toLowerCase() === folded);
}

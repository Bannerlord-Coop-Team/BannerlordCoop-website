// Mirrors BannerlordCoop.ControlPlaneV2 `Contracts/Http`. Shared by server and browser code, so it stays free of both.

export type V2Visibility = "public" | "private";
export type V2DisplayKind = "DELETED" | "BUSY" | "OFFLOADED" | "HOST_OUT_OF_SERVICE" | "HOST_UNREACHABLE" | "LOADING" | "RUNNING" | "STOPPED" | "EXITED";
export type V2Operation = "install" | "update" | "backup" | "restore" | "hibernate" | "wake" | "move" | "recover" | "delete";

export type V2GameSpeed = "PAUSE" | "PLAY_1X" | "PLAY_2X";
/** What became of a command. `SENT`: delivered, but the game never answers this one. `REFUSED`: it never reached the game. `UNKNOWN`: nobody knows. */
export type V2CommandOutcome = "DONE" | "FAILED" | "SENT" | "REFUSED" | "UNKNOWN";

export type V2CrashReason = "MOD_FAILED" | "WORLD_NOT_LOADED" | "OUT_OF_MEMORY" | "MACHINE_RESTARTED" | "SHUT_DOWN" | "CRASHED";
/** The times the game stopped by itself the same way within one hour, told by the last; `mod` is the uploaded mod the game named, if it did. */
export type V2CrashNotice = { occurred_at: string; times: number; exit_code: number; reason: V2CrashReason; mod: string | null };

export type V2ServerView = {
    server_guid: string;
    user_id: string;
    name: string;
    region_code: string;
    visibility: V2Visibility;
    release_channel: string;
    image_digest: string | null;
    slot_id: string | null;
    public_ipv4: string | null;
    external_port: number | null;
    grace_started_at: string | null;
    deleted_at: string | null;
    /** The newest 20, newest last. */
    crash_notices: V2CrashNotice[];
};

/** What anyone may know of a public server; `external_port` is null while it sleeps. */
export type V2PublicServer = { server_guid: string; name: string; region_code: string; sleeping: boolean; password_set: boolean; external_port: number | null };
/** One page of the public servers; `has_more` says that another follows. */
export type V2PublicServers = { servers: V2PublicServer[]; has_more: boolean };

export type V2LastOperation = {
    kind: V2Operation;
    finished_at: string;
    failure: "GAME_DID_NOT_START" | "NO_VERSION_STARTED" | "GAME_DID_NOT_SAVE" | "WORLD_NOT_FOUND" | "VERSION_NOT_FOUND" | "STORAGE_FAILED"
        | "BACKUP_DAMAGED" | "NO_SPACE" | "MACHINE_FAILED" | "SERVER_STILL_RUNS" | "INTERNAL" | null;
};

export type V2DisplayStatus = {
    kind: V2DisplayKind;
    active_operation: V2Operation | null;
    current_step: string | null;
    progress_percent: number | null;
    exit_code: number | null;
    /** Who plays and how fast the campaign runs; null unless players can join. */
    players: number | null;
    speed: V2GameSpeed | null;
    /** How the newest finished operation ended: it worked, or `failure` says why not. */
    last_operation: V2LastOperation | null;
};

/** How much of one limit is used: vCPUs, or bytes. */
export type V2ResourceUsage = { used: number; limit: number };
/** What the server uses of its own limits; null is unknown, never zero. */
export type V2Usage = { cpu: V2ResourceUsage | null; memory: V2ResourceUsage | null; disk: V2ResourceUsage | null };

/** A message of the live connection (`ConsoleContract`): the server's whole state, what it uses, a piece of console output, or what became of a command. */
export type V2ServerMessage =
    | { type: "status"; console_attached: boolean; server: V2DisplayStatus }
    | ({ type: "usage" } & V2Usage)
    | { type: "output"; text: string }
    /** `command` is set for typed ones, which every viewer sees; `continues` says that more of the same answer follows. */
    | { type: "command_result"; id: string; outcome: V2CommandOutcome; command: string | null; output: string | null; continues: boolean };

/** What a new server needs; `release_channel` is a tag of the game server's image. */
export type V2NewServer = { name: string; region_code: string; visibility: V2Visibility; release_channel: string };

/** Something the viewer asks of the game: a typed command, or a press on a speed button. */
export type V2GameRequest = { type: "command"; text: string } | { type: "set_speed"; speed: V2GameSpeed };

/** What the page sends: a request with an id of its own, or `received`, which acknowledges one message, oldest first, so the API can tell a slow page. */
export type V2ViewerMessage = (V2GameRequest & { id: string }) | { type: "received" };

export type V2Backup = {
    backup_id: string;
    prefix: "rolling" | "state";
    uncompressed_size_bytes: number;
    sha256: string;
    created_at: string;
    expires_at: string | null;
    skipped_entries: number;
    /** The campaigns a restore can start with: the one played then first, if the backup holds it. Empty when the backup does not say. */
    saves: string[];
};

/** A Region and how many servers its machines have room for. */
export type V2Funding = { is_funded: boolean };
export type V2RegionCapacity = { region_code: string; free_slots: number };

/** One file of a save; `selected` marks those of the campaign the server plays from its next start.
 * `saved_at` and `campaign_day`, the days since the campaign began, are null for files other than a `.sav` and when unreadable. */
export type V2File = { file_name: string; size_bytes: number; selected: boolean; saved_at: string | null; campaign_day: number | null };

/** An uploaded mod by its module id, in load order; `failed` marks the one that last kept the game from running. */
export type V2Mod = { file_name: string; enabled: boolean; failed: boolean };

/** Someone the owner lets manage the server, as the website lists them. */
export type V2Manager = { manager_user_id: string; email: string };

/** The kinds of files a server takes. A mod is a gzipped tar of its module folder. */
export type V2UploadArea = "saves" | "mods";

/** API error codes a server page can meet, each with its own message. The last line is the website's own. */
export const V2_ERROR_CODES = [
    "INVALID_REQUEST", "UNAUTHENTICATED", "FUNDING_DENIED", "FORBIDDEN", "NOT_FOUND", "BUSY", "PLACEMENT_CONFLICT", "ALREADY_EXISTS", "GONE",
    "NO_RESTORE_POINT", "RATE_LIMITED", "INTERNAL", "RUNTIME_FAILURE", "FUNDING_UNKNOWN", "HOST_UNREACHABLE", "HOST_OUT_OF_SERVICE", "NO_CAPACITY", "SAVE_NOT_FOUND",
    "UPLOAD_BROKEN", "FILE_CHANGED", "QUOTA_EXCEEDED",
    "UNAVAILABLE", "OWNER_ONLY", "ACCOUNT_NOT_FOUND", "OWN_ACCOUNT", "ALREADY_MANAGER", "TOO_MANY_LOOKUPS",
] as const;
export type V2ErrorCode = (typeof V2_ERROR_CODES)[number];

const FINAL_CODES = ["NOT_FOUND", "FORBIDDEN", "GONE"] as const;

/** Whether a code ends the visit, because asking again gives the same answer until the viewer's access changes. */
export function isFinalCode(code: string | null): code is (typeof FINAL_CODES)[number] {
    return FINAL_CODES.some((final) => final === code);
}

/** Text of a config file. `password_set` comes only with `server-config.json`, whose text leaves the join password out. */
export type V2ConfigFile = { content: string; password_set?: boolean };

/** Longest server name (`NameRequest.MaxLength`). */
export const V2_MAX_NAME_LENGTH = 64;

/** Longest join password the game takes (`PasswordRequest.MaxLength`). */
export const V2_MAX_PASSWORD_LENGTH = 128;

/** The config files of the dedicated server an owner edits; the API reads a file only by name and cannot list them. */
export const V2_CONFIG_FILES = ["server-config.json", "mod-config.json"] as const;

/** Largest piece of an upload the API accepts (`UploadContract.MaxPieceBytes`). */
export const V2_MAX_PIECE_BYTES = 4 * 1024 * 1024;

/** The zone of every server's DNS name (`<server_guid>.bannerlordcoop.com`); the API documents it but does not return it. */
const SERVER_ZONE = "bannerlordcoop.com";

const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

/** The canonical lower-case server GUID, or null for anything else. */
export function parseServerGuid(value: string): string | null {
    return GUID.test(value) ? value.toLowerCase() : null;
}

/** Reads the error code of a failed API reply; a body without a known code means the API itself did not answer. */
export function readErrorCode(body: unknown): V2ErrorCode {
    const code = (body as { error_code?: unknown } | null)?.error_code;
    return V2_ERROR_CODES.find((known) => known === code) ?? "UNAVAILABLE";
}

/** The address players join and its short on-screen form; null while the server has no port because it is hibernating. */
export function joinAddress(server: Pick<V2ServerView, "server_guid" | "external_port">): { full: string; short: string } | null {
    if (server.external_port === null) return null;
    const host = `${SERVER_ZONE}:${server.external_port}`;
    return { full: `${server.server_guid}.${host}`, short: `${server.server_guid.slice(0, 8)}…${host}` };
}

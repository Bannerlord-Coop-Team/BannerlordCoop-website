// Mirrors BannerlordCoop.ControlPlaneV2 `Contracts/Http`. Shared by server and browser code, so it stays free of both.

export type V2Visibility = "public" | "private";
export type V2DisplayKind = "DELETED" | "BUSY" | "OFFLOADED" | "HOST_OUT_OF_SERVICE" | "HOST_UNREACHABLE" | "LOADING" | "RUNNING" | "STOPPED" | "EXITED";
export type V2Operation = "install" | "update" | "backup" | "restore" | "hibernate" | "wake" | "move" | "recover" | "delete";

export type V2GameSpeed = "PAUSE" | "PLAY_1X" | "PLAY_2X";
/** What became of a command: the game did it or failed, got one it never answers, never got it, or nobody knows. */
export type V2CommandOutcome = "DONE" | "FAILED" | "SENT" | "REFUSED" | "UNKNOWN";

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
    crash_notices: { occurred_at: string; exit_code: number; exit_reason: string }[];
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
};

/** A message of the live connection (`ConsoleContract`): the server's whole state, a piece of console output, or what became of a command. */
export type V2ServerMessage =
    | { type: "status"; console_attached: boolean; server: V2DisplayStatus }
    | { type: "output"; text: string }
    /** `command` is set for typed ones, which every viewer sees; `continues` says that more of the same answer follows. */
    | { type: "command_result"; id: string; outcome: V2CommandOutcome; command: string | null; output: string | null; continues: boolean };

/** Something the viewer asks of the game: a typed command, or a press on a speed button. */
export type V2GameRequest = { type: "command"; text: string } | { type: "set_speed"; speed: V2GameSpeed };

/** What the page sends: a request with an id of its own, or that it has the oldest message it was sent. */
export type V2ViewerMessage = (V2GameRequest & { id: string }) | { type: "received" };

export type V2Backup = {
    backup_id: string;
    prefix: "rolling" | "state";
    uncompressed_size_bytes: number;
    sha256: string;
    created_at: string;
    expires_at: string | null;
    skipped_entries: number;
};

export type V2File = { file_name: string; size_bytes: number };

/** API error codes a server page can meet, each with its own message. The last one is the website's own. */
export const V2_ERROR_CODES = [
    "INVALID_REQUEST", "UNAUTHENTICATED", "FUNDING_DENIED", "FORBIDDEN", "NOT_FOUND", "BUSY", "PLACEMENT_CONFLICT", "GONE",
    "NO_RESTORE_POINT", "RATE_LIMITED", "INTERNAL", "RUNTIME_FAILURE", "FUNDING_UNKNOWN", "HOST_UNREACHABLE", "HOST_OUT_OF_SERVICE", "NO_CAPACITY", "SAVE_NOT_FOUND",
    "QUOTA_EXCEEDED", "UNAVAILABLE",
] as const;
export type V2ErrorCode = (typeof V2_ERROR_CODES)[number];

/** The config files of the dedicated server an owner edits; the API reads a file only by name and cannot list them. */
export const V2_CONFIG_FILES = ["server-config.json", "mod-config.json"] as const;

/** Largest save or config file the API accepts (`SlotFileLimits.MaxFileBytes`). */
export const V2_MAX_FILE_BYTES = 32 * 1024 * 1024;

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

/** How an operation ended, judged from what it should have changed, because the API does not report failures.
 * `unknown` means its result leaves no trace in the server view. */
export function operationOutcome(
    operation: V2Operation,
    before: { server: V2ServerView; newestBackupId: string | undefined },
    after: { server: V2ServerView; newestBackupId: string | undefined },
): "done" | "failed" | "unknown" {
    const changed = (done: boolean) => done ? "done" : "failed";
    switch (operation) {
        case "backup": return changed(after.newestBackupId !== before.newestBackupId);
        case "wake": return changed(after.server.slot_id !== null);
        case "move":
        case "recover": return changed(after.server.slot_id !== before.server.slot_id);
        case "update":
            return after.server.image_digest !== before.server.image_digest || after.server.release_channel !== before.server.release_channel
                ? "done" : "unknown";
        default: return "unknown";
    }
}

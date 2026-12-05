import { hasExactKeys, isRecord } from "./dto-validation.ts";
import { boundedJson, HASH, randomToken, sha256 } from "./membership.ts";
import { authenticateWebsiteUser, WebsiteUnauthorized } from "./session-context.ts";

/** Afdian OAuth app credentials plus the storage the link handler needs; `fetch` and `now` are injectable for tests. */
export interface AfdianLinkConfig {
    supabaseUrl: string;
    serviceRoleKey: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    fetch?: typeof fetch;
    now?: () => number;
}

const AUTHORIZE_URL = "https://afdian.com/oauth2/authorize";
const TOKEN_URL = "https://afdian.com/api/oauth2/access_token";
const STATE_SECONDS = 10 * 60;
const REQUEST_TIMEOUT_MS = 4_000;
const MAX_REQUEST_BYTES = 8_192;
const MAX_TOKEN_REPLY_BYTES = 16_384;
const MAX_CODE_LENGTH = 4_096;
const AFDIAN_USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
/** Afdian's `ec` success code inside its JSON reply (not an HTTP status). */
const AFDIAN_EC_OK = 200;

type LinkRequest = { operation: "status" } | { operation: "start" } | { operation: "complete"; code: string; state: string };
type UnavailableReason = "transport" | "http_status" | "body" | "user_id";

/** A request failure whose status and fixed code may be shown to the caller. */
class LinkError extends Error {
    constructor(readonly status: number, readonly code: string) { super(code); }
}

/** A PostgREST unique-constraint conflict; the calling step decides what it means. */
class StorageConflict extends Error {
    constructor() { super("Storage conflict"); }
}

/** Any other PostgREST error response; keeps the HTTP status so logs can tell a missing table from an outage. */
class StorageFailure extends Error {
    constructor(readonly status: number) { super("Afdian storage operation failed"); }
}

/** Builds a non-cacheable JSON response. */
function json(body: unknown, status = 200) {
    return Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

/** Logs an unusable Afdian token reply by fixed reason and HTTP status only (never the code, secret or body); returns its 502. */
function unavailable(reason: UnavailableReason, status?: number) {
    console.warn("Afdian token exchange unavailable", status === undefined ? { reason } : { reason, status });
    return new LinkError(502, "afdian_unavailable");
}

/** Reads the Afdian user ID from a token reply body; Afdian reports rejections as HTTP 2xx with `ec` other than 200. */
function afdianUserIdFrom(body: Record<string, unknown>) {
    if (body.ec !== AFDIAN_EC_OK) {
        // Numeric provider code only (a wrong client secret shows up here): never the message or body.
        console.warn("Afdian token exchange rejected", { ec: typeof body.ec === "number" ? body.ec : null });
        throw new LinkError(400, "afdian_rejected");
    }
    const afdianUserId = isRecord(body.data) ? body.data.user_id : undefined;
    if (typeof afdianUserId !== "string" || !AFDIAN_USER_ID_PATTERN.test(afdianUserId)) throw unavailable("user_id");
    return afdianUserId;
}

/** Reads the bounded JSON request body; an unreadable or oversized body is an invalid request. */
async function readBody(request: Request) {
    try {
        return await boundedJson(new Response(request.body, { headers: request.headers }), MAX_REQUEST_BYTES);
    } catch {
        throw new LinkError(400, "invalid_request");
    }
}

/** Parses `{operation: "status" | "start"}` or `{operation: "complete", code, state}`; anything else is invalid. */
function parseRequest(body: unknown): LinkRequest {
    if (!isRecord(body)) throw new LinkError(400, "invalid_request");
    if (body.operation === "status" && hasExactKeys(body, ["operation"])) return { operation: "status" };
    if (body.operation === "start" && hasExactKeys(body, ["operation"])) return { operation: "start" };
    const isCompleteShape = body.operation === "complete" && hasExactKeys(body, ["operation", "code", "state"]);
    if (!isCompleteShape) throw new LinkError(400, "invalid_request");
    if (typeof body.state !== "string" || !HASH.test(body.state)) throw new LinkError(400, "invalid_request");
    if (typeof body.code !== "string" || !body.code || body.code.length > MAX_CODE_LENGTH) throw new LinkError(400, "invalid_request");
    return { operation: "complete", code: body.code, state: body.state };
}

/**
 * Links a website account to an Afdian user. `status` reports the link; `start` returns the authorize URL with a state bound to the caller;
 * `complete` takes the website callback's `{code, state}` and links only when that state belongs to the same caller.
 */
export function createAfdianLinkHandler(config: AfdianLinkConfig) {
    const requestFetch = config.fetch ?? fetch;
    const now = config.now ?? Date.now;
    /** Formats the injected clock plus `offsetMs` as an ISO timestamp for storage writes and filters. */
    const isoAt = (offsetMs = 0) => new Date(now() + offsetMs).toISOString();
    const redirectUri = new URL(config.redirectUri);
    if (redirectUri.protocol !== "https:") throw new Error("Afdian OAuth requires an HTTPS redirect URI");

    /** Sends one PostgREST request as the service role; a 409 becomes `StorageConflict`, any other error `StorageFailure`. */
    async function database(path: string, method: string, prefer: string, body?: unknown) {
        const response = await requestFetch(`${config.supabaseUrl}/rest/v1/${path}`, {
            method,
            headers: {
                apikey: config.serviceRoleKey,
                Authorization: `Bearer ${config.serviceRoleKey}`,
                "Content-Type": "application/json",
                Prefer: prefer,
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.ok) return response;
        void response.body?.cancel().catch(() => undefined);
        if (response.status === 409) throw new StorageConflict();
        throw new StorageFailure(response.status);
    }

    /** Inserts or replaces the row keyed by `user_id` (one row per website user in both Afdian tables). */
    async function upsert(table: string, row: Record<string, unknown>) {
        const response = await database(`${table}?on_conflict=user_id`, "POST", "return=minimal,resolution=merge-duplicates", row);
        void response.body?.cancel().catch(() => undefined);
    }

    /** Reports whether the caller's website account has a linked Afdian user. */
    async function status(userId: string) {
        const filter = new URLSearchParams({ select: "user_id", user_id: `eq.${userId}` });
        const rows = await boundedJson(await database(`afdian_accounts?${filter}`, "GET", "return=representation"));
        if (!Array.isArray(rows)) throw new Error("Afdian storage returned an invalid body");
        return { linked: rows.length > 0 };
    }

    /** Replaces the caller's pending state and returns the Afdian authorize URL. */
    async function start(userId: string) {
        const state = randomToken();
        await upsert("afdian_oauth_states", { state_hash: await sha256(state), user_id: userId, expires_at: isoAt(STATE_SECONDS * 1000) });
        const url = new URL(AUTHORIZE_URL);
        url.search = new URLSearchParams({
            response_type: "code",
            scope: "basic",
            client_id: config.clientId,
            redirect_uri: redirectUri.href,
            state,
        }).toString();
        return { url: url.href };
    }

    /** Consumes the caller's unexpired state; DELETE ... RETURNING is atomic and the user filter rejects foreign states. */
    async function consumeState(userId: string, state: string) {
        const filter = new URLSearchParams({
            state_hash: `eq.${await sha256(state)}`,
            user_id: `eq.${userId}`,
            expires_at: `gt.${isoAt()}`,
        });
        const rows = await boundedJson(await database(`afdian_oauth_states?${filter}`, "DELETE", "return=representation"));
        if (!Array.isArray(rows)) throw new Error("Afdian storage returned an invalid body");
        if (rows.length === 0) throw new LinkError(400, "expired");
    }

    /** Posts the code to Afdian's token endpoint and returns the reply body; transport failures, non-2xx and non-object bodies are unavailable. */
    async function readTokenReply(code: string): Promise<Record<string, unknown>> {
        const response = await requestFetch(TOKEN_URL, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
                grant_type: "authorization_code",
                client_id: config.clientId,
                client_secret: config.clientSecret,
                code,
                redirect_uri: redirectUri.href,
            }),
            redirect: "error",
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }).catch(() => { throw unavailable("transport"); });
        if (!response.ok) {
            void response.body?.cancel().catch(() => undefined);
            throw unavailable("http_status", response.status);
        }
        const body = await boundedJson(response, MAX_TOKEN_REPLY_BYTES).catch(() => { throw unavailable("body"); });
        if (!isRecord(body)) throw unavailable("body");
        return body;
    }

    /** Records the caller's Afdian user; an Afdian user already linked to another website account is a 409. */
    async function storeLink(userId: string, afdianUserId: string) {
        try {
            await upsert("afdian_accounts", { user_id: userId, afdian_user_id: afdianUserId, linked_at: isoAt() });
        } catch (error) {
            if (!(error instanceof StorageConflict)) throw error;
            throw new LinkError(409, "afdian_account_in_use");
        }
    }

    /** Runs one `status`, `start` or `complete` request and maps every failure to a fixed JSON error. */
    return async function handle(request: Request): Promise<Response> {
        if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
        let stage = "request";
        try {
            const body = parseRequest(await readBody(request));
            stage = "auth";
            const userId = await authenticateWebsiteUser({
                supabaseUrl: config.supabaseUrl,
                key: config.serviceRoleKey,
                authorization: request.headers.get("Authorization"),
                action: `afdian.${body.operation}`,
                fetch: requestFetch,
            });
            if (body.operation === "status") {
                stage = "read_status";
                return json(await status(userId));
            }
            if (body.operation === "start") {
                stage = "issue_state";
                return json(await start(userId));
            }
            stage = "consume_state";
            await consumeState(userId, body.state);
            stage = "exchange";
            const afdianUserId = afdianUserIdFrom(await readTokenReply(body.code));
            stage = "store_link";
            await storeLink(userId, afdianUserId);
            return json({ linked: true });
        } catch (error) {
            if (error instanceof LinkError) return json({ error: error.code }, error.status);
            if (error instanceof WebsiteUnauthorized) return json({ error: "unauthorized" }, 401);
            // Fixed stage, error name and storage status only: never log messages, codes, tokens, provider bodies or account identifiers.
            const kind = error instanceof Error ? error.name : "unknown";
            console.warn("Afdian link failed", error instanceof StorageFailure ? { stage, kind, status: error.status } : { stage, kind });
            return json({ error: "unavailable" }, 503);
        }
    };
}

import {
    DEVICE_ID_PATTERN,
    isDiscordSnowflake,
    SPONSOR_CODE_PATTERN,
    WEBSITE_KEY_HEADER,
} from "../../../../supabase/functions/_shared/nightly/formats";
import type { NightlyConfig } from "./config";
import { reportFailed, reportInvalidResponse, reportUnreachable, type NightlyLogger } from "./diagnostics";
import { ERROR_CODE_PATTERN, isValidUsername, SESSION_TOKEN_PATTERN } from "./formats";

/** A failed Edge Function call: HTTP status (0 when no response arrived) and a sanitized error code. */
export type NightlyFailure = { ok: false; status: number; code: string };
export type NightlyResult<T> = { ok: true; value: T } | NightlyFailure;

/** A device waiting for a sponsor code: decoded from `needs-sponsor` and carried by the claim cookie to the claim form. */
export type PendingClaim = { deviceId: string; username: string; previousSponsorRevoked: boolean };

/** Validates untrusted claim fields into a pending claim; null when the device id or username is malformed. */
export function toPendingClaim(deviceId: unknown, username: unknown, previousSponsorRevoked: unknown): PendingClaim | null {
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) return null;
    if (!isValidUsername(username)) return null;
    return { deviceId, username, previousSponsorRevoked: previousSponsorRevoked === true };
}

export type OAuthOutcome =
    | { outcome: "approved" }
    | { outcome: "sponsored-approved" }
    | { outcome: "needs-sponsor"; claim: PendingClaim }
    | { outcome: "portal"; session: string; expiresIn: number };

export type SponsorSeat = { discordUserId: string; createdAt: Date | null };
export type SponsorPortalData = { seats: SponsorSeat[] };

export type NightlyFetch = (input: string, init: RequestInit) => Promise<Response>;

export type NightlyClient = {
    startDeviceOAuth(userCode: string): Promise<NightlyResult<string>>;
    startSponsorOAuth(): Promise<NightlyResult<string>>;
    completeOAuth(code: string, state: string): Promise<NightlyResult<OAuthOutcome>>;
    claimSponsorship(deviceId: string, sponsorCode: string): Promise<NightlyResult<null>>;
    sponsorPortal(session: string): Promise<NightlyResult<SponsorPortalData>>;
    createSponsorCode(session: string): Promise<NightlyResult<string>>;
    removeSponsoredAccount(session: string, discordUserId: string): Promise<NightlyResult<null>>;
};

/** Largest response body, in bytes, the client reads; a longer body is abandoned and decodes as no body. */
const MAXIMUM_RESPONSE_BYTES = 64 * 1024;
/**
 * Longest one Edge Function call may take, above its worst case so the website never gives up on a call that still
 * succeeds: `/oauth/complete` chains up to four Discord calls (token exchange, user, member, the bot's lookup of a
 * previous sponsor) at the Edge Function's 8 s per-call Discord timeout, about 32 s; the rest covers its queries.
 */
const CALL_TIMEOUT_MS = 40_000;
const CLIENT_ERROR_STATUS = 400;
const UNAUTHORIZED_STATUS = 401;
const FORBIDDEN_STATUS = 403;
const NOT_FOUND_STATUS = 404;
const SERVER_ERROR_STATUS = 500;
/** The contract table's 401 codes that reject the user's session; signing in again clears them. */
const SESSION_REJECTION_CODES: ReadonlySet<string> = new Set(["authorization_required", "authorization_expired"]);
/** The contract's 403 code for a Discord user who no longer holds a qualifying role. */
const ROLE_REQUIRED_CODE = "supporter_role_required";
const DISCORD_AUTHORIZE_ORIGIN = "https://discord.com";
const DISCORD_AUTHORIZE_PATHS = new Set(["/oauth2/authorize", "/api/oauth2/authorize", "/api/v10/oauth2/authorize"]);

/** Decodes a success body; undefined marks a body that does not match the contract. */
export type Decoder<T> = (body: unknown) => T | undefined;
/** Sends one contract call to an Edge Function and returns its decoded result. */
export type FunctionCall = <T>(path: string, body: unknown, decode: Decoder<T>) => Promise<NightlyResult<T>>;
/** Request headers added to every call, such as the signed-in user's bearer token; the website key always wins. */
type ExtraHeaders = Readonly<Record<string, string>>;
/** The injected dependencies one call runs against. */
type Transport = { config: NightlyConfig; fetcher: NightlyFetch; log: NightlyLogger; headers: ExtraHeaders };
/** A response body: parsed JSON (undefined when empty, oversized or malformed), or the error that broke its stream. */
type BodyRead = { readable: true; body: unknown } | { readable: false; error: unknown };

/** Builds the typed Edge Function client; fetch, config and logging are injected so tests never touch the network. */
export function createNightlyClient(
    config: NightlyConfig | null,
    fetcher: NightlyFetch,
    log: NightlyLogger,
): NightlyClient {
    const call = createFunctionCall(config, fetcher, log);
    return {
        startDeviceOAuth: (userCode) => call("/oauth/start", { purpose: "device", user_code: userCode }, decodeAuthorizeUrl),
        startSponsorOAuth: () => call("/oauth/start", { purpose: "sponsor-portal" }, decodeAuthorizeUrl),
        completeOAuth: (code, state) => call("/oauth/complete", { code, state }, decodeOAuthOutcome),
        claimSponsorship: (deviceId, sponsorCode) =>
            call("/sponsorship/claim", { device_id: deviceId, sponsor_code: sponsorCode }, decodeSponsoredApproval),
        sponsorPortal: (session) => call("/sponsor/portal", { session }, decodePortal),
        createSponsorCode: (session) => call("/sponsor/code", { session }, decodeSponsorCode),
        removeSponsoredAccount: (session, discordUserId) =>
            call("/sponsor/remove", { session, discord_user_id: discordUserId }, decodeEmpty),
    };
}

/** Builds the call function for one Edge Function; without a config every call fails as `not_configured`. */
export function createFunctionCall(
    config: NightlyConfig | null,
    fetcher: NightlyFetch,
    log: NightlyLogger,
    headers: ExtraHeaders = {},
): FunctionCall {
    return (path, body, decode) => {
        if (config === null) return Promise.resolve(failure(0, "not_configured"));
        return callFunction({ config, fetcher, log, headers }, path, body, decode);
    };
}

/** Sends one call and turns the reply into a result, logging each failure once and never exposing the raw body. */
async function callFunction<T>(transport: Transport, path: string, body: unknown, decode: Decoder<T>): Promise<NightlyResult<T>> {
    const { log } = transport;
    let response: Response;
    try {
        response = await post(transport, path, body);
    } catch (error) {
        reportUnreachable(log, path, error);
        return failure(0, "unavailable");
    }
    const read = await readJson(response);
    if (!response.ok) {
        const errorBody = read.readable ? read.body : undefined;
        const rejected = failure(response.status, errorCode(errorBody, response.status));
        if (isOperatorFailure(rejected)) reportFailed(log, path, rejected.status, rejected.code);
        return rejected;
    }
    if (!read.readable) {
        reportInvalidResponse(log, path, read.error);
        return failure(response.status, "invalid_response");
    }
    const value = decode(read.body);
    if (value === undefined) {
        reportInvalidResponse(log, path);
        return failure(response.status, "invalid_response");
    }
    return { ok: true, value };
}

/** Sends the authenticated JSON POST to one contract route. */
function post({ config, fetcher, headers }: Transport, path: string, body: unknown): Promise<Response> {
    return fetcher(`${config.functionUrl}${path}`, {
        method: "POST",
        headers: {
            ...headers,
            accept: "application/json",
            "content-type": "application/json",
            [WEBSITE_KEY_HEADER]: config.websiteKey,
        },
        body: JSON.stringify(body),
        cache: "no-store",
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
}

/** Reads a response body; a stream that fails is reported as unreadable, with its error, rather than read as empty. */
async function readJson(response: Response): Promise<BodyRead> {
    let bytes: Uint8Array | null;
    try {
        bytes = await readBoundedBytes(response);
    } catch (error) {
        return { readable: false, error };
    }
    return { readable: true, body: parseJson(bytes) };
}

/** Reads the body's bytes, stopping (and cancelling the stream) once it exceeds the limit; null marks an oversized body. */
async function readBoundedBytes(response: Response): Promise<Uint8Array | null> {
    if (response.body === null) return new Uint8Array(0);
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return concatenate(chunks, total);
        total += value.byteLength;
        if (total > MAXIMUM_RESPONSE_BYTES) {
            await reader.cancel().catch(() => undefined);
            return null;
        }
        chunks.push(value);
    }
}

/** Joins body chunks into one byte array of the given total length. */
function concatenate(chunks: readonly Uint8Array[], total: number): Uint8Array {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return bytes;
}

/** Parses UTF-8 JSON bytes; an oversized (null), empty or malformed body reads as undefined. */
function parseJson(bytes: Uint8Array | null): unknown {
    if (bytes === null || bytes.byteLength === 0) return undefined;
    try {
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch {
        return undefined;
    }
}

/**
 * Whether the Edge Function rejected the user's session (a 401 with a contract session-rejection code), as opposed to a 401
 * that rejects the website key itself, which signing in again cannot fix.
 */
export function isSessionRejection(rejected: NightlyFailure): boolean {
    return rejected.status === UNAUTHORIZED_STATUS && SESSION_REJECTION_CODES.has(rejected.code);
}

/** Whether the Edge Function refused the user because they no longer hold a qualifying role (the contract's 403 code). */
export function isEligibilityRejection(rejected: NightlyFailure): boolean {
    return rejected.status === FORBIDDEN_STATUS && rejected.code === ROLE_REQUIRED_CODE;
}

/**
 * Whether a failure needs an operator: a status the contract never sends a user (a redirect, a 404 from a wrong function
 * URL, a server error), or a 401 that is not a session rejection (a wrong or rotated website key).
 */
function isOperatorFailure(rejected: NightlyFailure): boolean {
    const { status } = rejected;
    if (status < CLIENT_ERROR_STATUS || status === NOT_FOUND_STATUS || status >= SERVER_ERROR_STATUS) return true;
    return status === UNAUTHORIZED_STATUS && !isSessionRejection(rejected);
}

/** Extracts the contract's `{error}` code, falling back to a status-derived code for anything unexpected. */
function errorCode(body: unknown, status: number): string {
    const code = isRecord(body) ? body.error : undefined;
    if (typeof code === "string" && ERROR_CODE_PATTERN.test(code)) return code;
    return `http_${status}`;
}

/** Creates a failure result. */
function failure(status: number, code: string): NightlyFailure {
    return { ok: false, status, code };
}

/** Narrows unknown JSON to a plain object. */
export function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Accepts only a Discord authorize URL, so a compromised upstream cannot turn activation into an open redirect. */
function decodeAuthorizeUrl(body: unknown): string | undefined {
    if (!isRecord(body) || typeof body.authorize_url !== "string") return undefined;
    let url: URL;
    try {
        url = new URL(body.authorize_url);
    } catch {
        return undefined;
    }
    if (url.origin !== DISCORD_AUTHORIZE_ORIGIN || url.username || url.password) return undefined;
    if (!DISCORD_AUTHORIZE_PATHS.has(url.pathname)) return undefined;
    return url.href;
}

/** Validates the four `/oauth/complete` outcomes listed in the contract. */
export function decodeOAuthOutcome(body: unknown): OAuthOutcome | undefined {
    if (!isRecord(body)) return undefined;
    if (body.outcome === "approved" || body.outcome === "sponsored-approved") return { outcome: body.outcome };
    if (body.outcome === "portal") return decodePortalOutcome(body);
    if (body.outcome === "needs-sponsor") return decodeNeedsSponsor(body);
    return undefined;
}

/** Validates a sponsor-portal login outcome; the session lifetime must be a positive whole number of seconds. */
function decodePortalOutcome(body: Record<string, unknown>): OAuthOutcome | undefined {
    if (typeof body.session !== "string" || !SESSION_TOKEN_PATTERN.test(body.session)) return undefined;
    if (typeof body.expires_in !== "number") return undefined;
    const expiresIn = Math.floor(body.expires_in);
    if (!Number.isSafeInteger(expiresIn) || expiresIn <= 0) return undefined;
    return { outcome: "portal", session: body.session, expiresIn };
}

/** Validates a needs-sponsor outcome into the pending claim the claim cookie carries to the claim form. */
function decodeNeedsSponsor(body: Record<string, unknown>): OAuthOutcome | undefined {
    const claim = toPendingClaim(body.device_id, body.username, body.previous_sponsor_revoked);
    if (claim === null) return undefined;
    return { outcome: "needs-sponsor", claim };
}

/** Validates the claim success body; `null` is the success value (the claim carries no payload), undefined a mismatch. */
function decodeSponsoredApproval(body: unknown): null | undefined {
    if (!isRecord(body) || body.outcome !== "sponsored-approved") return undefined;
    return null;
}

/** Validates the portal body; one malformed seat means contract drift, so the whole reply is rejected. */
export function decodePortal(body: unknown): SponsorPortalData | undefined {
    if (!isRecord(body) || !Array.isArray(body.seats)) return undefined;
    const seats: SponsorSeat[] = [];
    for (const row of body.seats) {
        const seat = decodeSeat(row);
        if (seat === undefined) return undefined;
        seats.push(seat);
    }
    return { seats };
}

/** Validates one seat row; undefined unless it is a record with a snowflake id (a bad date only reads as unknown). */
function decodeSeat(row: unknown): SponsorSeat | undefined {
    if (!isRecord(row) || !isDiscordSnowflake(row.discord_user_id)) return undefined;
    return { discordUserId: row.discord_user_id, createdAt: seatDate(row.created_at) };
}

/** Reads a seat timestamp sent as Unix seconds; anything else, or an out-of-range value, reads as unknown. */
function seatDate(value: unknown): Date | null {
    if (typeof value !== "number") return null;
    const date = new Date(value * 1000);
    if (Number.isNaN(date.getTime())) return null;
    return date;
}

/** Validates the freshly created sponsor code. */
function decodeSponsorCode(body: unknown): string | undefined {
    if (!isRecord(body) || typeof body.code !== "string" || !SPONSOR_CODE_PATTERN.test(body.code)) return undefined;
    return body.code;
}

/** Accepts the `204` (or any empty success) of a removal. */
function decodeEmpty(): null {
    return null;
}

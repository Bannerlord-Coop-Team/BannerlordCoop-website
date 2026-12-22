import { WEBSITE_KEY_HEADER } from "../../../../supabase/functions/_shared/nightly/formats";
import type { NightlyConfig } from "./config";
import { reportFailed, reportInvalidResponse, reportUnreachable, type NightlyLogger } from "./diagnostics";
import { ERROR_CODE_PATTERN } from "./formats";

// The Edge Function transport both nightly clients (v1 and v2) call their contract routes through.

/** A failed Edge Function call: HTTP status (0 when no response arrived) and a sanitized error code. */
export type NightlyFailure = { ok: false; status: number; code: string };
export type NightlyResult<T> = { ok: true; value: T } | NightlyFailure;

export type NightlyFetch = (input: string, init: RequestInit) => Promise<Response>;

/** Largest response body, in bytes, the client reads; a longer body is abandoned and decodes as no body. */
const MAXIMUM_RESPONSE_BYTES = 64 * 1024;
/**
 * Longest one Edge Function call may take, above its worst case so the website never gives up on a call that still
 * succeeds: `/oauth/complete` chains up to four Discord calls (token exchange, user, member, the bot's lookup of a
 * previous sponsor) at the Edge Function's 8 s per-call Discord timeout, about 32 s; the rest covers its queries. V2 is
 * covered too: its routes check at most two accounts in turn, each with one such Discord call.
 */
const CALL_TIMEOUT_MS = 40_000;
const CLIENT_ERROR_STATUS = 400;
const UNAUTHORIZED_STATUS = 401;
const NOT_FOUND_STATUS = 404;
const SERVER_ERROR_STATUS = 500;
/** The 401 codes, shared by the v1 and v2 contracts, that reject the user's session; signing in again clears them. */
const SESSION_REJECTION_CODES: ReadonlySet<string> = new Set(["authorization_required", "authorization_expired"]);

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

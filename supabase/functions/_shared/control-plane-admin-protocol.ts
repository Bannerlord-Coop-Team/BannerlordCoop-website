// Builds `control-plane-admin` requests and decodes their response envelopes for the browser client and Edge Functions that read the CP.
import { boundedJson, type JsonReadDiagnostics } from "./membership.ts";

type ControlPlaneAdminEnvelope<T> =
    | { version: 1; requestId: string; ok: true; result: T }
    | {
        version: 1;
        requestId: string;
        ok: false;
        error: { code: string; message: string; retryable: boolean; operationId?: string };
    };

/** The largest `control-plane-admin` response body the browser client and Edge Functions accept. */
export const CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES = 8 * 1_048_576;
const INVALID_RESPONSE_MESSAGE = "The control plane returned an invalid response.";

/** One `control-plane-admin` operation and the caller's credentials. */
type ControlPlaneAdminCall = { publishableKey: string; accessToken: string; requestId: string; operation: string; input?: unknown };

/** A refused or failed `control-plane-admin` request, shared by the browser client and Edge Functions that read the CP;
 * a transport failure keeps the caught error as its `cause`. */
export class ControlPlaneAdminError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly retryable = false,
        readonly requestId?: string,
        readonly operationId?: string,
        readonly retryAfterMilliseconds?: number,
        cause?: unknown,
    ) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = "ControlPlaneAdminError";
    }
}

/** The POST envelope and headers of one `control-plane-admin` operation, sent with the caller's access token. */
function controlPlaneAdminRequest({ publishableKey, accessToken, requestId, operation, input }: ControlPlaneAdminCall): RequestInit {
    const headers = { apikey: publishableKey, authorization: `Bearer ${accessToken}`, "content-type": "application/json" };
    return { method: "POST", headers, body: JSON.stringify({ version: 1, requestId, operation, ...(input === undefined ? {} : { input }) }) };
}

/** One `control-plane-admin` send: the caller's transport, Supabase origin and timeout, plus an optional cancel signal. */
type ControlPlaneAdminSend = Omit<ControlPlaneAdminCall, "requestId"> & {
    fetch: typeof fetch; supabaseUrl: URL | string; timeoutMilliseconds: number; signal?: AbortSignal; requestId?: string;
};

/** Sends one operation to the origin's `control-plane-admin` function and decodes its bounded JSON reply, or throws a `ControlPlaneAdminError`. */
export async function sendControlPlaneAdmin<T>({ fetch, supabaseUrl, timeoutMilliseconds, signal, ...call }: ControlPlaneAdminSend): Promise<T> {
    const requestId = call.requestId ?? crypto.randomUUID();
    const timeout = AbortSignal.timeout(timeoutMilliseconds);
    const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const init: RequestInit = { ...controlPlaneAdminRequest({ ...call, requestId }), cache: "no-store", redirect: "error", signal: bounded };
    const response = await fetch(new URL("/functions/v1/control-plane-admin", supabaseUrl), init).catch((error: unknown) => {
        throw transportFailure("control_plane_unavailable", `The control plane ${unansweredText(bounded, timeout, timeoutMilliseconds)}.`, error);
    });
    let phase: JsonReadDiagnostics["phase"] = "body_read";
    // Records the failed read phase, so the error can name it.
    const recordPhase = (failure: JsonReadDiagnostics) => { phase = failure.phase; };
    const body = await boundedJson(response, CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES, recordPhase, { bodyTimeoutMilliseconds: timeoutMilliseconds })
        .catch((error: unknown) => { throw unreadBodyError(phase, bounded.aborted, response.status, error); });
    return decodeControlPlaneAdminEnvelope<T>(body, requestId, response.ok, controlPlaneAdminRetryAfter(response));
}

/** Why a send got no reply: its own timeout, the caller's deadline (a timeout signal), else a transport failure or the caller's cancel. */
function unansweredText(bounded: AbortSignal, timeout: AbortSignal, timeoutMilliseconds: number): string {
    if (timeout.aborted) return `did not answer within ${timeoutMilliseconds / 1_000} s`;
    if (bounded.reason instanceof DOMException && bounded.reason.name === "TimeoutError") return "did not answer before the caller's deadline";
    return "could not be reached";
}

/** The error for a reply body that could not be read, naming the failed read phase; a cut-off read is unavailable, not invalid. */
function unreadBodyError(phase: JsonReadDiagnostics["phase"], aborted: boolean, status: number, cause: unknown): ControlPlaneAdminError {
    if (phase === "body_size") return new ControlPlaneAdminError("response_too_large", "The control plane response was too large.");
    const message = `The control plane response could not be read (HTTP ${status}, ${phase}).`;
    return transportFailure(aborted ? "control_plane_unavailable" : "invalid_response", message, cause);
}

/** A retryable failure to get or read a reply, keeping the caught error as its `cause`. */
function transportFailure(code: string, message: string, cause: unknown): ControlPlaneAdminError {
    return new ControlPlaneAdminError(code, message, true, undefined, undefined, undefined, cause);
}

/** The Retry-After header a `rate_limited` refusal carries, read only from a 429 response. */
function controlPlaneAdminRetryAfter(response: Response): string | null {
    return response.status === 429 ? response.headers.get("retry-after") : null;
}

/** Decodes a response body's text; text that is not JSON is an invalid response. */
export function decodeControlPlaneAdminResponse<T>(text: string, requestId: string, responseOk: boolean, retryAfter?: string | null): T {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new ControlPlaneAdminError("invalid_response", INVALID_RESPONSE_MESSAGE, true);
    }
    return decodeControlPlaneAdminEnvelope<T>(parsed, requestId, responseOk, retryAfter);
}

/** Returns a parsed envelope's result, or throws its refusal as a `ControlPlaneAdminError` with any `rate_limited` Retry-After delay. */
function decodeControlPlaneAdminEnvelope<T>(parsed: unknown, requestId: string, responseOk: boolean, retryAfter?: string | null): T {
    if (!isEnvelope(parsed, requestId)) {
        const fallback = readError(parsed);
        throw new ControlPlaneAdminError(
            fallback?.code ?? "invalid_response",
            fallback?.message ?? INVALID_RESPONSE_MESSAGE,
            fallback?.retryable ?? true,
            undefined,
            undefined,
            fallback?.code === "rate_limited" ? retryAfterDelay(retryAfter) : undefined,
        );
    }
    if (!parsed.ok) {
        const { code, message, retryable, operationId } = parsed.error;
        throw new ControlPlaneAdminError(code, message, retryable, responseOk ? undefined : requestId, operationId,
            code === "rate_limited" ? retryAfterDelay(retryAfter) : undefined);
    }
    return parsed.result as T;
}

const IMF_FIXDATE = /^([A-Z][a-z]{2}), (\d{2}) ([A-Z][a-z]{2}) (\d{4}) (\d{2}:\d{2}:\d{2}) GMT$/u;
const RFC850_DATE = /^([A-Z][a-z]+), (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/u;
const ASCTIME_DATE = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) (\d{2}| \d) (\d{2}:\d{2}:\d{2}) (\d{4})$/u;
const HTTP_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HTTP_WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The Retry-After header as milliseconds from now (delta seconds or a future HTTP date), or undefined. */
function retryAfterDelay(header: string | null | undefined): number | undefined {
    const value = header?.trim();
    if (!value) return undefined;
    if (/^[0-9]+$/u.test(value)) return Number(value) * 1_000;
    const now = Date.now();
    const timestamp = parseHttpDate(value, now);
    return timestamp !== undefined && timestamp > now ? timestamp - now : undefined;
}

/** Parses an IMF-fixdate, RFC 850 or asctime HTTP date strictly in UTC, or returns undefined. */
function parseHttpDate(value: string, now: number): number | undefined {
    const gmt = IMF_FIXDATE.exec(value) ?? RFC850_DATE.exec(value);
    let parts = gmt?.slice(1);
    if (parts === undefined) {
        const asctime = ASCTIME_DATE.exec(value);
        if (asctime === null) return undefined;
        const [, weekday, month, day, time, year] = asctime;
        parts = [weekday, day, month, year, time];
    }

    const [weekday, dayText, monthText, yearText, time] = parts;
    const month = HTTP_MONTHS.indexOf(monthText);
    const day = Number(dayText);
    const [hour, minute, second] = time.split(":").map(Number);
    const leapSecond = second === 60 && hour === 23 && minute === 59;
    if (month === -1 || hour > 23 || minute > 59 || (second > 59 && !leapSecond)) return undefined;

    const shortYear = yearText.length === 2;
    const futureLimit = new Date(now);
    // RFC 850 uses the most recent matching year at or before this boundary.
    futureLimit.setUTCFullYear(futureLimit.getUTCFullYear() + 50);
    const century = shortYear ? Math.floor(futureLimit.getUTCFullYear() / 100) * 100 : 0;
    const year = century + Number(yearText);
    const date = new Date(0);
    date.setUTCFullYear(year, month, day);
    date.setUTCHours(hour, minute, Math.min(second, 59));
    const leapOffset = leapSecond ? 1_000 : 0;
    if (shortYear && date.getTime() + leapOffset > futureLimit.getTime()) date.setUTCFullYear(year - 100, month, day);

    const dayName = HTTP_WEEKDAYS[date.getUTCDay()];
    if (date.getUTCMonth() !== month || date.getUTCDate() !== day
        || weekday !== (shortYear ? dayName : dayName.slice(0, 3))) return undefined;
    return date.getTime() + leapOffset;
}

/** Whether a parsed body is this request's well-formed envelope. */
function isEnvelope(value: unknown, requestId: string): value is ControlPlaneAdminEnvelope<unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    if (record.version !== 1 || record.requestId !== requestId || typeof record.ok !== "boolean") return false;
    if (record.ok) return Object.hasOwn(record, "result");
    const error = readError(value);
    return error !== null;
}

/** The body's well-formed `error` object, or null. */
function readError(value: unknown): { code: string; message: string; retryable: boolean; operationId?: string } | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const candidate = (value as Record<string, unknown>).error;
    if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) return null;
    const error = candidate as Record<string, unknown>;
    if (error.operationId !== undefined && typeof error.operationId !== "string") return null;
    return typeof error.code === "string" && typeof error.message === "string"
        ? { code: error.code, message: error.message, retryable: error.retryable === true,
            ...(error.operationId === undefined ? {} : { operationId: error.operationId }) }
        : null;
}

import createClient from "openapi-fetch";
import { parseBareOrigin } from "@/app/lib/control-plane/origin";
import type { AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { paths } from "./api/schema";
import { DEFAULT_VPS_MANAGER_URL } from "../../../../supabase/functions/_shared/vps-manager-data";

// The VPS Manager HTTP transport the reads and writes clients share: base URL, bearer token, timeout and error mapping.
export { DEFAULT_VPS_MANAGER_URL };
// Bounds a stalled connection so the card shows an error and retry instead of spinning (UI3).
const VPS_MANAGER_TIMEOUT_MILLISECONDS = 60_000;
// The codes this transport gives a request that may have reached the manager without a clear answer (UI6).
const NO_CLEAR_ANSWER_CODES = new Set(["timeout", "unreachable", "invalid_response", "server_error"]);

/** A failed VPS Manager request, carrying the API's closed error code and never vendor text (API9). */
export class VpsManagerError extends Error {
    constructor(readonly code: string, message: string, options?: { cause?: unknown }) {
        super(message, options);
        this.name = "VpsManagerError";
    }
}

/** The manager's base URL from `NEXT_PUBLIC_VPS_MANAGER_URL`: the default when unset, null when it is not a bare HTTPS origin. */
export function vpsManagerBaseUrl(configured: string | undefined, nodeEnv: string | undefined = process.env.NODE_ENV): string | null {
    if (configured === undefined || configured === "") return DEFAULT_VPS_MANAGER_URL;
    return parseBareOrigin(configured, nodeEnv);
}

type ReadResult<T> = { data?: T; error?: unknown; response: Response };
export type VpsManagerClientOptions = { configuredUrl: string | undefined; accessToken: AccessTokenLookup; fetch?: typeof fetch };

/** The typed manager client with the admin's bearer token (API2), and a signal bound by the request timeout;
 * an invalid configured URL fails each request instead of the page. */
export function createVpsManagerClient(options: VpsManagerClientOptions) {
    const baseUrl = vpsManagerBaseUrl(options.configuredUrl);
    const client = createClient<paths>({ baseUrl: baseUrl ?? DEFAULT_VPS_MANAGER_URL, cache: "no-store", credentials: "omit", fetch: options.fetch });
    client.use({ async onRequest({ request }) {
        if (baseUrl === null) throw new VpsManagerError("not_configured", "NEXT_PUBLIC_VPS_MANAGER_URL must be a bare https:// origin.");
        const token = await options.accessToken();
        if (!token) throw new VpsManagerError("unauthenticated", "Sign in again to use the VPS Manager.");
        request.headers.set("Authorization", `Bearer ${token}`);
        return request;
    } });
    const bounded = (signal?: AbortSignal) => {
        const timeout = AbortSignal.timeout(VPS_MANAGER_TIMEOUT_MILLISECONDS);
        return signal ? AbortSignal.any([signal, timeout]) : timeout;
    };
    return { client, bounded };
}

/** Awaits one request and returns its body, or throws a `VpsManagerError` for a problem, timeout, network or parse failure. */
export async function send<T>(request: Promise<ReadResult<T>>): Promise<T> {
    return (await sendForResponse(request)).data;
}

/** Like `send`, but also returns the response so a caller can read its headers. */
export async function sendForResponse<T>(request: Promise<ReadResult<T>>): Promise<{ data: T; response: Response }> {
    let result: ReadResult<T>;
    try {
        result = await request;
    } catch (cause) {
        throw transportError(cause);
    }
    if (result.data !== undefined) return { data: result.data, response: result.response };
    throw problemError(result.error, result.response.status);
}

/** Names the failures fetch and the JSON parser raise; anything else (aborts, bugs) is rethrown unchanged. */
function transportError(cause: unknown): unknown {
    if (cause instanceof DOMException && cause.name === "TimeoutError") return new VpsManagerError("timeout", "The VPS Manager did not answer in time.", { cause });
    if (cause instanceof TypeError) return new VpsManagerError("unreachable", "The VPS Manager could not be reached.", { cause });
    if (cause instanceof SyntaxError) return new VpsManagerError("invalid_response", "The VPS Manager returned an invalid response.", { cause });
    return cause;
}

/** Maps a problem body to its closed code, fixed title and request id; anything else is reported by HTTP status,
 * a 5xx as `server_error` since a write's outcome is then unknown (UI6). */
function problemError(body: unknown, status: number): VpsManagerError {
    const { code, title, requestId } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    if (typeof code !== "string" || typeof title !== "string") {
        return new VpsManagerError(status >= 500 ? "server_error" : "http_error", `The VPS Manager answered HTTP ${status}.`);
    }
    const request = typeof requestId === "string" ? `, request ${requestId}` : "";
    return new VpsManagerError(code, `${title} (${code}${request})`);
}

/** Whether a failed write may still have been applied: no clear answer, or anything that is not a VPS Manager problem (UI6). */
export function mayHaveApplied(error: unknown): boolean {
    return !(error instanceof VpsManagerError) || NO_CLEAR_ANSWER_CODES.has(error.code);
}

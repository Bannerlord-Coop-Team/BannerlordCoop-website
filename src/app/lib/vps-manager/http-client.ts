import createClient from "openapi-fetch";
import { parseBareOrigin } from "@/app/lib/control-plane/origin";
import type { AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { paths } from "./api/schema";
import { isRecord } from "../../../../supabase/functions/_shared/dto-validation";
import { DEFAULT_VPS_MANAGER_URL } from "../../../../supabase/functions/_shared/vps-manager-api";
import { isErrorCode, VpsManagerError } from "./errors";

// The VPS Manager HTTP transport the reads and writes clients share: base URL, bearer token, timeout and error mapping.
// Bounds a stalled connection so the card shows an error and retry instead of spinning (UI3).
const VPS_MANAGER_TIMEOUT_MILLISECONDS = 60_000;
// The shapes a problem's code (snake_case) and request id (a UUID) must have to be shown.
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/u;
const REQUEST_ID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;

/** The manager's base URL from `NEXT_PUBLIC_VPS_MANAGER_URL`: the default when unset, null when it is not a bare HTTPS origin. */
export function vpsManagerBaseUrl(configured: string | undefined, nodeEnv: string | undefined = process.env.NODE_ENV): string | null {
    if (configured === undefined || configured === "") return DEFAULT_VPS_MANAGER_URL;
    return parseBareOrigin(configured, nodeEnv);
}

// What openapi-fetch resolves any request with, read or write.
type FetchResult<T> = { data?: T; error?: unknown; response: Response };
export type VpsManagerClientOptions = { configuredUrl: string | undefined; accessToken: AccessTokenLookup; fetch?: typeof fetch };

/** The typed manager client with the admin's bearer token (API2) and the request timeout on every call;
 * an invalid configured URL fails each request instead of the page. */
export function createVpsManagerClient(options: VpsManagerClientOptions) {
    const baseUrl = vpsManagerBaseUrl(options.configuredUrl);
    const client = createClient<paths>({ baseUrl: baseUrl ?? DEFAULT_VPS_MANAGER_URL, cache: "no-store", credentials: "omit", fetch: options.fetch });
    client.use({ async onRequest({ request }) {
        if (baseUrl === null) throw new VpsManagerError("not_configured", "NEXT_PUBLIC_VPS_MANAGER_URL must be a bare https:// origin.");
        const token = await options.accessToken();
        if (!token) throw new VpsManagerError("unauthenticated", "Sign in again to use the VPS Manager.");
        request.headers.set("Authorization", `Bearer ${token}`);
        return new Request(request, { signal: AbortSignal.any([request.signal, AbortSignal.timeout(VPS_MANAGER_TIMEOUT_MILLISECONDS)]) });
    } });
    return client;
}

/** Awaits one request and returns its body, or throws a `VpsManagerError` for a problem, timeout, network or parse failure. */
export async function send<T>(request: Promise<FetchResult<T>>): Promise<T> {
    return (await sendForResponse(request)).data;
}

/** Like `send`, but also returns the response so a caller can read its headers; a 2xx without a body is `invalid_response`. */
export async function sendForResponse<T>(request: Promise<FetchResult<T>>): Promise<{ data: T; response: Response }> {
    let result: FetchResult<T>;
    try {
        result = await request;
    } catch (cause) {
        throw transportError(cause);
    }
    if (result.data !== undefined) return { data: result.data, response: result.response };
    // A success without a body gives no clear answer, so a write's outcome is unknown (UI6).
    if (result.response.ok) throw new VpsManagerError("invalid_response", "The VPS Manager returned an empty response.");
    throw problemError(result.error, result.response.status);
}

/** Names the failures fetch and the JSON parser raise; anything else (aborts, bugs) is rethrown unchanged. */
function transportError(cause: unknown): unknown {
    if (cause instanceof DOMException && cause.name === "TimeoutError") return new VpsManagerError("timeout", "The VPS Manager did not answer in time.", { cause });
    if (cause instanceof TypeError) return new VpsManagerError("unreachable", "The VPS Manager could not be reached.", { cause });
    if (cause instanceof SyntaxError) return new VpsManagerError("invalid_response", "The VPS Manager returned an invalid response.", { cause });
    return cause;
}

/** Maps a problem body to its closed code, fixed title and request id; anything else, an unknown code included, is reported
 * by HTTP status, a 5xx as `server_error` since a write's outcome is then unknown (UI6). */
function problemError(body: unknown, status: number): VpsManagerError {
    const { code, title, requestId }: Record<string, unknown> = isRecord(body) ? body : {};
    const reference = problemReference(code, requestId);
    if (isErrorCode(code) && typeof title === "string") return new VpsManagerError(code, `${title} (${reference})`);
    const suffix = reference === "" ? "" : ` (${reference})`;
    return new VpsManagerError(status >= 500 ? "server_error" : "http_error", `The VPS Manager answered HTTP ${status}${suffix}.`);
}

/** A problem's code and request id for its message, each kept only when well-formed so no other text reaches the page (API9). */
function problemReference(code: unknown, requestId: unknown): string {
    const parts: string[] = [];
    if (typeof code === "string" && CODE_PATTERN.test(code)) parts.push(code);
    if (typeof requestId === "string" && REQUEST_ID_PATTERN.test(requestId)) parts.push(`request ${requestId}`);
    return parts.join(", ");
}

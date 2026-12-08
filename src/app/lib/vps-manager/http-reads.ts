import createClient from "openapi-fetch";
import { parseBareOrigin } from "@/app/lib/control-plane/origin";
import type { AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { paths } from "./api/schema";
import type { VpsManagerReads } from "./types";

export const DEFAULT_VPS_MANAGER_URL = "https://vps-manager.bannerlordcoop.com";
// Bounds a stalled connection so the card shows an error and retry instead of spinning (UI3).
const VPS_MANAGER_TIMEOUT_MILLISECONDS = 60_000;

/** A failed VPS Manager read, carrying the API's closed error code and never vendor text (API9). */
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
type VpsManagerClientOptions = { configuredUrl: string | undefined; accessToken: AccessTokenLookup; fetch?: typeof fetch };

/** The typed manager client with the admin's bearer token (API2), and a signal bound by the read timeout;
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

/** Implements the website's VPS Manager reads over HTTP (API2). */
export function createHttpVpsManagerReads(options: VpsManagerClientOptions): VpsManagerReads {
    const { client, bounded } = createVpsManagerClient(options);
    const query = (refresh: boolean) => (refresh ? { refresh: true } : {});

    return {
        listProviders: (signal) => send(client.GET("/v1/providers", { signal: bounded(signal) })),
        getProviderHealth: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/health", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        listVps: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/vps", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        getExpenses: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/expenses", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal: bounded(signal),
        })),
        listInvoices: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/invoices", {
            params: { path: { providerId }, query: { ...range, ...query(refresh) } }, signal: bounded(signal),
        })),
        getVps: (providerId, vpsId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/vps/{vpsId}", {
            params: { path: { providerId, vpsId }, query: query(refresh) }, signal: bounded(signal),
        })),
        getVpsHostKeys: (providerId, vpsId, signal) => send(client.GET("/v1/providers/{providerId}/vps/{vpsId}/host-keys", {
            params: { path: { providerId, vpsId } }, signal: bounded(signal),
        })),
        listPlans: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/plans", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        listOrders: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/orders", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
    };
}

/** Awaits one request and returns its body, or throws a `VpsManagerError` for a problem, timeout, network or parse failure. */
export async function send<T>(request: Promise<ReadResult<T>>): Promise<T> {
    let result: ReadResult<T>;
    try {
        result = await request;
    } catch (cause) {
        throw transportError(cause);
    }
    if (result.data !== undefined) return result.data;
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

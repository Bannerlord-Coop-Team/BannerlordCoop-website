import createClient from "openapi-fetch";
import type { AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { paths } from "./api/schema";
import { VpsManagerError, type VpsManagerReads } from "./types";

export const DEFAULT_VPS_MANAGER_URL = "https://vps-manager.bannerlordcoop.com";

/** The manager's base URL: `NEXT_PUBLIC_VPS_MANAGER_URL` when set to an HTTPS (or loopback HTTP) origin, else the default. */
export function vpsManagerBaseUrl(configured = process.env.NEXT_PUBLIC_VPS_MANAGER_URL): string {
    const value = configured?.trim();
    if (!value) return DEFAULT_VPS_MANAGER_URL;
    const url = new URL(value);
    const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
        throw new Error("NEXT_PUBLIC_VPS_MANAGER_URL must be an HTTPS origin.");
    }
    return url.origin;
}

type ReadResult<T> = { data?: T; error?: unknown; response: Response };

/** Implements the website's VPS Manager reads over HTTP with the signed-in admin's Supabase token as bearer (API2). */
export function createHttpVpsManagerReads(options: { baseUrl: string; accessToken: AccessTokenLookup; fetch?: typeof fetch }): VpsManagerReads {
    const client = createClient<paths>({ baseUrl: options.baseUrl, cache: "no-store", credentials: "omit", fetch: options.fetch });
    client.use({ async onRequest({ request }) {
        const token = await options.accessToken();
        if (!token) throw new VpsManagerError("unauthenticated", "Sign in again to read the VPS Manager.", false);
        request.headers.set("Authorization", `Bearer ${token}`);
        return request;
    } });
    const refreshQuery = (refresh: boolean) => (refresh ? { refresh: true } : {});

    return {
        listProviders: (signal) => send(client.GET("/v1/providers", { signal })),
        getProviderHealth: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/health", {
            params: { path: { providerId }, query: refreshQuery(refresh) }, signal,
        })),
        listVps: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/vps", {
            params: { path: { providerId }, query: refreshQuery(refresh) }, signal,
        })),
        getExpenses: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/expenses", {
            params: { path: { providerId }, query: { ...range, ...refreshQuery(refresh) } }, signal,
        })),
        listInvoices: (providerId, range, refresh, signal) => send(client.GET("/v1/providers/{providerId}/invoices", {
            params: { path: { providerId }, query: { ...range, ...refreshQuery(refresh) } }, signal,
        })),
        getBudget: (signal) => send(client.GET("/v1/budget", { signal })),
    };
}

/** Awaits one read and returns its body, or throws a `VpsManagerError` built from the problem response. */
async function send<T>(request: Promise<ReadResult<T>>): Promise<T> {
    let result: ReadResult<T>;
    try {
        result = await request;
    } catch (cause) {
        if (cause instanceof VpsManagerError) throw cause;
        if (cause instanceof DOMException && cause.name === "AbortError") throw cause;
        throw new VpsManagerError("unreachable", "The VPS Manager could not be reached.", true);
    }
    if (result.data !== undefined) return result.data;
    throw problemError(result.error, result.response.status);
}

/** Maps a problem body to an error with its closed code and fixed title; anything else is reported by status. */
function problemError(body: unknown, status: number): VpsManagerError {
    if (typeof body !== "object" || body === null) return new VpsManagerError("http_error", `The VPS Manager answered HTTP ${status}.`, status >= 500);
    const { code, title, retryable } = body as Record<string, unknown>;
    if (typeof code !== "string" || typeof title !== "string") {
        return new VpsManagerError("http_error", `The VPS Manager answered HTTP ${status}.`, status >= 500);
    }
    return new VpsManagerError(code, `${title} (${code})`, retryable === true);
}

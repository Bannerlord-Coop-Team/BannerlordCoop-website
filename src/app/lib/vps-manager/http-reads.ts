import createClient from "openapi-fetch";
import { parseBareOrigin } from "@/app/lib/control-plane/origin";
import type { AccessTokenLookup } from "@/app/lib/supabase/access-token";
import type { paths } from "./api/schema";
import { DEFAULT_VPS_MANAGER_URL } from "../../../../supabase/functions/_shared/vps-manager-data";
import type { VpsManagerReads } from "./types";

export { DEFAULT_VPS_MANAGER_URL };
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

/** Implements the website's VPS Manager reads over HTTP with the signed-in admin's Supabase token as bearer (API2);
 * an invalid configured URL fails each read instead of the page. */
export function createHttpVpsManagerReads(options: { configuredUrl: string | undefined; accessToken: AccessTokenLookup; fetch?: typeof fetch }): VpsManagerReads {
    const baseUrl = vpsManagerBaseUrl(options.configuredUrl);
    const client = createClient<paths>({ baseUrl: baseUrl ?? DEFAULT_VPS_MANAGER_URL, cache: "no-store", credentials: "omit", fetch: options.fetch });
    client.use({ async onRequest({ request }) {
        if (baseUrl === null) throw new VpsManagerError("not_configured", "NEXT_PUBLIC_VPS_MANAGER_URL must be a bare https:// origin.");
        const token = await options.accessToken();
        if (!token) throw new VpsManagerError("unauthenticated", "Sign in again to read the VPS Manager.");
        request.headers.set("Authorization", `Bearer ${token}`);
        return request;
    } });
    const query = (refresh: boolean) => (refresh ? { refresh: true } : {});
    const bounded = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(VPS_MANAGER_TIMEOUT_MILLISECONDS)]);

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
        getInvoicePdf: async (providerId, invoiceId, signal) => {
            const { data, response } = await sendForResponse(client.GET("/v1/providers/{providerId}/invoices/{invoiceId}/pdf", {
                params: { path: { providerId, invoiceId } }, parseAs: "blob", signal: bounded(signal),
            }));
            return { blob: data, filename: attachmentFilename(response.headers.get("content-disposition"), invoiceId) };
        },
        getBalance: (providerId, refresh, signal) => send(client.GET("/v1/providers/{providerId}/balance", {
            params: { path: { providerId }, query: query(refresh) }, signal: bounded(signal),
        })),
        listAuditEvents: (auditQuery, signal) => send(client.GET("/v1/audit-events", { params: { query: auditQuery }, signal: bounded(signal) })),
    };
}

/** Awaits one read and returns its body, or throws a `VpsManagerError` for a problem, timeout, network or parse failure. */
async function send<T>(request: Promise<ReadResult<T>>): Promise<T> {
    return (await sendForResponse(request)).data;
}

/** Like `send`, but also returns the response so a caller can read its headers. */
async function sendForResponse<T>(request: Promise<ReadResult<T>>): Promise<{ data: T; response: Response }> {
    let result: ReadResult<T>;
    try {
        result = await request;
    } catch (cause) {
        throw transportError(cause);
    }
    if (result.data !== undefined) return { data: result.data, response: result.response };
    throw problemError(result.error, result.response.status);
}

/** The manager's sanitized `Content-Disposition` file name, else one built from the invoice id (BIL2). */
function attachmentFilename(contentDisposition: string | null, invoiceId: string): string {
    const name = /filename="([A-Za-z0-9._-]+)"/u.exec(contentDisposition ?? "")?.[1];
    return name ?? `invoice-${invoiceId.replace(/[^A-Za-z0-9._-]/gu, "_")}.pdf`;
}

/** Names the failures fetch and the JSON parser raise; anything else (aborts, bugs) is rethrown unchanged. */
function transportError(cause: unknown): unknown {
    if (cause instanceof DOMException && cause.name === "TimeoutError") return new VpsManagerError("timeout", "The VPS Manager did not answer in time.", { cause });
    if (cause instanceof TypeError) return new VpsManagerError("unreachable", "The VPS Manager could not be reached.", { cause });
    if (cause instanceof SyntaxError) return new VpsManagerError("invalid_response", "The VPS Manager returned an invalid response.", { cause });
    return cause;
}

/** Maps a problem body to its closed code, fixed title and request id; anything else is reported by HTTP status. */
function problemError(body: unknown, status: number): VpsManagerError {
    const { code, title, requestId } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    if (typeof code !== "string" || typeof title !== "string") return new VpsManagerError("http_error", `The VPS Manager answered HTTP ${status}.`);
    const request = typeof requestId === "string" ? `, request ${requestId}` : "";
    return new VpsManagerError(code, `${title} (${code}${request})`);
}

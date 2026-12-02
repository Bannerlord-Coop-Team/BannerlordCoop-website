import type { ControlPlaneCall, RegionRequestNotifier } from "./region-request-notification.ts";
import { verifyWebsiteSessionContext } from "./session-context.ts";
import { readWebsiteAccountLabels, websiteAccountId, WEBSITE_ACCOUNT_LABEL_RPC } from "./website-account-labels.ts";

const MAXIMUM_REQUEST_BYTES = 64 * 1024;
const MAXIMUM_AUTH_RESPONSE_BYTES = 512 * 1024;
const MAXIMUM_UPSTREAM_RESPONSE_BYTES = 8 * 1_048_576;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAXIMUM_AUTH_TIMEOUT_MILLISECONDS = 30_000;
const MAXIMUM_UPSTREAM_TIMEOUT_MILLISECONDS = 65_000;
export const CONTROL_PLANE_ADMIN_UPSTREAM_TIMEOUT_MILLISECONDS = 65_000;

export type ControlPlaneAdminHandlerOptions = {
    allowedOrigins: readonly string[];
    supabaseUrl: string;
    supabasePublishableKey: string;
    supabaseServiceRoleKey?: string;
    controlPlaneAdminUrl: string;
    fetchImplementation?: typeof fetch;
    authTimeoutMilliseconds?: number;
    upstreamTimeoutMilliseconds?: number;
    /** Handles `notify-region-request`; absent when SMTP is not configured. */
    notifyRegionRequest?: RegionRequestNotifier;
};
type UpstreamReply = { kind: "unreachable" } | { kind: "invalid" } | { kind: "ok"; status: number; text: string; body: unknown; retryAfter: string | null };

/** Authenticates every request and forwards reads to the authoritative control plane. */
export function createControlPlaneAdminHandler(options: ControlPlaneAdminHandlerOptions) {
    const allowedOrigins = new Set(options.allowedOrigins.map(validateOrigin));
    if (allowedOrigins.size === 0 || allowedOrigins.size !== options.allowedOrigins.length) {
        throw new Error("CONTROL_PLANE_WEB_ORIGINS must contain unique HTTPS origins");
    }
    const supabaseOrigin = validateOrigin(options.supabaseUrl);
    const userEndpoint = new URL("/auth/v1/user", supabaseOrigin);
    const accountLabelsEndpoint = new URL(`/rest/v1/rpc/${WEBSITE_ACCOUNT_LABEL_RPC}`, supabaseOrigin);
    const upstreamEndpoint = new URL("/v1/admin/control-plane", validateOrigin(options.controlPlaneAdminUrl));
    if (options.supabasePublishableKey.length < 20 || options.supabasePublishableKey.length > 4_096) {
        throw new Error("Supabase publishable key is invalid");
    }
    const fetchImplementation = options.fetchImplementation ?? fetch;
    const authTimeoutMilliseconds = boundedTimeout(
        options.authTimeoutMilliseconds ?? 10_000,
        MAXIMUM_AUTH_TIMEOUT_MILLISECONDS,
    );
    const upstreamTimeoutMilliseconds = boundedTimeout(
        options.upstreamTimeoutMilliseconds ?? CONTROL_PLANE_ADMIN_UPSTREAM_TIMEOUT_MILLISECONDS,
        MAXIMUM_UPSTREAM_TIMEOUT_MILLISECONDS,
    );
    const serviceRoleKey = options.supabaseServiceRoleKey;

    return async (request: Request): Promise<Response> => {
        const origin = request.headers.get("origin");
        if (origin !== null && !allowedOrigins.has(origin)) {
            return errorResponse(403, "origin_forbidden", "The request origin is not allowed.", false);
        }
        const cors = origin === null ? {} : corsHeaders(origin);
        if (request.method === "OPTIONS") {
            if (origin === null) return errorResponse(400, "origin_required", "An Origin header is required.", false);
            return new Response(null, { status: 204, headers: { ...cors, "cache-control": "no-store" } });
        }
        if (request.method !== "POST") {
            return errorResponse(405, "method_not_allowed", "Only POST is allowed.", false, cors);
        }
        if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
            return errorResponse(415, "content_type_required", "JSON content is required.", false, cors);
        }
        const token = bearerToken(request.headers.get("authorization"));
        if (token === null) {
            return errorResponse(401, "unauthenticated", "Authentication is required.", false, cors);
        }

        let raw: string;
        try {
            raw = await readBoundedText(request, MAXIMUM_REQUEST_BYTES);
        } catch (error) {
            if (error instanceof ResponseTooLargeError) {
                return errorResponse(413, "request_too_large", "The request is too large.", false, cors);
            }
            return errorResponse(400, "invalid_request", "The request is invalid.", false, cors);
        }
        const envelope = validateEnvelope(raw);
        if (envelope === null) {
            return errorResponse(400, "invalid_request", "The request is invalid.", false, cors);
        }
        const { requestId } = envelope;

        const authenticationStarted = performance.now();
        let user: unknown;
        const authentication = new AbortController();
        const authSignal = AbortSignal.any([authentication.signal, AbortSignal.timeout(authTimeoutMilliseconds)]);
        try {
            const userRead = (async () => {
                const authResponse = await fetchImplementation(userEndpoint, {
                    method: "GET", redirect: "error",
                    headers: { apikey: options.supabasePublishableKey, authorization: `Bearer ${token}` },
                    signal: authSignal,
                });
                if (authSignal.aborted || !authResponse.ok) {
                    void authResponse.body?.cancel().catch(() => undefined);
                    throw new Error("Invalid identity");
                }
                const value: unknown = JSON.parse(await readBoundedText(authResponse, MAXIMUM_AUTH_RESPONSE_BYTES, authSignal));
                if (!isRecord(value) || typeof value.id !== "string") throw new Error("Invalid identity");
                return { ...value, id: value.id };
            })();
            [user] = await Promise.all([
                userRead,
                verifyWebsiteSessionContext({ supabaseUrl: options.supabaseUrl, key: options.supabasePublishableKey,
                    authorization: `Bearer ${token}`, userId: userRead.then(value => value.id), action: "control-plane-admin",
                    requestId, fetch: fetchImplementation, signal: authSignal }),
            ]);
        } catch {
            return envelopeError(401, requestId, "unauthenticated", "Authentication is required.", false, cors);
        } finally {
            authentication.abort();
        }
        if (!isRecord(user) || !isRecord(user.app_metadata) || user.app_metadata.role !== "Admin") {
            return envelopeError(403, requestId, "forbidden", "Administrator access is required.", false, cors);
        }

        // Sends one envelope to the control plane and reads its bounded JSON reply.
        const callUpstream = async (body: string): Promise<UpstreamReply> => {
            let upstream: Response;
            try {
                upstream = await fetchImplementation(upstreamEndpoint, {
                    method: "POST",
                    redirect: "error",
                    headers: {
                        authorization: `Bearer ${token}`,
                        "content-type": "application/json",
                    },
                    body,
                    signal: AbortSignal.timeout(upstreamTimeoutMilliseconds),
                });
            } catch {
                return { kind: "unreachable" };
            }
            try {
                const text = await readBoundedText(upstream, MAXIMUM_UPSTREAM_RESPONSE_BYTES);
                const body: unknown = JSON.parse(text);
                const retryAfter = upstream.status === 429 ? upstream.headers.get("retry-after") : null;
                return { kind: "ok", status: upstream.status, text, body, retryAfter };
            } catch {
                return { kind: "invalid" };
            }
        };

        if (envelope.operation === "notify-region-request") {
            return notifyRegionRequest(envelope, callUpstream, cors);
        }

        if (["claim-region-request-notification", "release-region-request-notification", "send-region-request-notification"].includes(envelope.operation)) {
            return envelopeError(400, requestId, "invalid_request", "The request is invalid.", false, cors);
        }

        const upstreamStarted = performance.now();
        const authenticationMilliseconds = Math.round(upstreamStarted - authenticationStarted);
        const reply = await callUpstream(raw);
        const upstreamMilliseconds = Math.round(performance.now() - upstreamStarted);
        if (reply.kind === "unreachable") {
            return envelopeError(502, requestId, "control_plane_unavailable", "The control plane could not be reached.", true, cors);
        }
        if (reply.kind === "invalid") {
            return envelopeError(502, requestId, "invalid_response", "The control plane returned an invalid response.", true, cors);
        }
        let text = reply.text;
        if (envelope.operation === "region-requests" && reply.status >= 200 && reply.status < 300) {
            const projected = projectRegionRequestPage(reply.body, requestId);
            if (projected === null) {
                return envelopeError(502, requestId, "invalid_response", "The control plane returned an invalid response.", true, cors);
            }
            const { result } = projected;
            const labels = await requesterLabels(result.items.map(item => item.discordUserId));
            const items = result.items.map(item => {
                const accountId = websiteAccountId(item.discordUserId);
                return { ...item, requesterLabel: accountId === null ? item.discordUserId : labels[accountId] ?? null };
            });
            text = JSON.stringify({ ...projected, result: { ...result, items } });
        }
        return new Response(text, {
            status: reply.status,
            headers: {
                ...cors, "cache-control": "no-store", "content-type": "application/json",
                ...(reply.retryAfter === null ? {} : { "retry-after": reply.retryAfter }),
                "server-timing": `edge_auth;dur=${authenticationMilliseconds}, control_plane;dur=${upstreamMilliseconds}`,
            },
        });
    };

    async function requesterLabels(principals: readonly string[]): Promise<Record<string, string>> {
        if (!serviceRoleKey) return {};
        return readWebsiteAccountLabels(principals, async params => {
            const signal = AbortSignal.timeout(4_000);
            const response = await fetchImplementation(accountLabelsEndpoint, {
                method: "POST", redirect: "error", cache: "no-store",
                headers: { apikey: serviceRoleKey, authorization: `Bearer ${serviceRoleKey}`, "content-type": "application/json" },
                body: JSON.stringify(params), signal,
            });
            if (!response.ok) {
                void response.body?.cancel().catch(() => undefined);
                throw new Error("Website account labels unavailable");
            }
            return JSON.parse(await readBoundedText(response, MAXIMUM_AUTH_RESPONSE_BYTES, signal));
        }).catch(() => ({}));
    }

    // Dispatches `notify-region-request` to the notifier and wraps its outcome in the response envelope.
    async function notifyRegionRequest(
        envelope: Envelope,
        callUpstream: (body: string) => Promise<UpstreamReply>,
        cors: Record<string, string>,
    ): Promise<Response> {
        const { requestId } = envelope;
        const input = envelope.input;
        if (!isRecord(input) || Object.keys(input).some(key => key !== "requestId" && key !== "expectedNotifiedAt")
            || typeof input.requestId !== "string" || !REQUEST_ID.test(input.requestId)
            || (input.expectedNotifiedAt != null && (typeof input.expectedNotifiedAt !== "string"
                || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(input.expectedNotifiedAt)
                || !Number.isFinite(Date.parse(input.expectedNotifiedAt))))) {
            return envelopeError(400, requestId, "invalid_request", "The notification request is invalid.", false, cors);
        }
        const id = input.requestId.toLowerCase();
        if ("expectedNotifiedAt" in input || options.notifyRegionRequest !== undefined) {
            const expectedNotifiedAt = input.expectedNotifiedAt ?? null;
            const reply = await callUpstream(JSON.stringify({ version: 1, requestId, operation: "send-region-request-notification",
                input: { requestId: id, expectedNotifiedAt } }));
            if (reply.kind !== "ok") {
                return envelopeError(502, requestId, "control_plane_unavailable", "The notification outcome could not be confirmed. Refresh the request list.", true, cors);
            }
            const failure = isRecord(reply.body) && reply.body.ok === false ? reply.body.error : null;
            const missing = isRecord(failure) && ["invalid_request", "notifications_unavailable"].includes(String(failure.code));
            if (expectedNotifiedAt !== null || !missing) {
                if (reply.status < 300) {
                    const body = reply.body;
                    if (!isRecord(body) || body.ok !== true || body.requestId !== requestId || !isRecord(body.result)
                        || body.result.requestId !== id || typeof body.result.notifiedAt !== "string" || typeof body.result.sent !== "boolean") {
                        return envelopeError(502, requestId, "invalid_response", "The notification outcome could not be confirmed. Refresh the request list.", true, cors);
                    }
                    return Response.json({ version: 1, requestId, ok: true, result: {
                        requestId: id, notifiedAt: body.result.notifiedAt, sent: body.result.sent,
                    } }, { headers: { ...cors, "cache-control": "no-store" } });
                }
                const message = isRecord(failure) && typeof failure.message === "string" ? failure.message : "The requester could not be notified.";
                const code = isRecord(failure) && typeof failure.code === "string" ? failure.code : "notification_failed";
                return envelopeError(reply.status, requestId, code, message, isRecord(failure) && failure.retryable === true, cors);
            }
        }
        if (options.notifyRegionRequest === undefined) {
            return envelopeError(503, requestId, "notifications_unavailable", "Email notifications are not configured.", false, cors);
        }
        const call: ControlPlaneCall = async (operation, input) => {
            const reply = await callUpstream(JSON.stringify({ version: 1, requestId: crypto.randomUUID(), operation, input }));
            if (reply.kind !== "ok") throw new Error("The control plane could not be reached.");
            return { status: reply.status, body: reply.body };
        };
        let outcome: Awaited<ReturnType<RegionRequestNotifier>>;
        try {
            outcome = await options.notifyRegionRequest({ requestId: id }, call);
        } catch {
            return envelopeError(502, requestId, "control_plane_unavailable", "The control plane could not be reached.", true, cors);
        }
        if (!outcome.ok) {
            const { code, message, retryable } = outcome.error;
            return envelopeError(outcome.status, requestId, code, message, retryable, cors);
        }
        return Response.json(
            { version: 1, requestId, ok: true, result: outcome.result },
            { headers: { ...cors, "cache-control": "no-store" } },
        );
    }
}

/** Projects the page for admins and keeps the stored notification address behind the relay. */
function projectRegionRequestPage(body: unknown, requestId: string) {
    if (!isRecord(body) || body.version !== 1 || body.requestId !== requestId || body.ok !== true || !isRecord(body.result)) return null;
    const { items, nextCursor } = body.result;
    if (!Array.isArray(items) || (nextCursor !== null && typeof nextCursor !== "string")) return null;
    const requests = [];
    for (const item of items) {
        if (!isRecord(item)) return null;
        const { requestId, discordUserId, region, createdAt, allocatedRegions, notifiedAt, requesterEmail } = item;
        if (typeof requestId !== "string" || typeof discordUserId !== "string" || typeof region !== "string"
            || typeof createdAt !== "string" || !Array.isArray(allocatedRegions)
            || !allocatedRegions.every(value => typeof value === "string")
            || (notifiedAt !== null && typeof notifiedAt !== "string")
            || (requesterEmail !== null && typeof requesterEmail !== "string")) return null;
        requests.push({ requestId, discordUserId, region, createdAt, allocatedRegions, notifiedAt, canNotify: requesterEmail !== null });
    }
    return { version: 1, requestId, ok: true, result: { items: requests, nextCursor } };
}

function validateOrigin(raw: string): string {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
        throw new Error("Configured origin is invalid");
    }
    return url.origin;
}

function boundedTimeout(value: number, maximum: number) {
    if (!Number.isSafeInteger(value) || value < 1_000 || value > maximum) throw new Error("Timeout is invalid");
    return value;
}

function bearerToken(header: string | null) {
    if (header === null || !header.startsWith("Bearer ")) return null;
    const token = header.slice(7);
    return token.length >= 20 && token.length <= 8_192 && !/\s/u.test(token) ? token : null;
}

type Envelope = { requestId: string; operation: string; input: unknown };

// Reads the closed request envelope fields the proxy needs, or null when malformed.
function validateEnvelope(raw: string): Envelope | null {
    let value: unknown;
    try {
        value = JSON.parse(raw);
    } catch {
        return null;
    }
    if (!isRecord(value) || value.version !== 1 || typeof value.operation !== "string") return null;
    if (value.operation.length < 1 || value.operation.length > 64) return null;
    if (typeof value.requestId !== "string" || !REQUEST_ID.test(value.requestId)) return null;
    return { requestId: value.requestId, operation: value.operation, input: value.input };
}

function corsHeaders(origin: string) {
    return {
        "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
        "access-control-allow-methods": "POST, OPTIONS",
        "access-control-allow-origin": origin,
        "access-control-expose-headers": "retry-after",
        "access-control-max-age": "600",
        vary: "Origin",
    };
}

function errorResponse(
    status: number,
    code: string,
    message: string,
    retryable: boolean,
    headers: Record<string, string> = {},
) {
    return Response.json(
        { ok: false, error: { code, message, retryable } },
        { status, headers: { ...headers, "cache-control": "no-store" } },
    );
}

function envelopeError(
    status: number,
    requestId: string,
    code: string,
    message: string,
    retryable: boolean,
    headers: Record<string, string>,
) {
    return Response.json(
        { version: 1, requestId, ok: false, error: { code, message, retryable } },
        { status, headers: { ...headers, "cache-control": "no-store" } },
    );
}

async function readBoundedText(response: Request | Response, maximumBytes: number, signal?: AbortSignal) {
    const declaredLength = response.headers.get("content-length");
    if (declaredLength !== null && Number(declaredLength) > maximumBytes) throw new ResponseTooLargeError();
    if (response.body === null) return "";
    signal?.throwIfAborted();
    const reader = response.body.getReader();
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal?.addEventListener("abort", cancel, { once: true });
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            if (done) break;
            total += value.byteLength;
            if (total > maximumBytes) {
                await reader.cancel();
                throw new ResponseTooLargeError();
            }
            chunks.push(value);
        }
    } finally {
        signal?.removeEventListener("abort", cancel);
        reader.releaseLock();
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder().decode(bytes);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

class ResponseTooLargeError extends Error {}

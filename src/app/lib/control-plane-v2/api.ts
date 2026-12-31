import "server-only";
import { isAuthApiError } from "@supabase/supabase-js";
import { sameOriginRequest, sameOriginSubmission } from "@/app/lib/auth/same-origin";
import { getSupabaseServerReadSession } from "@/app/lib/supabase/server";
import { parseServerGuid, type V2ErrorCode } from "./contract";
import { controlPlaneV2Origin } from "./origin";

/** Just above the API's own 90-second limit for one call to a game host, so its answer wins. */
const API_TIMEOUT_MILLISECONDS = 100_000;

export type V2Caller = { serverGuid: string; accessToken: string };

/** The absolute API address of one server's sub-resource; an empty path is the server itself. */
export function v2Endpoint(serverGuid: string, path: string): string {
    return v2Address(`servers/${serverGuid}${path && `/${path}`}`);
}

/** The absolute address of an API route. */
function v2Address(route: string): string {
    const origin = controlPlaneV2Origin();
    if (origin === null) throw new Error("Control Plane V2 is not configured.");
    return `${origin}/v2/${route}`;
}

/** An error reply in the API's own shape, so the browser handles both the same way. */
export function v2Error(status: number, code: V2ErrorCode): Response {
    return Response.json({ error_code: code }, { status, headers: { "cache-control": "no-store" } });
}

/** Calls the API about one server as the signed-in user. */
export function callV2({ serverGuid, accessToken }: V2Caller, path: string, init: RequestInit & { duplex?: "half" } = {}): Promise<Response> {
    return fetchV2(v2Endpoint(serverGuid, path), { ...init, headers: { ...init.headers, authorization: `Bearer ${accessToken}` } });
}

/** The servers the signed-in user owns or manages. */
export function listMyV2Servers(accessToken: string): Promise<Response> {
    return fetchV2(v2Address("servers"), { headers: { authorization: `Bearer ${accessToken}` } });
}

/** Creates the signed-in user's server. */
export function createV2Server(accessToken: string, newServer: string): Promise<Response> {
    return fetchV2(v2Address("servers"), { method: "POST", body: newServer, headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" } });
}

/** Whether the signed-in user may have a server. */
export function readV2Funding(accessToken: string): Promise<Response> {
    return fetchV2(v2Address("funding"), { headers: { authorization: `Bearer ${accessToken}` } });
}

/** The Regions a new server can go to. */
export function listV2Regions(accessToken: string): Promise<Response> {
    return fetchV2(v2Address("regions"), { headers: { authorization: `Bearer ${accessToken}` } });
}

/** Hands the browser the API's answer unchanged. */
export function forwardV2(reply: Response): Response {
    return new Response(reply.body, {
        status: reply.status,
        headers: { "cache-control": "no-store", "content-type": reply.headers.get("content-type") ?? "application/json" },
    });
}

/** One page of the public servers. The API limits each visitor by the address `forwardedFor` ends with. */
export function listPublicV2Servers(page: number, forwardedFor: string | null): Promise<Response> {
    return fetchV2(v2Address(`public-servers?page=${page}`), { headers: forwardedFor === null ? {} : { "x-forwarded-for": forwardedFor } });
}

/** Calls the API; one that cannot be reached answers like any other error. */
async function fetchV2(address: string, init: RequestInit): Promise<Response> {
    try {
        return await fetch(address, {
            ...init,
            cache: "no-store",
            redirect: "manual",
            signal: AbortSignal.timeout(API_TIMEOUT_MILLISECONDS),
        });
    } catch (error) {
        console.error("Control Plane V2 could not be reached", error);
        return v2Error(502, "UNAVAILABLE");
    }
}

/** Resolves who is calling a browser route and for which server, or the refusal to send. */
export async function readV2Caller(request: Request, rawServerGuid: string): Promise<V2Caller | Response> {
    const serverGuid = parseServerGuid(rawServerGuid);
    if (serverGuid === null) return v2Error(404, "NOT_FOUND");
    const accessToken = await readV2AccessToken(request);
    return accessToken instanceof Response ? accessToken : { serverGuid, accessToken };
}

/** The token of the user calling a browser route, or the refusal to send. The API verifies the token itself. */
export async function readV2AccessToken(request: Request): Promise<string | Response> {
    const sameOrigin = request.method === "GET" ? sameOriginRequest(request) : sameOriginSubmission(request.headers);
    if (controlPlaneV2Origin() === null || !sameOrigin) return v2Error(404, "NOT_FOUND");
    const session = await readSession();
    return session ? session.access_token : v2Error(401, "UNAUTHENTICATED");
}

/** The visitor's sign-in; null without one, or when it ended elsewhere, as signing out on every device does. */
async function readSession() {
    try {
        return (await getSupabaseServerReadSession()).session;
    } catch (error) {
        if (isAuthApiError(error)) return null;
        throw error;
    }
}

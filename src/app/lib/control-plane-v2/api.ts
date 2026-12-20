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
    const origin = controlPlaneV2Origin();
    if (origin === null) throw new Error("Control Plane V2 is not configured.");
    return `${origin}/v2/servers/${serverGuid}${path && `/${path}`}`;
}

/** An error reply in the API's own shape, so the browser handles both the same way. */
export function v2Error(status: number, code: V2ErrorCode): Response {
    return Response.json({ error_code: code }, { status, headers: { "cache-control": "no-store" } });
}

/** Calls the API as the signed-in user; an API that cannot be reached answers like any other error. */
export async function callV2({ serverGuid, accessToken }: V2Caller, path: string, init: RequestInit & { duplex?: "half" } = {}): Promise<Response> {
    try {
        return await fetch(v2Endpoint(serverGuid, path), {
            ...init,
            headers: { ...init.headers, authorization: `Bearer ${accessToken}` },
            cache: "no-store",
            redirect: "manual",
            signal: AbortSignal.timeout(API_TIMEOUT_MILLISECONDS),
        });
    } catch (error) {
        console.error("Control Plane V2 could not be reached", error);
        return v2Error(502, "UNAVAILABLE");
    }
}

/** Resolves who is calling a browser route and for which server, or the refusal to send. The API verifies the token itself. */
export async function readV2Caller(request: Request, rawServerGuid: string): Promise<V2Caller | Response> {
    const serverGuid = parseServerGuid(rawServerGuid);
    const sameOrigin = request.method === "GET" ? sameOriginRequest(request) : sameOriginSubmission(request.headers);
    if (controlPlaneV2Origin() === null || serverGuid === null || !sameOrigin) return v2Error(404, "NOT_FOUND");
    const session = await readSession();
    return session ? { serverGuid, accessToken: session.access_token } : v2Error(401, "UNAUTHENTICATED");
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

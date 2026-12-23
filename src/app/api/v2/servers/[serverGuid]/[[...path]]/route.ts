import { callV2, readV2Caller, v2Error } from "@/app/lib/control-plane-v2/api";
import { V2_CONFIG_FILES } from "@/app/lib/control-plane-v2/contract";

export const dynamic = "force-dynamic";

const CONFIG = `config/(?:${V2_CONFIG_FILES.join("|").replaceAll(".", "\\.")})`;
/** The only API calls the server page makes; everything else is not found. */
const ALLOWED: Readonly<Record<string, RegExp>> = {
    GET: new RegExp(`^(?:status|log|saves|mods|move|backups|backups/[0-9a-f-]{36}/download|${CONFIG})?$`, "u"),
    PUT: new RegExp(`^(?:name|visibility|maintenance|password|uploads/[0-9a-f-]{36}|${CONFIG})$`, "u"),
    POST: /^(?:start|stop|restart|campaign\/(?:select|new)|saves\/export|update|backup|restore|hibernate|wake|move|recover)$/u,
    PATCH: /^mods$/u,
    DELETE: /^(?:saves|mods)?$/u,
};

type Context = { params: Promise<{ serverGuid: string; path?: string[] }> };

/** Forwards one allowed call as the signed-in user and returns the API's answer unchanged. */
async function relay(request: Request, context: Context): Promise<Response> {
    const { serverGuid, path: segments = [] } = await context.params;
    const path = segments.join("/");
    if (!ALLOWED[request.method].test(path)) return v2Error(404, "NOT_FOUND");
    const caller = await readV2Caller(request, serverGuid);
    if (caller instanceof Response) return caller;

    // A piece of a file streams through as it is; its address says where it belongs.
    const isPiece = path.startsWith("uploads/");
    const target = isPiece ? path + new URL(request.url).search : path;
    const contentType = isPiece ? "application/octet-stream" : "application/json";
    const body = isPiece ? request.body : await request.text();
    const reply = await callV2(caller, target, {
        method: request.method,
        ...(body ? { body, duplex: "half", headers: { "content-type": contentType } } : {}),
    });
    return new Response(reply.body, {
        status: reply.status,
        headers: { "cache-control": "no-store", "content-type": reply.headers.get("content-type") ?? "application/json" },
    });
}

export { relay as DELETE, relay as GET, relay as PATCH, relay as POST, relay as PUT };

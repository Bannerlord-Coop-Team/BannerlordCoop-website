import { callV2, readV2Caller, v2Error } from "@/app/lib/control-plane-v2/api";
import { isFromEntry } from "@/app/lib/control-plane-v2/console-entry";
import { issueConsoleTicket } from "@/app/lib/control-plane-v2/console-ticket";
import { V2_CONFIG_FILES, V2_MAX_FILE_BYTES } from "@/app/lib/control-plane-v2/contract";

export const dynamic = "force-dynamic";

const CONFIG = `config/(?:${V2_CONFIG_FILES.join("|").replaceAll(".", "\\.")})`;
/** The only API calls the server page makes; everything else is not found. */
const ALLOWED: Readonly<Record<string, RegExp>> = {
    GET: new RegExp(`^(?:status|console|saves|backups|backups/[0-9a-f-]{36}/download|${CONFIG})?$`, "u"),
    PUT: new RegExp(`^(?:visibility|saves|${CONFIG})$`, "u"),
    POST: /^(?:start|stop|restart|update|backup|restore|hibernate|wake|move|recover|saves)$/u,
    DELETE: /^(?:saves)?$/u,
};

type Context = { params: Promise<{ serverGuid: string; path?: string[] }> };

/** Forwards one allowed call as the signed-in user and returns the API's answer unchanged; the console entry gets a ticket instead. */
async function relay(request: Request, context: Context): Promise<Response> {
    const { serverGuid, path: segments = [] } = await context.params;
    const path = segments.join("/");
    if (!ALLOWED[request.method].test(path)) return v2Error(404, "NOT_FOUND");
    if (path === "console" && !isFromEntry(request)) return v2Error(404, "NOT_FOUND");
    const caller = await readV2Caller(request, serverGuid);
    if (caller instanceof Response) return caller;
    if (path === "console") return issueConsoleTicket(caller);

    const upload = path === "saves" && (request.method === "POST" || request.method === "PUT");
    if (upload && Number(request.headers.get("content-length")) > V2_MAX_FILE_BYTES) return v2Error(400, "INVALID_REQUEST");
    const body = upload ? encodeUpload(new URL(request.url).searchParams.get("file_name") ?? "", request.body) : await request.text();
    const reply = await callV2(caller, path, {
        method: request.method,
        ...(body ? { body, duplex: "half", headers: { "content-type": "application/json" } } : {}),
    });
    return new Response(reply.body, {
        status: reply.status,
        headers: { "cache-control": "no-store", "content-type": reply.headers.get("content-type") ?? "application/json" },
    });
}

/** Wraps raw file bytes in the API's base64 JSON as they stream through, so a large save never sits in Worker memory. */
function encodeUpload(fileName: string, file: ReadableStream<Uint8Array> | null): ReadableStream<Uint8Array> {
    let rest: Uint8Array = new Uint8Array();
    return (file ?? new Blob().stream()).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        start(out) {
            out.enqueue(Buffer.from(`{"file_name":${JSON.stringify(fileName)},"content_base64":"`));
        },
        transform(chunk, out) {
            const bytes = Buffer.concat([rest, chunk]);
            // Base64 joins cleanly only at multiples of three bytes.
            const whole = bytes.length - bytes.length % 3;
            out.enqueue(Buffer.from(bytes.toString("base64", 0, whole)));
            rest = bytes.subarray(whole);
        },
        flush(out) {
            out.enqueue(Buffer.from(`${Buffer.from(rest).toString("base64")}"}`));
        },
    }));
}

export { relay as DELETE, relay as GET, relay as POST, relay as PUT };

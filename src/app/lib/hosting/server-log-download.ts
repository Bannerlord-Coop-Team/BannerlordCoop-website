import { sameOriginRequest } from "../auth/same-origin";
import { fetchMyServersEdge } from "../control-plane/transport";
import { myServersEndpoint } from "./my-servers";
import { requireServerLogPartFilename, serverLogDownloadHeaders, type ServerLogPartFilename } from "../../../../supabase/functions/_shared/server-log-contract";

const SERVER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

type DownloadDependencies = {
    getViewer: () => Promise<{ user: { id: string } | null; accessToken: string | null }>;
    fetchEdge?: typeof fetchMyServersEdge;
};

function failure(status: number) {
    return new Response(status === 404 ? "No game log file is available." : "The log could not be downloaded.", {
        status, headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" },
    });
}

export function createServerLogDownloadHandler({ getViewer, fetchEdge = fetchMyServersEdge }: DownloadDependencies) {
    return async (request: Request, context: { params: Promise<{ serverId: string }> }): Promise<Response> => {
        if (!sameOriginRequest(request)) return failure(404);
        const { serverId } = await context.params;
        const query = new URL(request.url).searchParams;
        if (!SERVER_ID.test(serverId) || [...query.keys()].some(key => key !== "filename") || query.getAll("filename").length > 1) {
            return failure(400);
        }
        let filename: ServerLogPartFilename | undefined;
        try {
            const name = query.get("filename");
            if (name !== null) filename = requireServerLogPartFilename(name);
        } catch { return failure(400); }

        let upstream: Response;
        try {
            const { user, accessToken } = await getViewer();
            if (!user || !accessToken) return failure(401);
            const { endpoint, publishableKey } = myServersEndpoint();
            endpoint.searchParams.set("resource", filename === undefined ? "download-server-log" : "download-server-log-part");
            endpoint.searchParams.set("serverId", serverId);
            if (filename !== undefined) endpoint.searchParams.set("filename", filename);
            upstream = await fetchEdge(endpoint, {
                headers: { authorization: "Bearer " + accessToken, apikey: publishableKey, accept: "application/octet-stream" },
                cache: "no-store", redirect: "error", signal: request.signal,
            });
        } catch { return failure(502); }

        if (!upstream.ok || upstream.body === null) {
            await upstream.body?.cancel().catch(() => undefined);
            return failure([401, 404, 409, 429, 503].includes(upstream.status) ? upstream.status : 502);
        }
        let byteSize: number;
        try {
            ({ byteSize } = serverLogDownloadHeaders(upstream.headers, undefined, filename));
        } catch {
            await upstream.body.cancel().catch(() => undefined);
            return failure(502);
        }
        if (byteSize === 0) {
            await upstream.body.cancel().catch(() => undefined);
            return failure(404);
        }

        // Retain the attachment headers and count decoded bytes without buffering the part.
        let received = 0;
        const body = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                received += chunk.byteLength;
                if (received > byteSize) throw new Error("Log download exceeded its declared length");
                controller.enqueue(chunk);
            },
            flush() {
                if (received !== byteSize) throw new Error("Log download ended before its declared length");
            },
        }), { signal: request.signal });
        return new Response(body, { headers: {
            "cache-control": "private, no-store, no-transform",
            "content-type": "application/octet-stream",
            "content-disposition": upstream.headers.get("content-disposition")!,
            "content-length": String(byteSize),
            "x-content-type-options": "nosniff",
        } });
    };
}

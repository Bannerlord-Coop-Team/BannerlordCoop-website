import { afterEach, expect, it, vi } from "vitest";
import { createServerLogDownloadHandler } from "./server-log-download";
import { MAXIMUM_SERVER_LOG_BYTES } from "../../../../supabase/functions/_shared/server-log-contract";

const serverId = "22222222-2222-4222-8222-222222222222";
const context = { params: Promise.resolve({ serverId }) };
const filename = "Coop_server.log.3";
const route = "https://website.test/api/servers/" + serverId + "/logs/download";

afterEach(() => { vi.unstubAllEnvs(); });

function fixture(upstream: Response) {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://edge.test");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "local-log-parts-fixture-key");
    const getViewer = vi.fn().mockResolvedValue({ user: { id: "viewer" }, accessToken: "fixture-access-token" });
    const fetchEdge = vi.fn().mockResolvedValue(upstream);
    return { run: createServerLogDownloadHandler({ getViewer, fetchEdge }), getViewer, fetchEdge };
}

function attachment(body: BodyInit, size: number, name = filename) {
    return new Response(body, { headers: {
        "content-type": "application/octet-stream",
        "content-length": String(size),
        "content-disposition": 'attachment; filename="' + name + '"',
    } });
}

it("forwards session authentication and streams the first bytes before the upstream closes", async () => {
    let source!: ReadableStreamDefaultController<Uint8Array<ArrayBuffer>>;
    const body = new ReadableStream<Uint8Array<ArrayBuffer>>({ start(controller) { source = controller; } });
    const { run, fetchEdge } = fixture(attachment(body, 3));
    const response = await run(new Request(route + "?filename=" + filename), context);
    expect(fetchEdge).toHaveBeenCalledExactlyOnceWith(
        new URL("https://edge.test/functions/v1/my-servers?resource=download-server-log-part&serverId=" + serverId + "&filename=" + filename),
        expect.objectContaining({ headers: expect.objectContaining({ authorization: "Bearer fixture-access-token" }), redirect: "error" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="' + filename + '"');
    const reader = response.body!.getReader();
    source.enqueue(Uint8Array.of(1));
    expect(await reader.read()).toEqual({ value: Uint8Array.of(1), done: false });
    source.enqueue(Uint8Array.of(2, 3));
    source.close();
    expect(await reader.read()).toEqual({ value: Uint8Array.of(2, 3), done: false });
    expect((await reader.read()).done).toBe(true);
});

it("keeps the latest-log request and rejects cross-site, unauthenticated and unsafe filename requests", async () => {
    const { run, getViewer, fetchEdge } = fixture(attachment("log", 3, "previous.log"));
    expect((await run(new Request(route, { headers: { "sec-fetch-site": "cross-site" } }), context)).status).toBe(404);
    expect((await run(new Request(route + "?filename=..%2FCoop_server.log"), context)).status).toBe(400);
    expect((await run(new Request(route + "?filename=Coop_server.log.8"), context)).status).toBe(400);
    expect(getViewer).not.toHaveBeenCalled();
    getViewer.mockResolvedValueOnce({ user: null, accessToken: null });
    expect((await run(new Request(route), context)).status).toBe(401);
    expect(fetchEdge).not.toHaveBeenCalled();
    const legacy = await run(new Request(route), context);
    expect(fetchEdge).toHaveBeenCalledWith(
        new URL("https://edge.test/functions/v1/my-servers?resource=download-server-log&serverId=" + serverId), expect.any(Object),
    );
    expect(await legacy.text()).toBe("log");
});

it("refuses wrong attachments and terminates a short or oversized body", async () => {
    for (const upstream of [attachment("other", 5, "Coop_server.log.2"), attachment("", MAXIMUM_SERVER_LOG_BYTES + 1)]) {
        const { run } = fixture(upstream);
        expect((await run(new Request(route + "?filename=" + filename), context)).status).toBe(502);
    }
    for (const body of ["a", "abc"]) {
        const { run } = fixture(attachment(body, 2));
        const response = await run(new Request(route + "?filename=" + filename), context);
        await expect(response.arrayBuffer()).rejects.toThrow();
    }
});

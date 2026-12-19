// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ value: { access_token: "user-jwt" } as { access_token: string } | null }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerReadSession: async () => ({ session: session.value }) }));
import { GET, POST } from "./[[...path]]/route";

const GUID = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const SITE = "https://site.example";
const api = vi.fn<typeof fetch>();

/** A socket as Cloudflare Workers return it from an upgrade. */
class FakeSocket extends EventTarget {
    binaryType = "blob";
    sent: string[] = [];
    closed = false;
    accept() {}
    send(command: string) { this.sent.push(command); }
    close() { this.closed = true; }
    receive(data: string | ArrayBuffer) { this.dispatchEvent(Object.assign(new Event("message"), { data })); }
}

/** A browser request to one of the routes. */
function browserRequest(path: string, init: RequestInit & { duplex?: "half" } = {}) {
    return new Request(`${SITE}/api/v2/servers/${GUID}/${path}`, { ...init, headers: { host: "site.example", "sec-fetch-site": "same-origin", ...init.headers } });
}
const context = (...path: string[]) => ({ params: Promise.resolve({ serverGuid: GUID, path }) });

/** Answers the token mint, then the upgrade with `socket`. */
function answerConsole(socket: FakeSocket) {
    vi.stubGlobal("WebSocketPair", class {});
    api.mockImplementation(async (url) => String(url).endsWith("/console/token")
        ? Response.json({ token: "console-secret", expires_at: "2026-12-18T00:00:00Z" })
        : Object.assign(new Response(null), { webSocket: socket }));
}

beforeEach(() => {
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "https://v2.example");
    vi.stubGlobal("fetch", api);
    session.value = { access_token: "user-jwt" };
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); api.mockReset(); });

it("calls nothing while the V2 origin is unset", async () => {
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "");
    expect((await GET(browserRequest("status"), context("status"))).status).toBe(404);
    expect((await GET(browserRequest("console"), context("console"))).status).toBe(404);
    expect(api).not.toHaveBeenCalled();
});

it("refuses signed-out viewers, other sites and paths the page does not use", async () => {
    expect((await POST(browserRequest("stop", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }), context("stop"))).status).toBe(404);
    expect((await POST(browserRequest("managers/verify", { method: "POST" }), context("managers", "verify"))).status).toBe(404);
    expect((await GET(browserRequest("config/x"), context("config", "..", "..", "admin"))).status).toBe(404);
    session.value = null;
    expect((await GET(browserRequest("status"), context("status"))).status).toBe(401);
    expect(api).not.toHaveBeenCalled();
});

it("forwards the viewer's token and returns the API's refusal unchanged", async () => {
    api.mockResolvedValue(Response.json({ error_code: "BUSY" }, { status: 409 }));
    const response = await POST(browserRequest("backup", { method: "POST" }), context("backup"));
    expect([response.status, await response.json()]).toEqual([409, { error_code: "BUSY" }]);
    expect(api.mock.calls[0][0]).toBe(`https://v2.example/v2/servers/${GUID}/backup`);
    expect(api.mock.calls[0][1]?.headers).toEqual({ authorization: "Bearer user-jwt" });
});

it("turns an uploaded save into the API's base64 body without changing a byte", async () => {
    let received = "";
    api.mockImplementation(async (_url, init) => { received = await new Response(init?.body).text(); return new Response(); });
    const chunks = [new Uint8Array([0, 255, 7, 8]), new Uint8Array([9]), new Uint8Array([10, 11])];
    const body = new ReadableStream({ start(stream) { chunks.forEach((chunk) => stream.enqueue(chunk)); stream.close(); } });
    await POST(browserRequest(`saves?file_name=${encodeURIComponent('My "World".sav')}`, { method: "POST", body, duplex: "half" }), context("saves"));
    expect(JSON.parse(received)).toEqual({ file_name: 'My "World".sav', content_base64: Buffer.from([0, 255, 7, 8, 9, 10, 11]).toString("base64") });
});

it("streams console output with the console token kept on the server", async () => {
    const socket = new FakeSocket();
    answerConsole(socket);
    const response = await GET(browserRequest("console"), context("console"));
    socket.receive('{"status":"ATTACHED"}');
    const umlaut = new TextEncoder().encode("ü\n");
    socket.receive(umlaut.slice(0, 1).buffer);
    socket.receive(umlaut.slice(1).buffer);
    socket.dispatchEvent(new Event("close"));
    const text = await response.text();
    const frames = text.trim().split("\n").map((line) => JSON.parse(line));
    expect(frames[0]).toEqual({ status: "ATTACHED" });
    expect(frames.slice(1).map((frame) => frame.output).join("")).toBe("ü\n");
    expect(text).not.toContain("console-secret");
    expect(api.mock.calls[1][1]?.headers).toMatchObject({ "X-BannerlordCoop-Console-Token": "console-secret", Upgrade: "websocket" });
});

it("closes the console socket when the browser leaves", async () => {
    const socket = new FakeSocket();
    answerConsole(socket);
    const response = await GET(browserRequest("console"), context("console"));
    await response.body!.cancel();
    expect(socket.closed).toBe(true);
});

it("sends a command once the console is attached and reports a refusal", async () => {
    for (const [refusal, status] of [[null, 204], ['{"status":"STDIN_REJECTED"}', 409]] as const) {
        vi.useFakeTimers();
        const socket = new FakeSocket();
        answerConsole(socket);
        const pending = POST(browserRequest("console", { method: "POST", body: "save" }), context("console"));
        await vi.advanceTimersByTimeAsync(10);
        expect(socket.sent).toEqual([]);
        socket.receive('{"status":"ATTACHED"}');
        expect(socket.sent).toEqual(["save"]);
        if (refusal) socket.receive(refusal);
        await vi.advanceTimersByTimeAsync(2_000);
        expect((await pending).status).toBe(status);
        expect(socket.closed).toBe(true);
    }
});

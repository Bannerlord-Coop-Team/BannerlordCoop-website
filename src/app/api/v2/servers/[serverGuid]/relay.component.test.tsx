// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ read: (): { access_token: string } | null => null }));
vi.mock("@/app/lib/supabase/server", () => ({ getSupabaseServerReadSession: async () => ({ session: session.read() }) }));
import { AuthApiError } from "@supabase/supabase-js";
import { admitConsole } from "@/app/lib/control-plane-v2/console-entry";
import { GET, POST, PUT } from "./[[...path]]/route";
import { GET as GET_CONSOLE } from "./console/route";
import { GET as GET_REGIONS } from "../../regions/route";
import { POST as CREATE } from "../route";

const GUID = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const SITE = "https://site.example";
const api = vi.fn<typeof fetch>();

/** A browser request to one of the routes. */
function browserRequest(path: string, init: RequestInit & { duplex?: "half" } = {}) {
    return new Request(`${SITE}/api/v2/servers/${GUID}/${path}`, { ...init, headers: { host: "site.example", "sec-fetch-site": "same-origin", ...init.headers } });
}
const context = (...path: string[]) => ({ params: Promise.resolve({ serverGuid: GUID, path }) });

beforeEach(() => {
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "https://v2.example");
    vi.stubGlobal("fetch", api);
    session.read = () => ({ access_token: "user-jwt" });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); api.mockReset(); });

it("calls nothing while the V2 origin is unset", async () => {
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "");
    expect((await GET(browserRequest("status"), context("status"))).status).toBe(404);
    const opened = await admitConsole(browserRequest("console", { headers: { origin: SITE } }), { askSite: (inner) => GET_CONSOLE(inner, context()), connect: vi.fn() });
    expect(opened).toEqual({ api: null, refusal: "NOT_FOUND", cookies: [] });
    expect(api).not.toHaveBeenCalled();
});

it("refuses signed-out viewers, other sites and paths the page does not use", async () => {
    expect((await POST(browserRequest("stop", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }), context("stop"))).status).toBe(404);
    expect((await POST(browserRequest("managers/verify", { method: "POST" }), context("managers", "verify"))).status).toBe(404);
    expect((await GET(browserRequest("config/x"), context("config", "..", "..", "admin"))).status).toBe(404);
    // Signed out here, and signed out on every device from another one.
    for (const read of [() => null, () => { throw new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"); }]) {
        session.read = read;
        expect((await GET(browserRequest("status"), context("status"))).status).toBe(401);
    }
    expect(api).not.toHaveBeenCalled();
});

it("forwards the viewer's token and returns the API's refusal unchanged", async () => {
    api.mockResolvedValue(Response.json({ error_code: "BUSY" }, { status: 409 }));
    const response = await POST(browserRequest("backup", { method: "POST" }), context("backup"));
    expect([response.status, await response.json()]).toEqual([409, { error_code: "BUSY" }]);
    expect(api.mock.calls[0][0]).toBe(`https://v2.example/v2/servers/${GUID}/backup`);
    expect(api.mock.calls[0][1]?.headers).toEqual({ authorization: "Bearer user-jwt" });
});

it("creates a server and lists the Regions as the signed-in viewer only", async () => {
    api.mockImplementation(async () => Response.json({ server_guid: GUID }, { status: 202 }));
    const create = (headers = {}) => CREATE(browserRequest("", { method: "POST", body: '{"name":"Oak Hall"}', headers }));
    expect((await create({ "sec-fetch-site": "cross-site" })).status).toBe(404);
    session.read = () => null;
    expect([(await create()).status, (await GET_REGIONS(browserRequest(""))).status]).toEqual([401, 401]);
    expect(api).not.toHaveBeenCalled();

    session.read = () => ({ access_token: "user-jwt" });
    expect([(await create()).status, (await GET_REGIONS(browserRequest(""))).status]).toEqual([202, 202]);
    expect(api.mock.calls.map(([address, init]) => [address, init?.body, new Headers(init?.headers).get("authorization")])).toEqual([
        ["https://v2.example/v2/servers", '{"name":"Oak Hall"}', "Bearer user-jwt"], ["https://v2.example/v2/regions", undefined, "Bearer user-jwt"]]);
});

it("passes a piece of an upload on unchanged, with the address that says where it belongs", async () => {
    let received = new Uint8Array();
    api.mockImplementation(async (_url, init) => { received = new Uint8Array(await new Response(init?.body).arrayBuffer()); return new Response(); });
    const piece = new Uint8Array([0, 255, 7, 8]);
    const place = "area=saves&file_name=My+%22World%22.sav&size=9&offset=5&sha256=ab";
    await PUT(browserRequest(`uploads/${GUID}?${place}`, { method: "PUT", body: piece, duplex: "half" }), context("uploads", GUID));
    expect(api.mock.calls[0][0]).toBe(`https://v2.example/v2/servers/${GUID}/uploads/${GUID}?${place}`);
    expect(received).toEqual(piece);
});

it("gives a console ticket to the site's own console entry and to nobody else", async () => {
    api.mockResolvedValue(Response.json({ token: "console-secret" }));
    const asked = await GET_CONSOLE(browserRequest("console", { headers: { "x-console-entry-key": "undefined" } }), context());
    expect([asked.status, await asked.json()]).toEqual([404, { error_code: "NOT_FOUND" }]);
    expect(api).not.toHaveBeenCalled();

    let ticket: unknown;
    await admitConsole(browserRequest("console", { headers: { origin: SITE } }), {
        askSite: async (inner) => { const reply = await GET_CONSOLE(inner, context()); ticket = await reply.clone().json(); return reply; },
        connect: async () => new EventTarget() as unknown as WebSocket,
    });
    expect(ticket).toEqual({ endpoint: `https://v2.example/v2/servers/${GUID}/console`, token: "console-secret" });
});

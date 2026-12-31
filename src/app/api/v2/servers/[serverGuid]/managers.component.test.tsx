// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", FRIEND = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", GUID = "3f2a9c1e-5b7d-4e0a-9c31-7d2e8b4f6a10";
const now = vi.hoisted(() => ({ caller: "", accounts: {} as Record<string, string>, lookups: 0, rows: [] as string[] }));
vi.mock("@/app/lib/supabase/server", () => ({
    getSupabaseServerReadSession: async () => ({ session: { access_token: `h.${Buffer.from(JSON.stringify({ sub: now.caller })).toString("base64url")}.s` } }),
}));
// The website's database: a lookup that allows three tries, and the table with its key.
vi.mock("@/app/lib/supabase/admin", () => ({
    getSupabaseAdminClient: () => ({
        rpc: async (name: string, { p_email }: { p_email: string }) => {
            if (name === "list_server_managers") return { data: now.rows.map((id) => ({ manager_user_id: id, email: "friend@x.test" })), error: null };
            now.lookups += 1;
            return now.lookups > 3 ? { data: null, error: { message: "too_many_tries" } } : { data: now.accounts[p_email] ?? null, error: null };
        },
        from: () => ({
            insert: async ({ manager_user_id: id }: { manager_user_id: string }) => now.rows.includes(id) ? { error: { code: "23505" } } : (now.rows.push(id), { error: null }),
            delete: () => ({ match: async ({ manager_user_id: id }: { manager_user_id: string }) => { now.rows = now.rows.filter((row) => row !== id); return { error: null }; } }),
        }),
    }),
}));
import { DELETE, GET, POST } from "./managers/route";

/** The API: it knows who owns the server, and what it was asked to check. */
const verified: unknown[] = [];
const api = async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/managers/verify")) return Response.json({ server_guid: GUID, user_id: OWNER });
    verified.push(JSON.parse(String(init?.body)));
    return now.caller === OWNER ? new Response() : Response.json({ error_code: "FORBIDDEN" }, { status: 403 });
};

/** Calls the route as the signed-in browser and returns the status with the error code or list. */
async function call(handler: typeof GET, method: string, body?: object) {
    const request = new Request(`https://site.example/api/v2/servers/${GUID}/managers`, { method, headers: { host: "site.example", "sec-fetch-site": "same-origin" }, body: body && JSON.stringify(body) });
    const response = await handler(request, { params: Promise.resolve({ serverGuid: GUID }) });
    const text = await response.text();
    const reply = text ? JSON.parse(text) : null;
    return [response.status, reply?.error_code ?? reply];
}

beforeEach(() => {
    Object.assign(now, { caller: OWNER, accounts: { "friend@x.test": FRIEND, "owner@x.test": OWNER }, lookups: 0, rows: [] });
    verified.length = 0;
    vi.stubEnv("CONTROL_PLANE_V2_ORIGIN", "https://v2.example");
    vi.stubGlobal("fetch", api);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("adds a friend by email and removes them, each after the API has checked it", async () => {
    expect(await call(POST, "POST", { email: "friend@x.test" })).toEqual([201, null]);
    expect(await call(GET, "GET")).toEqual([200, [{ manager_user_id: FRIEND, email: "friend@x.test" }]]);
    expect(await call(DELETE, "DELETE", { manager_user_id: FRIEND })).toEqual([204, null]);
    expect(now.rows).toEqual([]);
    expect(verified).toEqual([{ action: "manager.grant", manager_user_id: FRIEND }, { action: "manager.revoke", manager_user_id: FRIEND }]);
});

it("says why it added nobody", async () => {
    now.rows = [FRIEND];
    expect(await call(POST, "POST", { email: "nobody@x.test" })).toEqual([404, "ACCOUNT_NOT_FOUND"]);
    expect(await call(POST, "POST", { email: "owner@x.test" })).toEqual([409, "OWN_ACCOUNT"]);
    expect(await call(POST, "POST", { email: "friend@x.test" })).toEqual([409, "ALREADY_MANAGER"]);
    expect(await call(POST, "POST", { email: "friend@x.test" })).toEqual([429, "TOO_MANY_LOOKUPS"]);
    expect(await call(POST, "POST", { email: "no address" })).toEqual([400, "INVALID_REQUEST"]);
    expect(now.rows).toEqual([FRIEND]);
});

it("refuses anyone but the owner before it looks for an account", async () => {
    now.caller = FRIEND;
    now.rows = [FRIEND];
    expect(await call(GET, "GET")).toEqual([403, "OWNER_ONLY"]);
    expect(await call(POST, "POST", { email: "owner@x.test" })).toEqual([403, "OWNER_ONLY"]);
    expect(await call(DELETE, "DELETE", { manager_user_id: FRIEND })).toEqual([403, "OWNER_ONLY"]);
    expect([now.lookups, now.rows]).toEqual([0, [FRIEND]]);
});

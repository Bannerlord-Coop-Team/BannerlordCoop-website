import assert from "node:assert/strict";
import { test } from "node:test";
import { createAfdianLinkHandler } from "./afdian-link.ts";

type State = { state_hash: string; user_id: string; expires_at: string };
type Account = { user_id: string; afdian_user_id: string };

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BEARERS: Record<string, string> = { "Bearer token-a": USER_A, "Bearer token-b": USER_B };
const REDIRECT_URI = "https://website.example/account/afdian/callback";
/** Afdian's successful token reply for `afdian-1`. */
const LINKED_REPLY = () => Response.json({ ec: 200, em: "ok", data: { user_id: "afdian-1", user_private_id: "private" } });

/** Reads the request's PostgREST `Prefer` tokens. */
function prefer(init: RequestInit) {
    return (new Headers(init.headers).get("Prefer") ?? "").split(",");
}

/** Inserts a row unique on `user_id`; like PostgREST, a duplicate merges only with `on_conflict=user_id` and `resolution=merge-duplicates`. */
function upsertByUser<T extends { user_id: string }>(rows: T[], row: T, url: URL, init: RequestInit) {
    const index = rows.findIndex((existing) => existing.user_id === row.user_id);
    if (index === -1) {
        rows.push(row);
        return new Response(null, { status: 201 });
    }
    const merges = url.searchParams.get("on_conflict") === "user_id" && prefer(init).includes("resolution=merge-duplicates");
    if (!merges) return new Response("duplicate user_id", { status: 409 });
    rows[index] = row;
    return new Response(null, { status: 201 });
}

/** Fakes Supabase Auth: known bearer tokens resolve to their user; `auth-outage` gets a 5xx. */
function fakeAuth(headers: Headers) {
    const authorization = headers.get("Authorization") ?? "";
    if (authorization === "Bearer auth-outage") return new Response("down", { status: 503 });
    const userId = BEARERS[authorization];
    return userId ? Response.json({ id: userId }) : new Response("no", { status: 401 });
}

/** Fakes the `afdian_oauth_states` upsert and the filtered DELETE, which returns rows only with `return=representation`. */
function fakeStates(states: State[], url: URL, init: RequestInit) {
    if (init.method === "POST") return upsertByUser(states, JSON.parse(String(init.body)) as State, url, init);
    const filter = Object.fromEntries(url.searchParams);
    /** Applies the DELETE's state, user and unexpired filters to one row. */
    const matches = (row: State) => filter.state_hash === `eq.${row.state_hash}` && filter.user_id === `eq.${row.user_id}`
        && row.expires_at > filter.expires_at.slice("gt.".length);
    const matched = states.filter(matches);
    for (const row of matched) states.splice(states.indexOf(row), 1);
    if (!prefer(init).includes("return=representation")) return new Response(null, { status: 204 });
    return Response.json(matched);
}

/** Fakes the `afdian_accounts` read by `user_id` and the upsert, including the unique `afdian_user_id` constraint. */
function fakeAccounts(accounts: Account[], url: URL, init: RequestInit) {
    if (init.method === "GET") {
        const userFilter = url.searchParams.get("user_id");
        return Response.json(accounts.filter((account) => userFilter === `eq.${account.user_id}`).map(({ user_id }) => ({ user_id })));
    }
    const row = JSON.parse(String(init.body)) as Account;
    const linkedElsewhere = accounts.some((account) => account.afdian_user_id === row.afdian_user_id && account.user_id !== row.user_id);
    if (linkedElsewhere) return new Response("duplicate afdian_user_id", { status: 409 });
    return upsertByUser(accounts, { user_id: row.user_id, afdian_user_id: row.afdian_user_id }, url, init);
}

/** Builds the handler over in-memory Supabase Auth, PostgREST tables, an Afdian token endpoint and a settable clock. */
function fixture() {
    const states: State[] = [];
    const accounts: Account[] = [];
    let tokenReply = LINKED_REPLY;
    let exchanges = 0;
    let tokenForm: Record<string, string> = {};
    let clock = Date.parse("2026-12-04T12:00:00.000Z");
    const handler = createAfdianLinkHandler({
        supabaseUrl: "https://project.supabase.co", serviceRoleKey: "service-secret",
        clientId: "client-id", clientSecret: "client-secret", redirectUri: REDIRECT_URI,
        now: () => clock,
        fetch: async (input, init = {}) => {
            const url = new URL(String(input));
            if (url.pathname === "/rest/v1/rpc/website_session_context") return Response.json({ impersonationId: null });
            if (url.pathname === "/auth/v1/user") return fakeAuth(new Headers(init.headers));
            if (url.pathname === "/rest/v1/afdian_oauth_states") return fakeStates(states, url, init);
            if (url.pathname === "/rest/v1/afdian_accounts") return fakeAccounts(accounts, url, init);
            if (url.href !== "https://afdian.com/api/oauth2/access_token") throw new Error(`Unexpected request: ${url}`);
            exchanges++;
            tokenForm = Object.fromEntries(new URLSearchParams(String(init.body)));
            return tokenReply();
        },
    });
    /** Posts an operation with the given bearer token. */
    function call(body: unknown, token = "token-a") {
        return handler(new Request("https://project.supabase.co/functions/v1/afdian-link", {
            method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
        }));
    }
    /** Starts a link and returns the state Afdian would echo back to the website callback. */
    async function begin(token = "token-a") {
        const response = await call({ operation: "start" }, token);
        assert.equal(response.status, 200);
        const authorize = new URL((await response.json()).url);
        assert.equal(authorize.origin + authorize.pathname, "https://afdian.com/oauth2/authorize");
        assert.equal(authorize.searchParams.get("redirect_uri"), REDIRECT_URI);
        return authorize.searchParams.get("state")!;
    }
    return {
        call, begin, states, accounts,
        exchanges: () => exchanges,
        tokenForm: () => tokenForm,
        replyWith: (reply: () => Response) => { tokenReply = reply; },
        advance: (milliseconds: number) => { clock += milliseconds; },
    };
}

test("starting a link requires a signed-in website user", async () => {
    const f = fixture();
    const response = await f.call({ operation: "start" }, "forged");
    assert.deepEqual([response.status, await response.json()], [401, { error: "unauthorized" }]);
    assert.equal(f.states.length, 0);
});

test("a Supabase Auth outage is reported as unavailable, not as a signed-out caller", async () => {
    const f = fixture();
    const response = await f.call({ operation: "start" }, "auth-outage");
    assert.deepEqual([response.status, await response.json()], [503, { error: "unavailable" }]);
    assert.equal(f.states.length, 0);
});

test("starting again replaces the pending state; only the newest state completes", async () => {
    const f = fixture();
    const first = await f.begin();
    const newest = await f.begin();
    assert.equal(f.states.length, 1);
    const stale = await f.call({ operation: "complete", code: "code-1", state: first });
    assert.deepEqual([stale.status, await stale.json()], [400, { error: "expired" }]);
    const linked = await f.call({ operation: "complete", code: "code-1", state: newest });
    assert.deepEqual([linked.status, await linked.json()], [200, { linked: true }]);
});

test("completion links the caller's Afdian user once; the state cannot be replayed", async () => {
    const f = fixture();
    const state = await f.begin();
    const linked = await f.call({ operation: "complete", code: "code-1", state });
    assert.deepEqual([linked.status, await linked.json()], [200, { linked: true }]);
    assert.deepEqual(f.accounts, [{ user_id: USER_A, afdian_user_id: "afdian-1" }]);
    assert.deepEqual(f.tokenForm(), {
        grant_type: "authorization_code", client_id: "client-id", client_secret: "client-secret", code: "code-1", redirect_uri: REDIRECT_URI,
    });
    const replay = await f.call({ operation: "complete", code: "code-1", state });
    assert.deepEqual([replay.status, await replay.json()], [400, { error: "expired" }]);
    assert.equal(f.exchanges(), 1);
});

test("status reports only the caller's own Afdian link", async () => {
    const f = fixture();
    f.accounts.push({ user_id: USER_B, afdian_user_id: "afdian-2" });
    const before = await f.call({ operation: "status" });
    assert.deepEqual([before.status, await before.json()], [200, { linked: false }]);
    await f.call({ operation: "complete", code: "code-1", state: await f.begin() });
    const after = await f.call({ operation: "status" });
    assert.deepEqual([after.status, await after.json()], [200, { linked: true }]);
});

test("a state older than ten minutes cannot complete a link", async () => {
    const f = fixture();
    const state = await f.begin();
    f.advance(10 * 60 * 1000 + 1);
    const response = await f.call({ operation: "complete", code: "code-1", state });
    assert.deepEqual([response.status, await response.json()], [400, { error: "expired" }]);
    assert.equal(f.exchanges(), 0);
});

test("a forwarded authorize link cannot link the Afdian account to a different website user", async () => {
    const f = fixture();
    const attackerState = await f.begin("token-b");
    const response = await f.call({ operation: "complete", code: "victim-code", state: attackerState }, "token-a");
    assert.deepEqual([response.status, await response.json()], [400, { error: "expired" }]);
    assert.equal(f.exchanges(), 0);
    assert.equal(f.accounts.length, 0);
});

test("an unusable Afdian token reply links nothing and says whether Afdian rejected or failed", async () => {
    const cases: { name: string; reply: () => Response; status: number; error: string }[] = [
        {
            name: "HTTP 200 with ec other than 200",
            reply: () => Response.json({ ec: 400, em: "invalid code", data: { error: "invalid_grant" } }),
            status: 400, error: "afdian_rejected",
        },
        {
            name: "transport failure",
            reply: () => { throw new TypeError("fetch failed"); },
            status: 502, error: "afdian_unavailable",
        },
        {
            name: "non-2xx status",
            reply: () => Response.json({ ec: 200, data: { user_id: "afdian-1" } }, { status: 500 }),
            status: 502, error: "afdian_unavailable",
        },
        {
            name: "non-JSON body",
            reply: () => new Response("<html>", { headers: { "Content-Type": "text/html" } }),
            status: 502, error: "afdian_unavailable",
        },
        {
            name: "malformed user_id",
            reply: () => Response.json({ ec: 200, em: "ok", data: { user_id: "not an id" } }),
            status: 502, error: "afdian_unavailable",
        },
    ];
    for (const { name, reply, status, error } of cases) {
        const f = fixture();
        f.replyWith(reply);
        const response = await f.call({ operation: "complete", code: "bad", state: await f.begin() });
        assert.deepEqual([response.status, await response.json()], [status, { error }], name);
        assert.equal(f.accounts.length, 0, name);
    }
});

test("an Afdian user already linked to another website account is not reassigned", async () => {
    const f = fixture();
    f.accounts.push({ user_id: USER_B, afdian_user_id: "afdian-1" });
    const response = await f.call({ operation: "complete", code: "code-1", state: await f.begin() });
    assert.deepEqual([response.status, await response.json()], [409, { error: "afdian_account_in_use" }]);
    assert.deepEqual(f.accounts, [{ user_id: USER_B, afdian_user_id: "afdian-1" }]);
});

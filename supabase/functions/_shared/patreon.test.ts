import assert from "node:assert/strict";
import { test } from "node:test";
import { createPatreonHandler, type PatreonConfig } from "./patreon.ts";
import { parseSnapshot, POLICY_VERSION, type Evidence } from "./membership.ts";
import { createWebsiteAccountHandler } from "./website-account.ts";
import entitlementFixture from "./patreon-entitlement.v1.json" with { type: "json" };
import refusedFixture from "./patreon-entitlement-refused.v1.json" with { type: "json" };

const memberId = "03ca69c3-ebea-4b9a-8fac-e4a837873254";

type State = { operation_id?: string; expected_generation?: number; return_path?: string; evidence?: unknown; token_hash: string; kind: string; user_id: string; expires_at: string; patreon_user_id?: string };

function fixture(refuseInsert?: (row: State) => Response | undefined) {
    const states: State[] = [];
    const accounts: { user_id: string; patreon_user_id: string }[] = [];
    const receipts = new Map<string, { userId: string; result: unknown }>();
    let completedEvidence: Evidence | undefined;
    let tokenExchanges = 0;
    let failExchange = false;
    let truncateIdentity = false;
    const config: PatreonConfig = {
        supabaseUrl: "https://project.supabase.co", serviceRoleKey: "service-secret",
        clientId: "client-id", clientSecret: "client-secret",
        redirectUri: "https://project.supabase.co/functions/v1/patreon-callback",
        siteUrl: "https://website.example",
        policy: { campaignId: "10", qualifyingTierIds: ["20"], currency: "USD", minimumCents: 2000, policyVersion: POLICY_VERSION },
        fetch: async (input, init) => {
            const url = new URL(String(input));
            const headers = new Headers(init?.headers);
            if (url.pathname === "/rest/v1/rpc/website_session_context") return Response.json({ impersonationId: null });
            if (url.pathname === "/auth/v1/user") {
                const auth = headers.get("Authorization");
                return auth === "Bearer user-a" || auth === "Bearer user-b"
                    ? Response.json({ id: auth.slice(7), identities: [] }) : new Response("Unauthorized", { status: 401 });
            }
            if (url.pathname.startsWith("/rest/v1/")) {
                assert.equal(headers.get("Authorization"), "Bearer service-secret");
                if (url.pathname.endsWith("rpc/membership_begin")) {
                    const body = JSON.parse(String(init?.body));
                    states.push({ token_hash: body.p_token_hash, user_id: body.p_account_id, kind: "ticket", expires_at: new Date(Date.now()+600000).toISOString(), operation_id: body.p_operation_id, expected_generation: 0, return_path: body.p_return_path });
                    return Response.json({ started: true });
                }
                if (url.pathname.endsWith("rpc/membership_complete")) {
                    const body = JSON.parse(String(init?.body));
                    const receipt = receipts.get(body.p_token_hash);
                    if (receipt) return receipt.userId === body.p_account_id ? Response.json(receipt.result) : new Response("conflict", { status: 409 });
                    const row = states.find(s => s.token_hash === body.p_token_hash && s.kind === "complete" && s.user_id === body.p_account_id && Date.parse(s.expires_at) > Date.now());
                    if (!row || accounts.some(a => a.patreon_user_id === row.patreon_user_id && a.user_id !== row.user_id)) return new Response("conflict", { status: 409 });
                    completedEvidence = row.evidence as Evidence;
                    accounts.push({ user_id: row.user_id, patreon_user_id: row.patreon_user_id! });
                    const result = { linked: true, operationId: row.operation_id, returnPath: row.return_path };
                    receipts.set(body.p_token_hash, { userId: row.user_id, result }); states.splice(states.indexOf(row),1);
                    return Response.json(result);
                }
                if (url.pathname.endsWith("patreon_oauth_states")) {
                    if (init?.method === "POST") {
                        assert.equal(headers.get("Prefer"), "return=representation");
                        const row = JSON.parse(String(init.body));
                        const refusal = refuseInsert?.(row);
                        if (refusal) return refusal;
                        states.push(row);
                        return Response.json([row], { status: 201 });
                    }
                    assert.equal(init?.method, "DELETE");
                    const matched = states.filter((row) => [...url.searchParams].every(([key, condition]) => {
                        const value = row[key as keyof State] ?? "";
                        if (condition.startsWith("eq.")) return value === condition.slice(3);
                        if (condition.startsWith("gt.")) return value > condition.slice(3);
                        if (condition.startsWith("lt.")) return value < condition.slice(3);
                        throw new Error("Unknown filter");
                    }));
                    for (const row of matched) states.splice(states.indexOf(row), 1);
                    return Response.json(matched);
                }
                if (url.pathname.endsWith("patreon_accounts")) {
                    const account = JSON.parse(String(init?.body));
                    if (accounts.some((row) => row.patreon_user_id === account.patreon_user_id && row.user_id !== account.user_id)) {
                        return new Response("unique constraint details", { status: 409 });
                    }
                    const existing = accounts.findIndex((row) => row.user_id === account.user_id);
                    if (existing >= 0) accounts.splice(existing, 1);
                    accounts.push(account);
                    return Response.json([account]);
                }
            }
            if (url.href === "https://www.patreon.com/api/oauth2/token") {
                tokenExchanges++;
                const body = new URLSearchParams(String(init?.body));
                assert.equal(body.get("client_secret"), "client-secret");
                assert.equal(body.get("redirect_uri"), config.redirectUri);
                return failExchange ? new Response("sensitive provider error", { status: 400 }) : Response.json({ access_token: "patreon-secret" });
            }
            if (url.pathname === "/api/oauth2/v2/identity") {
                assert.equal(headers.get("Authorization"), "Bearer patreon-secret");
                return Response.json({ data: { type: "user", id: "123", relationships: { memberships: { data: [{ type: "member", id: memberId }] } } }, included: [
                    { type: "member", id: memberId, attributes: { patron_status: "active_patron", last_charge_status: "Paid", last_charge_date: "2026-09-01T12:00:00Z", currently_entitled_amount_cents: 2000, is_free_trial: false, is_gifted: false }, relationships: { user: { data: { type: "user", id: "123" } }, campaign: { data: { type: "campaign", id: "10" } }, currently_entitled_tiers: { data: [{ type: "tier", id: "20" }] } } },
                    { type: "campaign", id: "10", attributes: { currency: "USD" } },
                    ...(truncateIdentity ? [] : [{ type: "tier", id: "20", attributes: { amount_cents: 2000 }, relationships: { campaign: { data: { type: "campaign", id: "10" } } } }]),
                ] }, { headers: { "Content-Type": "application/vnd.api+json; charset=utf-8" } });
            }
            throw new Error(`Unexpected request: ${url}`);
        },
    };
    const start = createPatreonHandler(config, "start");
    const callback = createPatreonHandler(config, "callback");
    const complete = createPatreonHandler(config, "complete");
    async function begin() {
        const response = await start(new Request("https://project.supabase.co/functions/v1/patreon-start", {
            method: "POST", headers: { Authorization: "Bearer user-a", "Content-Type": "application/json" }, body: JSON.stringify({ returnPath: "/servers" }),
        }));
        assert.equal(response.status, 200);
        const { url } = await response.json();
        const authorize = await callback(new Request(url));
        assert.equal(authorize.status, 303);
        const location = new URL(authorize.headers.get("Location")!);
        assert.equal(location.origin, "https://www.patreon.com");
        assert.equal(location.searchParams.get("scope"), "identity identity.memberships");
        const cookie = authorize.headers.get("Set-Cookie")!;
        assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
        return { state: location.searchParams.get("state")!, cookie: cookie.split(";")[0], ticketUrl: url };
    }
    function returnFromPatreon(state: string, cookie: string, extra = "code=code-123") {
        return callback(new Request(`${config.redirectUri}?state=${state}&${extra}`, { headers: { Cookie: cookie } }));
    }
    function finish(token: string, user = "user-a") {
        return complete(new Request("https://project.supabase.co/functions/v1/patreon-complete", {
            method: "POST", headers: { Authorization: `Bearer ${user}`, "Content-Type": "application/json" },
            body: JSON.stringify({ token }),
        }));
    }
    return { start, callback, begin, returnFromPatreon, finish, states, accounts, config, evidence: () => completedEvidence,
        exchanges: () => tokenExchanges, failExchange: () => { failExchange = true; }, truncateIdentity: () => { truncateIdentity = true; } };
}

test("start requires a valid signed-in user and POST", async () => {
    const f = fixture();
    assert.equal((await f.start(new Request("https://example.com"))).status, 405);
    assert.equal((await f.start(new Request("https://example.com", { method: "POST" }))).status, 401);
    assert.equal((await f.start(new Request("https://example.com", { method: "POST", headers: { Authorization: "Bearer fake" } }))).status, 401);
    assert.equal(f.states.length, 0);
});

test("links only after session confirmation; state is single-use and completion receipts replay", async () => {
    const f = fixture();
    const { state, cookie, ticketUrl } = await f.begin();
    assert.ok(f.states.every((row) => row.token_hash !== state));
    assert.match((await f.callback(new Request(ticketUrl))).headers.get("Location")!, /patreon=error/);
    const returned = await f.returnFromPatreon(state, cookie);
    assert.equal(returned.headers.get("Cache-Control"), "no-store");
    const location = new URL(returned.headers.get("Location")!);
    assert.equal(location.origin, "https://website.example");
    assert.equal(location.pathname, "/account/patreon/callback");
    assert.equal(f.accounts.length, 0);
    const completion = location.searchParams.get("token")!;
    assert.equal((await f.finish(completion)).status, 200);
    assert.equal(f.accounts[0].user_id, "user-a");
    assert.equal(f.accounts[0].patreon_user_id, "123");
    assert.equal((await f.finish(completion)).status, 200);
    assert.equal(f.accounts.length, 1);
    assert.match((await f.returnFromPatreon(state, cookie)).headers.get("Location")!, /patreon=error/);
    assert.equal(f.exchanges(), 1);
});

test("Patreon retries the identical refused insert without replaying the ticket, state or code", async () => {
    const attempts: State[] = [];
    const f = fixture(row => {
        attempts.push(row);
        if (attempts.length % 2 === 1) return Response.json({ code: "55P03" }, { status: 500 });
    });
    const { state, cookie, ticketUrl } = await f.begin();
    const returned = await f.returnFromPatreon(state, cookie);
    assert.deepEqual(attempts.map(row => row.kind), ["state", "state", "complete", "complete"]);
    assert.deepEqual(attempts[1], attempts[0]);
    assert.deepEqual(attempts[3], attempts[2]);
    const completion = new URL(returned.headers.get("Location")!).searchParams.get("token")!;
    assert.equal((await f.finish(completion)).status, 200);
    assert.match((await f.callback(new Request(ticketUrl))).headers.get("Location")!, /patreon=error/);
    assert.match((await f.returnFromPatreon(state, cookie)).headers.get("Location")!, /patreon=error/);
    assert.equal(f.exchanges(), 1);
    assert.equal(f.accounts.length, 1);
});

test("Patreon bounds contention retries and never retries other insert failures", async () => {
    for (const [failure, expected, result] of [
        [() => Response.json({ code: "55P03" }, { status: 500 }), 3, "retry"],
        [() => Response.json({ code: "55P03" }, { status: 429 }), 1, "error"],
        [() => Response.json({ code: "P0001", message: "membership_retry" }, { status: 400 }), 1, "error"],
        [() => Response.json({ code: "23505" }, { status: 409 }), 1, "error"],
        [() => Response.json([]), 1, "error"],
        [() => Response.json({ version: 1, retry: true }), 1, "error"],
        [() => { throw new Error("response lost"); }, 1, "error"],
    ] as const) {
        let attempts = 0;
        const f = fixture(row => {
            if (row.kind === "complete") {
                attempts++;
                return failure();
            }
        });
        const { state, cookie } = await f.begin();
        const returned = await f.returnFromPatreon(state, cookie);
        assert.equal(attempts, expected);
        assert.equal(returned.headers.get("Location"), `https://website.example/account?patreon=${result}`);
        assert.equal(f.states.length, 0);
        assert.equal(f.accounts.length, 0);
        assert.equal(f.exchanges(), 1);
    }
});

test("member UUID survives OAuth evidence storage, completion, private snapshot and account status", async () => {
    const f = fixture();
    const { state, cookie } = await f.begin();
    const returned = await f.returnFromPatreon(state, cookie);
    const completion = new URL(returned.headers.get("Location")!).searchParams.get("token")!;
    assert.equal((await f.finish(completion)).status, 200);
    assert.equal(f.evidence()?.memberId, memberId);
    assert.equal(f.evidence()?.verification, "qualifying");
    const accountId = "aaaaaaaa-1111-4111-8111-111111111111";
    const snapshot = parseSnapshot({ version: 1, accountId, discordUserId: null, patreonUserId: "123", linkGeneration: "1", revision: "1", linkState: "linked", ...f.evidence() });
    assert.equal(snapshot.memberId, memberId);
    const handler = createWebsiteAccountHandler({ ...f.config, policy: f.config.policy ?? null, fetch: async input => {
        const path = new URL(String(input)).pathname;
        if (path === "/rest/v1/rpc/website_session_context") return Response.json({ impersonationId: null });
        if (path === "/auth/v1/user") return Response.json({ id: accountId, identities: [] });
        assert.equal(path, "/rest/v1/rpc/membership_status");
        return Response.json({ snapshot, pending: false, verificationPending: false });
    } });
    const response = await handler(new Request("https://project.supabase.co/functions/v1/website-account", { method: "POST", headers: { Authorization: "Bearer synthetic", "Content-Type": "application/json" }, body: JSON.stringify({ operation: "status" }) }));
    assert.equal(response.status, 200);
    const status = await response.json();
    assert.equal(status.membership.verification, "qualifying");
    assert.equal(status.membership.linked, true);
    assert.ok(!JSON.stringify(status).includes(memberId), "private member UUID is not leaked into the public DTO");
});

/** A website-account handler over one synthetic account whose snapshot and session context each test can change. */
function entitlementHandler() {
    const accountId = entitlementFixture.accountId;
    const state = {
        impersonationId: null as string | null,
        // Obviously fake IDs and fixed far-future times: the checked-in contract fixture is derived from this snapshot.
        snapshot: { version: 1, accountId, discordUserId: null, patreonUserId: "900000001", linkGeneration: "1", revision: "1", linkState: "linked",
            verification: "qualifying", campaignId: "10", memberId, tierIds: ["20"], verifiedAt: "2099-01-01T00:00:00.000Z", paidThroughAt: "2099-01-01T12:00:00.000Z",
            paidAccessEndedAt: null, policyVersion: POLICY_VERSION, evidenceSha256: "e".repeat(64) } as Record<string, unknown>,
    };
    const handler = createWebsiteAccountHandler({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "service-secret", policy: null, fetch: async input => {
        const path = new URL(String(input)).pathname;
        if (path === "/rest/v1/rpc/website_session_context") return Response.json(state.impersonationId === null ? { impersonationId: null }
            : { impersonationId: state.impersonationId, targetId: accountId, actorId: "bbbbbbbb-2222-4222-8222-222222222222", expiresAt: new Date(Date.now() + 600_000).toISOString() });
        if (path === "/auth/v1/user") return Response.json({ id: accountId, identities: [] });
        assert.equal(path, "/rest/v1/rpc/membership_status");
        return Response.json({ snapshot: parseSnapshot(state.snapshot), pending: false, verificationPending: false });
    } });
    const call = (body: unknown) => handler(new Request("https://project.supabase.co/functions/v1/website-account", { method: "POST", headers: { Authorization: "Bearer synthetic", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    return { state, call };
}

test("patreon-entitlement matches the checked-in contract fixture for a linked, qualifying member", async () => {
    const { call } = entitlementHandler();
    const response = await call({ operation: "patreon-entitlement" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), entitlementFixture);
});

test("patreon-entitlement rejects a caller-supplied accountId", async () => {
    const { call } = entitlementHandler();
    const response = await call({ operation: "patreon-entitlement", accountId: entitlementFixture.accountId });
    assert.equal(response.status, 400, "the account comes only from the bearer token");
});

// "identity_changed" is what membership_fence writes when a new Patreon user ID arrives.
for (const linkState of ["unlinked", "identity_changed"] as const) {
    test(`patreon-entitlement reports no tiers while the link state is ${linkState}`, async () => {
        const { state, call } = entitlementHandler();
        state.snapshot.linkState = linkState; // keeps its patreonUserId: the link state alone decides
        const entitlement = await (await call({ operation: "patreon-entitlement" })).json();
        assert.equal(entitlement.linked, false);
        assert.equal(entitlement.patreonUserId, null);
        assert.deepEqual(entitlement.tierIds, []);
        const status = await (await call({ operation: "status" })).json();
        assert.equal(status.membership.linked, false, "/account and the entitlement apply the same linked rule");
    });
}

test("patreon-entitlement refuses an admin impersonation session; status still answers", async () => {
    const { state, call } = entitlementHandler();
    state.impersonationId = "cccccccc-3333-4333-8333-333333333333";
    const refused = await call({ operation: "patreon-entitlement" });
    assert.equal(refused.status, 403);
    assert.deepEqual(await refused.json(), refusedFixture, "matches the checked-in refusal contract fixture");
    const status = await call({ operation: "status" });
    assert.equal(status.status, 200);
    assert.equal((await status.json()).membership.linked, true);
});

test("missing or mismatched browser cookie never exchanges the code", async () => {
    const f = fixture();
    const { state } = await f.begin();
    for (const cookie of ["", "__Host-patreon-state=wrong"]) {
        const response = await f.returnFromPatreon(state, cookie);
        assert.match(response.headers.get("Location")!, /patreon=error/);
    }
    assert.equal(f.exchanges(), 0);
});

test("expired state and provider cancellation do not link accounts", async () => {
    const f = fixture();
    const first = await f.begin();
    f.states[0].expires_at = new Date(0).toISOString();
    assert.match((await f.returnFromPatreon(first.state, first.cookie)).headers.get("Location")!, /patreon=error/);
    const second = await f.begin();
    assert.match((await f.returnFromPatreon(second.state, second.cookie, "error=access_denied")).headers.get("Location")!, /patreon=cancelled/);
    assert.equal(f.exchanges(), 0);
    assert.equal(f.accounts.length, 0);
});

test("completion rejects a different site user (including a forwarded initiation URL)", async () => {
    const f = fixture();
    const { state, cookie } = await f.begin();
    const returned = await f.returnFromPatreon(state, cookie);
    const completion = new URL(returned.headers.get("Location")!).searchParams.get("token")!;
    assert.equal((await f.finish(completion, "user-b")).status, 503);
    assert.equal(f.accounts.length, 0);
    assert.equal((await f.finish(completion, "user-a")).status, 200);
});

test("provider failures log only a fixed stage and status, never provider responses", async (t) => {
    const warning = t.mock.method(console, "warn", () => {});
    const f = fixture();
    const { state, cookie } = await f.begin();
    f.failExchange();
    const returned = await f.returnFromPatreon(state, cookie);
    assert.equal(returned.headers.get("Location"), "https://website.example/account?patreon=error");
    assert.equal(await returned.text(), "");
    assert.equal(f.accounts.length, 0);
    assert.deepEqual(warning.mock.calls.map(call => call.arguments), [["Patreon callback failed", { stage: "token_exchange", status: 400 }]]);
});

test("an incomplete identity read completes as retryable unknown evidence and logs only a fixed reason", async (t) => {
    const warning = t.mock.method(console, "warn", () => {});
    const f = fixture();
    f.truncateIdentity();
    const { state, cookie } = await f.begin();
    const returned = await f.returnFromPatreon(state, cookie);
    const completion = new URL(returned.headers.get("Location")!).searchParams.get("token")!;
    assert.equal((await f.finish(completion)).status, 200);
    assert.equal(f.evidence()?.verification, "unknown");
    assert.equal(f.evidence()?.memberId, memberId);
    assert.deepEqual(warning.mock.calls.map(call => call.arguments),
        [["Patreon identity verification incomplete", { stage: "verify_identity", reason: "Missing tier amount", verification: "unknown" }]]);
});

test("a Patreon identity already linked to another user is not reassigned", async () => {
    const f = fixture();
    f.accounts.push({ user_id: "user-b", patreon_user_id: "123" });
    const { state, cookie } = await f.begin();
    const returned = await f.returnFromPatreon(state, cookie);
    const completion = new URL(returned.headers.get("Location")!).searchParams.get("token")!;
    const response = await f.finish(completion);
    assert.equal(response.status, 503);
    assert.equal(await response.text(), "Unable to link Patreon account");
    assert.deepEqual(f.accounts, [{ user_id: "user-b", patreon_user_id: "123" }]);
});

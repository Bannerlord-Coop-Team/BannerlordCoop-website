import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { createAgentGate, createAgentKeyAdmin, createAgentTokens, type AgentGrant } from "@/app/lib/agents/agent-access";
import { agentKeySha256, newAgentKey } from "@/app/lib/agents/agent-key";
import { createAgentMcpEndpoint } from "@/app/lib/agents/mcp-endpoint";
import { parseAuthorizationRequest } from "@/app/lib/agents/oauth/authorization-request";
import { loadOAuthClient } from "@/app/lib/agents/oauth/client";
import { agentDiscoveryResponse } from "@/app/lib/agents/oauth/metadata";
import { createAgentTokenEndpoint } from "@/app/lib/agents/oauth/token-endpoint";
import type { AgentVpsManager } from "@/app/lib/agents/vps-tools";
import { ADMIN, callTool, ENDPOINT, MEMBER, migratedDatabase, post, rpcClient, SESSIONS } from "./agent-harness";

// The sign-in from the MCP client's side, over the real migrations; only its published document and the browser are stand-ins.

const ORIGIN = "https://bannerlordcoop.test";
const CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";
const REDIRECT = "http://localhost:53124/callback";
const VERIFIER = "v".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const READ_ONLY: AgentGrant = { name: "Claude Code", scopes: ["vps.read"], expiresInDays: 30, spendLimitMicrocents: 0 };

/** A client document server that answers like claude.ai does for Claude Code. */
const publishedDocument = (overrides: object = {}, status = 200) => async () =>
    Response.json({ client_id: CLIENT, client_name: "Claude Code", redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"], ...overrides }, { status });

/** Opens a migrated database with the MCP and token endpoints over it, and closes it after the test. */
async function setup(t: { after(fn: () => Promise<void>): void }) {
    const db = await migratedDatabase();
    t.after(() => db.close());
    const vps = { listProviders: async () => ({ items: [] }) } as unknown as AgentVpsManager;
    const tokenEndpoint = createAgentTokenEndpoint(createAgentTokens(rpcClient(db)));

    /** Approves a connection as the administrator and returns the code. */
    const approve = async (grant: Partial<AgentGrant> = {}, userId = ADMIN, sessionId = SESSIONS.admin) => {
        const code = newAgentKey();
        await createAgentKeyAdmin(rpcClient(db)).connect({ userId, sessionId }, { ...READ_ONLY, ...grant }, { clientId: CLIENT, redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeSha256: agentKeySha256(code)! });
        return code;
    };
    /** Posts one token request and returns its JSON answer, after checking that its status fits and that no cache keeps it. */
    const requestToken = async (fields: Record<string, string>) => {
        const response = await tokenEndpoint(new Request(`${ORIGIN}/api/oauth/token`, { method: "POST", body: new URLSearchParams({ client_id: CLIENT, resource: ENDPOINT, ...fields }) }));
        const body = await response.json();
        assert.deepEqual([response.status, response.headers.get("cache-control")], ["error" in body ? 400 : 200, "no-store"]);
        return body;
    };
    const exchange = (code: string, overrides: Record<string, string> = {}) =>
        requestToken({ grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: VERIFIER, ...overrides });
    const refresh = (token: string, overrides: Record<string, string> = {}) => requestToken({ grant_type: "refresh_token", refresh_token: token, ...overrides });

    const endpoint = createAgentMcpEndpoint({ gate: createAgentGate(rpcClient(db)), vps });
    /** Whether an access token still opens the MCP endpoint. */
    const isAccepted = async (token: string) => (await post(endpoint, token, "tools/list")).status === 200;
    return { db, endpoint, approve, exchange, refresh, isAccepted };
}

/** The query of an authorization request, as Claude Code sends it. */
const authorization = (overrides: Record<string, string> = {}) => new URLSearchParams({
    response_type: "code", client_id: CLIENT, redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s1", resource: ENDPOINT, ...overrides,
});

test("an agent that knows only the endpoint URL can find the sign-in", async (t) => {
    const { endpoint } = await setup(t);
    const challenge = (await post(endpoint, null, "initialize")).headers.get("www-authenticate") ?? "";
    const resourceUrl = /resource_metadata="([^"]+)"/u.exec(challenge)?.[1] ?? "";
    const resource = await agentDiscoveryResponse(new Request(resourceUrl)).json();
    assert.deepEqual([resource.resource, resource.authorization_servers.length], [ENDPOINT, 1]);
    const issuer = resource.authorization_servers[0];
    const server = await agentDiscoveryResponse(new Request(new URL("/.well-known/oauth-authorization-server", issuer))).json();
    assert.deepEqual([issuer, server.issuer], [ORIGIN, ORIGIN], "exactly the iss every answer carries");
    assert.deepEqual([server.authorization_endpoint, server.token_endpoint], [`${ORIGIN}/admin/agents/connect`, `${ORIGIN}/api/oauth/token`]);
    // Clients refuse a server that does not advertise PKCE. Claude Code, claude.ai and Codex skip registration only when the other two are advertised.
    assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
    assert.ok(server.client_id_metadata_document_supported && server.token_endpoint_auth_methods_supported.includes("none"));
});

test("a connected agent can do only what the administrator allowed, and its secrets are stored as hashes", async (t) => {
    const { db, endpoint, approve, exchange } = await setup(t);
    const code = await approve({ expiresInDays: 7 });
    const tokens = await exchange(code);
    const { agents } = await createAgentKeyAdmin(rpcClient(db)).overview();
    assert.equal(Math.round((Date.parse(agents[0].expiresAt) - Date.now()) / 86_400_000), 7, "it ends after the approved days");
    assert.deepEqual([tokens.token_type, tokens.scope], ["Bearer", "vps.read"]);
    assert.deepEqual(await callTool(endpoint, tokens.access_token, "list_vps_providers", {}), { items: [] });
    const order = { providerId: "contabo-vps", planId: "vps-6", regionId: "EU", imageId: "debian-13", name: "coop-1", expectedPriceMicrocents: 1, idempotencyKey: crypto.randomUUID(), reason: "Fleet is full" };
    assert.equal((await callTool(endpoint, tokens.access_token, "order_vps", order)).error, "scope_missing");
    const { rows } = await db.query("select c, k from public.website_agent_connections c, public.website_agent_tokens k");
    for (const secret of [code, tokens.access_token, tokens.refresh_token]) assert.ok(!JSON.stringify(rows).includes(secret));

    await approve({ name: "Buyer", scopes: ["vps.read", "vps.order"], spendLimitMicrocents: 500_000_000 });
    const buyer = (await createAgentKeyAdmin(rpcClient(db)).overview()).agents.find(({ name }) => name === "Buyer");
    assert.equal(buyer?.spendLimitMicrocents, 500_000_000, "it can spend only what was approved");
});

test("only an administrator's own browser session can connect an agent", async (t) => {
    const { db, approve } = await setup(t);
    for (const [userId, sessionId] of [[MEMBER, SESSIONS.member], [ADMIN, SESSIONS.member], [ADMIN, SESSIONS.password], [ADMIN, SESSIONS.impersonated]])
        await assert.rejects(approve({}, userId, sessionId), /42501/u);
    assert.equal((await db.query("select from public.website_agents")).rows.length, 0);
});

test("a code works only within a minute and only for the client that started the sign-in", async (t) => {
    const { db, approve, exchange } = await setup(t);
    const code = await approve();
    for (const [field, wrong] of [["code_verifier", "w".repeat(43)], ["client_id", "https://claude.ai/oauth/other"], ["redirect_uri", "http://localhost:1/callback"]])
        assert.deepEqual(await exchange(code, { [field]: wrong }), { error: "invalid_grant" }, field);
    assert.deepEqual(await exchange(code, { resource: "https://elsewhere.test/mcp" }), { error: "invalid_target" });
    await db.exec("update public.website_agent_connections set code_expires_at = code_expires_at - interval '61 seconds'");
    assert.deepEqual(await exchange(code), { error: "invalid_grant" });
    const { agents } = await createAgentKeyAdmin(rpcClient(db)).overview();
    assert.deepEqual(agents.map(({ status }) => status), ["expired"], "an approval nobody picked up is not listed as a working agent");
});

test("a code used twice disconnects the agent, since one of its users stole it", async (t) => {
    const { approve, exchange, refresh, isAccepted } = await setup(t);
    const code = await approve();
    const tokens = await exchange(code);
    assert.ok(await isAccepted(tokens.access_token));
    assert.deepEqual(await exchange(code), { error: "invalid_grant" });
    assert.equal(await isAccepted(tokens.access_token), false);
    assert.deepEqual(await refresh(tokens.refresh_token), { error: "invalid_grant" });
});

test("a refresh token is replaced on use, survives a lost answer, and disconnects the agent when it comes back later", async (t) => {
    const { db, approve, exchange, refresh, isAccepted } = await setup(t);
    const first = await exchange(await approve());
    assert.deepEqual(await refresh(first.refresh_token, { client_id: "https://claude.ai/oauth/other" }), { error: "invalid_grant" });
    const second = await refresh(first.refresh_token);
    assert.notEqual(second.refresh_token, first.refresh_token);
    /** Moves the first use of the old refresh token further into the past. */
    const wait = (seconds: number) => db.exec(`update public.website_agent_tokens set refreshed_at = refreshed_at - interval '${seconds} seconds'`);
    await wait(20);
    const retried = await refresh(first.refresh_token);
    assert.ok(await isAccepted(second.access_token) && await isAccepted(retried.access_token));

    await wait(11);
    assert.deepEqual(await refresh(first.refresh_token), { error: "invalid_grant" });
    assert.equal(await isAccepted(second.access_token), false);
    assert.deepEqual(await refresh(second.refresh_token), { error: "invalid_grant" });
});

test("an access token lasts at most an hour, and the whole connection ends when it is revoked or its administrator loses the role", async (t) => {
    const { db, approve, exchange, refresh, isAccepted } = await setup(t);
    const tokens = await exchange(await approve());
    assert.ok(tokens.expires_in > 3500 && tokens.expires_in <= 3600);
    assert.equal(await isAccepted(tokens.refresh_token), false, "a refresh token, which outlives the hour, opens nothing itself");
    await db.exec("update public.website_agent_tokens set access_expires_at = now() - interval '1 second'");
    assert.equal(await isAccepted(tokens.access_token), false);

    await db.exec("update public.website_agent_connections set code_expires_at = code_expires_at - interval '61 seconds'");
    const renewed = await refresh(tokens.refresh_token);
    assert.ok(await isAccepted(renewed.access_token), "the code's own minute does not limit the agent");
    await db.exec(`update auth.users set raw_app_meta_data = '{"role":"User"}' where id = '${ADMIN}'`);
    assert.equal(await isAccepted(renewed.access_token), false);
    assert.deepEqual(await refresh(renewed.refresh_token), { error: "invalid_grant" });
    await db.exec(`update auth.users set raw_app_meta_data = '{"role":"Admin"}' where id = '${ADMIN}'`);

    const { rows } = await db.query<{ id: string }>("select id from public.website_agents");
    await createAgentKeyAdmin(rpcClient(db)).revoke({ userId: ADMIN, sessionId: SESSIONS.admin }, rows[0].id);
    assert.equal(await isAccepted(renewed.access_token), false);
    assert.deepEqual(await refresh(renewed.refresh_token), { error: "invalid_grant" });
});

test("a code can only be sent to an address a trusted client published", async (t) => {
    t.mock.method(console, "error", () => undefined);
    const parse = (query: URLSearchParams, document: typeof fetch = publishedDocument()) => parseAuthorizationRequest(query, ORIGIN, (id) => loadOAuthClient(id, document));
    assert.equal((await parse(authorization())).kind, "valid", "an app on this computer may use any port");
    for (const redirect_uri of ["https://evil.test/callback", "http://localhost:53124/other", "http://localhost@evil.test/callback", "https://localhost/callback", ""])
        assert.equal((await parse(authorization({ redirect_uri }))).kind, "invalid", redirect_uri);
    const hosted = publishedDocument({ redirect_uris: ["https://claude.ai/callback"] });
    assert.equal((await parse(authorization({ redirect_uri: "https://claude.ai/callback" }), hosted)).kind, "valid", "a hosted app's exact address");
    assert.equal((await parse(authorization({ redirect_uri: "https://claude.ai:8443/callback" }), hosted)).kind, "invalid", "another port of a hosted app");
    // Each untrusted id has a matching document waiting, so only the publisher list can refuse it. The parser catches what a fetch throws, so fetches are recorded.
    const fetched: string[] = [];
    for (const client_id of ["https://evil.test/oauth/client", "https://claude.ai.evil.test/oauth/client", "https://claude.ai/oauth/../share/client", "http://claude.ai/oauth/client", "claude", ""]) {
        const matching: typeof fetch = (url) => {
            fetched.push(String(url));
            return publishedDocument({ client_id })();
        };
        assert.equal((await parse(authorization({ client_id }), matching)).kind, "invalid", client_id);
    }
    assert.deepEqual(fetched, [], "no untrusted address is fetched");
    assert.equal((await parse(authorization(), publishedDocument({ client_id: `${CLIENT}2` }))).kind, "invalid", "a document naming another client");
    const moved: typeof fetch = (_url, init) => publishedDocument({}, init?.redirect === "manual" ? 302 : 200)();
    assert.equal((await parse(authorization(), moved)).kind, "invalid", "a document that moved");
});

test("a request without PKCE or for another server is refused back to the client", async () => {
    const refusals = [
        [{ code_challenge_method: "plain" }, "invalid_request"],
        [{ code_challenge: "" }, "invalid_request"],
        [{ response_type: "token" }, "unsupported_response_type"],
        [{ resource: "https://elsewhere.test/mcp" }, "invalid_target"],
    ] as const;
    for (const [overrides, error] of refusals) {
        const parsed = await parseAuthorizationRequest(authorization(overrides), ORIGIN, (id) => loadOAuthClient(id, publishedDocument()));
        assert.ok(parsed.kind === "refused");
        assert.equal(parsed.redirectTo, `${REDIRECT}?${new URLSearchParams({ error, iss: ORIGIN, state: "s1" })}`);
    }
});

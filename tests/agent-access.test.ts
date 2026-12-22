import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAgentGate, createAgentKeyAdmin, type AgentGate, type NewAgent } from "@/app/lib/agents/agent-access";
import { agentKeySha256, newAgentKey } from "@/app/lib/agents/agent-key";
import { MAX_AGENT_KEY_DAYS, MAX_AGENT_SPEND_USD } from "@/app/lib/agents/agent-scopes";
import { createAgentMcpEndpoint } from "@/app/lib/agents/mcp-endpoint";
import type { AgentVpsManager } from "@/app/lib/agents/vps-tools";
import { VpsManagerError } from "@/app/lib/vps-manager/errors";
import { MICROCENTS_PER_USD } from "../supabase/functions/_shared/vps-manager-money";

// Agent requests run through the real MCP endpoint and the real migration; only Supabase's transport and the VPS Manager are stand-ins.

const ADMIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SESSIONS = {
    admin: "11111111-1111-4111-8111-111111111111", password: "22222222-2222-4222-8222-222222222222",
    impersonated: "33333333-3333-4333-8333-333333333333", member: "44444444-4444-4444-8444-444444444444",
};
const PRICE = 500_000_000; // $5.00
const STALE_PRICE = 400_000_000;
const ENDPOINT = "https://bannerlordcoop.test/api/mcp";
const TOOLS = ["list_vps", "list_vps_orders", "list_vps_plans", "list_vps_providers", "order_vps"];

type Database = Awaited<ReturnType<typeof migratedDatabase>>;

/** Applies the agent migration over stub Auth tables and Supabase's default grants. */
async function migratedDatabase() {
    const db = new PGlite();
    await db.exec(`
        create role anon; create role authenticated; create role service_role bypassrls;
        alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
        alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
        create schema auth;
        create table auth.users (id uuid primary key, raw_app_meta_data jsonb, deleted_at timestamptz, banned_until timestamptz);
        create table auth.sessions (id uuid primary key, user_id uuid);
        create table auth.mfa_amr_claims (session_id uuid, authentication_method text);
        create table public.website_impersonation_sessions (session_id uuid);
        insert into auth.users values ('${ADMIN}', '{"role":"Admin"}'), ('${MEMBER}', '{"role":"User"}');
        insert into auth.sessions values ('${SESSIONS.admin}', '${ADMIN}'), ('${SESSIONS.password}', '${ADMIN}'),
            ('${SESSIONS.impersonated}', '${ADMIN}'), ('${SESSIONS.member}', '${MEMBER}');
        insert into auth.mfa_amr_claims values ('${SESSIONS.admin}', 'oauth'), ('${SESSIONS.password}', 'password'), ('${SESSIONS.impersonated}', 'magiclink');
        insert into public.website_impersonation_sessions values ('${SESSIONS.impersonated}');
    `);
    await db.exec(await readFile("supabase/migrations/20261222120000_website_agent_access.sql", "utf8"));
    return db;
}

/** A Supabase client whose `rpc` runs the SQL function as `service_role`, as PostgREST does. */
function rpcClient(db: Database): Pick<SupabaseClient, "rpc"> {
    const rpc = (name: string, args: Record<string, unknown>) => db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        const names = Object.keys(args);
        const { rows } = await tx.query<{ data: unknown }>(`select public.${name}(${names.map((key, index) => `${key} => $${index + 1}`).join(", ")}) as data`, Object.values(args));
        return { data: rows[0]?.data ?? null, error: null };
    }).catch((error: { code?: string }) => ({ data: null, error }));
    return { rpc } as unknown as Pick<SupabaseClient, "rpc">;
}

/** A VPS Manager stand-in offering one plan, cheaper in another region and at a stale price unless refreshed, and recording each order it is sent. */
function fakeManager(createOrder?: AgentVpsManager["createOrder"]) {
    type OrderCall = Parameters<AgentVpsManager["createOrder"]>;
    const sent: { providerId: OrderCall[0]; order: OrderCall[1]; key: OrderCall[2] }[] = [];
    const vps = {
        listProviders: async () => ({ items: [] }),
        listPlans: async (_providerId: string, refresh: boolean) => ({ items: [
            { planId: "vps-6", regionId: "US", price: { amountMicrocents: STALE_PRICE, currency: "USD" } },
            { planId: "vps-6", regionId: "EU", price: { amountMicrocents: refresh ? PRICE : STALE_PRICE, currency: "USD" } },
        ] }),
        createOrder: async (...[providerId, order, key]: OrderCall) => {
            sent.push({ providerId, order, key });
            return createOrder ? createOrder(providerId, order, key) : { order: { orderRef: `ref-${order.name}` } };
        },
    } as unknown as AgentVpsManager;
    return { vps, sent };
}

/** Issues a key as the administrator and returns it with its agent id. */
async function issueKey(db: Database, overrides: Partial<NewAgent> = {}, sessionId = SESSIONS.admin, userId = ADMIN) {
    const key = newAgentKey(), keySha256 = agentKeySha256(key)!;
    const id = await createAgentKeyAdmin(rpcClient(db)).create({ userId, sessionId }, { name: "buyer", scopes: ["vps.read", "vps.order"], expiresInDays: 30, spendLimitMicrocents: 2 * PRICE, ...overrides, keySha256 });
    return { key, id };
}

/** Sends one MCP request with a bearer token through the endpoint. */
function post(endpoint: (request: Request) => Promise<Response>, token: string | null, method: string, params: object = {}, headers: Record<string, string> = {}) {
    return endpoint(new Request(ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }));
}

/** The JSON-RPC message of a JSON or single-event SSE response. */
async function message(response: Response) {
    const text = await response.text();
    const data = text.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? text;
    return JSON.parse(data);
}

/** Calls one tool and returns its parsed JSON text. */
async function callTool(endpoint: (request: Request) => Promise<Response>, key: string, name: string, args: object) {
    const { result } = await message(await post(endpoint, key, "tools/call", { name, arguments: args }));
    return JSON.parse(result.content[0].text);
}

const order = (overrides: object = {}) => ({
    providerId: "contabo-vps", planId: "vps-6", regionId: "EU", imageId: "debian-13", name: "coop-1",
    expectedPriceMicrocents: PRICE, idempotencyKey: randomUUID(), reason: "Fleet is full", ...overrides,
});

/** Opens a migrated database and an endpoint over it, and closes the database after the test. */
async function setup(t: { after(fn: () => Promise<void>): void }, createOrder?: AgentVpsManager["createOrder"]) {
    const db = await migratedDatabase();
    t.after(() => db.close());
    const gate = createAgentGate(rpcClient(db));
    const manager = fakeManager(createOrder);
    const endpoint = createAgentMcpEndpoint({ gate, vps: manager.vps });
    const events = async () => (await db.query<{ action: string; outcome: string; error_code: string | null }>(
        "select action, outcome, error_code from public.website_agent_events order by started_at")).rows;
    return { db, gate, endpoint, events, ...manager };
}

test("a key is never stored in plaintext, and no API role can read the stored hash", async (t) => {
    const { db } = await setup(t);
    const { key } = await issueKey(db);
    const stored = JSON.stringify((await db.query("select * from public.website_agents")).rows);
    assert.ok(!stored.includes(key));
    assert.ok(stored.includes(createHash("sha256").update(key).digest("hex")));
    assert.ok(!JSON.stringify(await createAgentKeyAdmin(rpcClient(db)).overview()).includes(agentKeySha256(key)!));
    for (const role of ["anon", "authenticated", "service_role"]) {
        await db.exec(`set role ${role}`);
        for (const table of ["website_agents", "website_agent_events"]) await assert.rejects(db.query(`select * from public.${table}`), { code: "42501" });
        await db.exec("reset role");
    }
});

test("no browser role can call any agent function", async (t) => {
    const { db } = await setup(t);
    const { rows } = await db.query<{ name: string; open: boolean }>(`select proname as name, has_function_privilege('anon', oid, 'execute')
        or has_function_privilege('authenticated', oid, 'execute') as open from pg_proc where proname like 'website_agent%'`);
    assert.ok(rows.length > 0);
    assert.deepEqual(rows.filter(({ open }) => open), []);
});

test("only an administrator's own session can issue or revoke a key, and an automated password session cannot issue one", async (t) => {
    const { db } = await setup(t);
    for (const [sessionId, userId] of [[SESSIONS.password, ADMIN], [SESSIONS.impersonated, ADMIN], [SESSIONS.member, MEMBER], [SESSIONS.member, ADMIN]]) {
        await assert.rejects(issueKey(db, {}, sessionId, userId), /website_agent_create failed \(42501\)/u);
    }
    const { id } = await issueKey(db);
    for (const [sessionId, userId] of [[SESSIONS.impersonated, ADMIN], [SESSIONS.member, MEMBER], [SESSIONS.member, ADMIN]]) {
        await assert.rejects(createAgentKeyAdmin(rpcClient(db)).revoke({ userId, sessionId }, id), /website_agent_revoke failed \(42501\)/u);
    }
});

test("a key cannot be issued without a bounded expiry or, for ordering, a bounded spend limit", async (t) => {
    const { db } = await setup(t);
    for (const invalid of [{ expiresInDays: -1 }, { expiresInDays: 91 }, { spendLimitMicrocents: 0 }, { spendLimitMicrocents: 100_000_000_001 }, { scopes: ["vps.read"] as const, spendLimitMicrocents: 1 }]) {
        await assert.rejects(issueKey(db, invalid), /23514/u);
    }
    assert.ok(await issueKey(db, { expiresInDays: MAX_AGENT_KEY_DAYS, spendLimitMicrocents: MAX_AGENT_SPEND_USD * MICROCENTS_PER_USD }), "the form's own limits are allowed");
});

test("a missing, malformed, unknown, revoked or expired key, or a Supabase token, is refused with 401", async (t) => {
    const { db, endpoint } = await setup(t);
    const revoked = await issueKey(db);
    assert.equal((await post(endpoint, revoked.key, "tools/list")).status, 200);
    await createAgentKeyAdmin(rpcClient(db)).revoke({ userId: ADMIN, sessionId: SESSIONS.admin }, revoked.id);
    const expired = newAgentKey();
    await db.query(`insert into public.website_agents (name, scopes, key_sha256, spend_limit_microcents, created_by, created_at, expires_at)
        values ('old', '{vps.read}', $1, 0, $2, now() - interval '2 days', now() - interval '1 second')`, [agentKeySha256(expired), ADMIN]);
    for (const token of [null, "bcweb_short", newAgentKey(), revoked.key, expired, "eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.c2ln"]) {
        const response = await post(endpoint, token, "tools/list");
        assert.equal(response.status, 401);
        assert.match(response.headers.get("www-authenticate") ?? "", /^Bearer/u);
    }
});

test("a key stops working while its issuer is demoted, banned or deleted", async (t) => {
    const { db, endpoint } = await setup(t);
    const { key } = await issueKey(db);
    for (const change of [`raw_app_meta_data = '{"role":"User"}'`, "banned_until = now() + interval '1 day'", "deleted_at = now()"]) {
        await db.query(`update auth.users set ${change} where id = $1`, [ADMIN]);
        assert.equal((await post(endpoint, key, "tools/list")).status, 401, change);
        await db.query(`update auth.users set raw_app_meta_data = '{"role":"Admin"}', banned_until = null, deleted_at = null where id = $1`, [ADMIN]);
        assert.equal((await post(endpoint, key, "tools/list")).status, 200);
    }
});

test("a key revoked after authentication still cannot start an action", async (t) => {
    const { db, gate } = await setup(t);
    const { id } = await issueKey(db);
    await createAgentKeyAdmin(rpcClient(db)).revoke({ userId: ADMIN, sessionId: SESSIONS.admin }, id);
    assert.deepEqual(await gate.begin({ agentId: id, name: "list_vps", scope: "vps.read", request: {} }), { status: "denied", code: "key_inactive" });
});

test("a browser request from another site is refused even with a valid key", async (t) => {
    const { db, endpoint } = await setup(t);
    const { key } = await issueKey(db);
    assert.equal((await post(endpoint, key, "tools/list", {}, { origin: "https://evil.test" })).status, 403);
});

test("an order-scoped key cannot reach destructive, payment, role or key actions", async (t) => {
    const { db, endpoint } = await setup(t);
    const { key } = await issueKey(db);
    const { result } = await message(await post(endpoint, key, "tools/list"));
    assert.deepEqual(result.tools.map(({ name }: { name: string }) => name).sort(), TOOLS);
});

test("both the 2025 handshake and the stateless 2026-07-28 protocol are served", async (t) => {
    const { db, endpoint } = await setup(t);
    const { key } = await issueKey(db);
    const legacy = await message(await post(endpoint, key, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }));
    assert.equal(legacy.result.protocolVersion, "2025-11-25");
    const envelope = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
    const modern = await message(await post(endpoint, key, "tools/list", { _meta: envelope }, { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/list" }));
    assert.equal(modern.result.tools.length, TOOLS.length);
});

test("a read-only key cannot order, and the refused attempt is audited", async (t) => {
    const { db, endpoint, events, sent } = await setup(t);
    const { key } = await issueKey(db, { scopes: ["vps.read"], spendLimitMicrocents: 0 });
    assert.equal((await callTool(endpoint, key, "order_vps", order())).error, "scope_missing");
    assert.deepEqual(await callTool(endpoint, key, "list_vps_providers", {}), { items: [] });
    assert.deepEqual(sent, []);
    assert.deepEqual(await events(), [
        { action: "order_vps", outcome: "failed", error_code: "scope_missing" },
        { action: "list_vps_providers", outcome: "succeeded", error_code: null },
    ]);
});

test("an action that can spend is refused unless it reserves money under an idempotency key", async (t) => {
    const { db, gate, events } = await setup(t);
    const { id } = await issueKey(db);
    await assert.rejects(gate.begin({ agentId: id, name: "order_vps", scope: "vps.order", request: {} }), /22023/u);
    assert.deepEqual(await events(), []);
});

test("one key's orders are never replayed to, or counted against, another key", async (t) => {
    const { db, endpoint, sent } = await setup(t);
    const request = order();
    for (let count = 0; count < 2; count += 1) {
        const { key } = await issueKey(db, { spendLimitMicrocents: PRICE });
        assert.ok((await callTool(endpoint, key, "order_vps", request)).order);
    }
    assert.equal(new Set(sent.map(({ key }) => key)).size, 2);
});

test("a retried order replays its result and never reaches the vendor twice", async (t) => {
    const { db, endpoint, sent } = await setup(t);
    const { key, id } = await issueKey(db);
    const request = order();
    const first = await callTool(endpoint, key, "order_vps", request);
    assert.equal(first.order.orderRef, "ref-coop-1");
    assert.deepEqual(await callTool(endpoint, key, "order_vps", request), first);
    assert.equal((await callTool(endpoint, key, "order_vps", { ...request, name: "coop-2" })).error, "idempotency_key_reused");
    const { rows } = await db.query<{ id: string }>("select id from public.website_agent_events");
    assert.deepEqual(sent, [{
        providerId: "contabo-vps", key: rows[0].id,
        order: { planId: "vps-6", regionId: "EU", imageId: "debian-13", name: "coop-1", reason: `[website agent ${id}] Fleet is full` },
    }]);
});

test("an order with an unknown outcome is never resent, keeps its money reserved and is logged with its cause", async (t) => {
    const cause = new VpsManagerError("timeout", "The VPS Manager did not answer in time.");
    const { db, endpoint, events, sent } = await setup(t, async () => { throw cause; });
    const log = t.mock.method(console, "error", () => undefined);
    const { key } = await issueKey(db, { spendLimitMicrocents: PRICE });
    const request = order();
    for (let attempt = 0; attempt < 2; attempt += 1) assert.equal((await callTool(endpoint, key, "order_vps", request)).error, "outcome_unknown");
    assert.equal((await callTool(endpoint, key, "order_vps", order({ name: "coop-2" }))).error, "spend_limit_exceeded");
    assert.equal(sent.length, 1);
    assert.deepEqual((await events()).map(({ outcome }) => outcome), ["unknown", "failed"]);
    assert.deepEqual(log.mock.calls.map(({ arguments: logged }) => logged.slice(1)), [[{ eventId: sent[0].key }, cause]]);
});

test("a refusal of the website's own manager key is not reported as a problem with the agent's key", async (t) => {
    const { db, gate, vps, events } = await setup(t);
    const { key } = await issueKey(db);
    const endpoint = createAgentMcpEndpoint({ gate, vps: { ...vps, listProviders: async () => { throw new VpsManagerError("unauthenticated", "Sign in."); } } });
    assert.equal((await callTool(endpoint, key, "list_vps_providers", {})).error, "manager_access_refused");
    assert.deepEqual(await events(), [{ action: "list_vps_providers", outcome: "failed", error_code: "manager_access_refused" }]);
});

test("a key cannot order past its total spend limit, and a refused order gives its money back", async (t) => {
    let refused = false;
    const { db, endpoint, sent } = await setup(t, async (_provider, { name }) => {
        if (!refused) {
            refused = true;
            throw new VpsManagerError("order_name_in_use", "That name is in use.");
        }
        return { order: { orderRef: `ref-${name}` } } as never;
    });
    const { key } = await issueKey(db);
    const retried = order();
    assert.equal((await callTool(endpoint, key, "order_vps", retried)).error, "order_name_in_use");
    assert.ok((await callTool(endpoint, key, "order_vps", retried)).order);
    assert.ok((await callTool(endpoint, key, "order_vps", order({ name: "coop-2" }))).order);
    assert.equal((await callTool(endpoint, key, "order_vps", order({ name: "coop-3" }))).error, "spend_limit_exceeded");
    assert.equal(sent.length, 3);
});

test("an order is refused when the live price is not the price the agent approved", async (t) => {
    const { db, endpoint, sent } = await setup(t);
    const { key } = await issueKey(db);
    assert.equal((await callTool(endpoint, key, "order_vps", order({ expectedPriceMicrocents: STALE_PRICE }))).error, "price_changed");
    assert.deepEqual(sent, []);
});

test("an order that cannot be audited first is never sent", async (t) => {
    const { db, gate, vps, sent } = await setup(t);
    t.mock.method(console, "error", () => undefined);
    const { key } = await issueKey(db);
    const broken: AgentGate = { ...gate, begin: async () => { throw new Error("database down"); } };
    assert.equal((await callTool(createAgentMcpEndpoint({ gate: broken, vps }), key, "order_vps", order())).error, "internal_error");
    assert.deepEqual(sent, []);
});

test("an order whose audit row never settles still reaches the agent, and is neither resent nor given its money back", async (t) => {
    const { db, gate, vps, sent } = await setup(t);
    t.mock.method(console, "error", () => undefined);
    const { key } = await issueKey(db, { spendLimitMicrocents: PRICE });
    const endpoint = createAgentMcpEndpoint({ gate: { ...gate, finish: async () => { throw new Error("database down"); } }, vps });
    const request = order();
    assert.equal((await callTool(endpoint, key, "order_vps", request)).order.orderRef, "ref-coop-1");
    assert.equal((await callTool(endpoint, key, "order_vps", request)).error, "outcome_unknown");
    assert.equal((await callTool(endpoint, key, "order_vps", order({ name: "coop-2" }))).error, "spend_limit_exceeded");
    assert.equal(sent.length, 1);
});

test("an unexpected read failure is logged with its cause but hidden from the agent", async (t) => {
    const { db, gate, vps } = await setup(t);
    const log = t.mock.method(console, "error", () => undefined);
    const { key } = await issueKey(db);
    const cause = new RangeError("secret detail");
    const endpoint = createAgentMcpEndpoint({ gate, vps: { ...vps, listProviders: async () => { throw cause; } } });
    assert.deepEqual(await callTool(endpoint, key, "list_vps_providers", {}), { error: "internal_error", message: "The action failed." });
    assert.ok(log.mock.calls.some(({ arguments: logged }) => (logged as unknown[]).includes(cause)));
});

test("the admin page sees each key's status and spend, and what it did", async (t) => {
    const { db, endpoint } = await setup(t);
    const admin = createAgentKeyAdmin(rpcClient(db));
    const active = await issueKey(db, { name: "active" });
    const revoked = await issueKey(db, { name: "revoked" });
    await admin.revoke({ userId: ADMIN, sessionId: SESSIONS.admin }, revoked.id);
    await db.query(`insert into public.website_agents (name, scopes, key_sha256, spend_limit_microcents, created_by, created_at, expires_at) values
        ('expired', '{vps.read}', repeat('a', 64), 0, $1, now() - interval '2 days', now() - interval '1 second'),
        ('orphaned', '{vps.read}', repeat('b', 64), 0, $2, now(), now() + interval '1 day')`, [ADMIN, MEMBER]);
    await callTool(endpoint, active.key, "order_vps", order());
    await callTool(endpoint, active.key, "order_vps", order({ name: "coop-2", expectedPriceMicrocents: STALE_PRICE }));

    const { agents, events } = await admin.overview();
    assert.deepEqual(Object.fromEntries(agents.map(({ name, status }) => [name, status])), { active: "active", revoked: "revoked", expired: "expired", orphaned: "issuer_not_admin" });
    assert.equal(agents.find(({ id }) => id === active.id)?.spentMicrocents, PRICE);
    assert.deepEqual(events.map(({ agentId, action, amountMicrocents, outcome, errorCode }) => ({ agentId, action, amountMicrocents, outcome, errorCode })), [
        { agentId: active.id, action: "order_vps", amountMicrocents: STALE_PRICE, outcome: "failed", errorCode: "price_changed" },
        { agentId: active.id, action: "order_vps", amountMicrocents: PRICE, outcome: "succeeded", errorCode: null },
    ]);
});

test("each agent is limited to 30 actions a minute of its own", async (t) => {
    const { db, gate } = await setup(t);
    const { id } = await issueKey(db);
    const read = { agentId: id, name: "list_vps", scope: "vps.read" as const, request: {} };
    await db.query(`insert into public.website_agent_events (agent_id, action, request, outcome, started_at)
        select $1, 'list_vps', '{}', 'started', now() - interval '61 seconds' from generate_series(1, 30)`, [id]);
    for (let count = 0; count < 30; count += 1) assert.equal((await gate.begin(read)).status, "started");
    assert.deepEqual(await gate.begin(read), { status: "denied", code: "rate_limited" });
    assert.equal((await gate.begin({ ...read, agentId: (await issueKey(db)).id })).status, "started");
});

test("keys and audit events cannot be deleted or rewritten, even by the table owner", async (t) => {
    const { db, endpoint, gate } = await setup(t);
    const { key, id } = await issueKey(db);
    const revoked = await issueKey(db);
    await createAgentKeyAdmin(rpcClient(db)).revoke({ userId: ADMIN, sessionId: SESSIONS.admin }, revoked.id);
    await callTool(endpoint, key, "list_vps_providers", {});
    await gate.begin({ agentId: id, name: "list_vps", scope: "vps.read", request: {} });
    for (const statement of [
        "delete from public.website_agents", "update public.website_agents set expires_at = expires_at + interval '1 day'",
        "update public.website_agents set scopes = '{vps.read}', revoked_at = now(), revoked_by = created_by",
        "update public.website_agents set revoked_at = null, revoked_by = null where revoked_at is not null",
        "update public.website_agent_events set outcome = 'succeeded', finished_at = now(), action = 'other' where outcome = 'started'",
        "delete from public.website_agent_events", "update public.website_agent_events set outcome = 'failed'",
        "truncate public.website_agents, public.website_agent_events", "truncate public.website_agent_events",
    ]) await assert.rejects(db.exec(statement), { code: "42501" }, statement);
});

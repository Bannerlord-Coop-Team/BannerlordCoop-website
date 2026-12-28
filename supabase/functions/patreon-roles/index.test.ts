import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { createCreatorTokenProvider, PATREON_TOKEN_URL, staticCreatorToken } from "../_shared/patreon-creator-token.ts";
import { DatabaseContention } from "../_shared/database-contention.ts";
import { createPatreonRoleHandler, createPatreonRoleRpc, parsePatreonMembership } from "../_shared/patreon-roles.ts";

const campaignId = "12345";
const tierId = "28995946";
const memberId = "11111111-1111-4111-8111-111111111111";
const token = "22222222-2222-4222-8222-222222222222";
const webhookSecret = "webhook-secret-for-fixtures";
const syncSecret = "scheduler-secret-for-fixtures";
const creatorAccessToken = "creator-token-for-fixtures";

function membership() {
    return {
        data: {
            type: "member", id: memberId,
            attributes: { email: "Patron@Example.com", is_free_trial: false, is_gifted: false, last_charge_status: "Paid" },
            relationships: {
                campaign: { data: { type: "campaign", id: campaignId } },
                user: { data: { type: "user", id: "123" } },
                currently_entitled_tiers: { data: [{ type: "tier", id: tierId }] },
            },
        },
        included: [{ type: "user", id: "123", attributes: { email: "patron@example.com", is_email_verified: true } }],
    };
}

function webhook(body = JSON.stringify(membership()), event = "members:pledge:create", secret = webhookSecret) {
    return new Request("https://example.test/functions/v1/patreon-roles", {
        method: "POST", body,
        headers: { "x-patreon-event": event, "x-patreon-signature": createHmac("md5", secret).update(body).digest("hex") },
    });
}

function sync(key = syncSecret) {
    return new Request("https://example.test/functions/v1/patreon-roles", { method: "POST", headers: { "x-patreon-sync-key": key } });
}

function setup(fetchImplementation: typeof fetch = async () => Response.json(membership())) {
    const calls: { operation: string; input: Record<string, unknown> }[] = [];
    const options = {
        campaignId, tierId, creatorToken: staticCreatorToken(creatorAccessToken), webhookSecret, syncSecret, fetchImplementation,
        rpc: async (operation: string, input: Record<string, unknown>): Promise<unknown> => {
            calls.push({ operation, input });
            if (operation === "acquire") return { token, jobs: [{ memberId, generation: 1 }], cursor: "", scanDue: false };
            return {};
        },
    };
    return { calls, options, handler: createPatreonRoleHandler(options) };
}

test("signed webhooks queue only a member ID; cancellation payload never revokes directly", async () => {
    const { handler, calls } = setup(async () => { throw new Error("webhook must not call Patreon"); });
    for (const event of ["members:create", "members:update", "members:delete", "members:pledge:create", "members:pledge:update", "members:pledge:delete"]) {
        assert.equal((await handler(webhook(undefined, event))).status, 202);
    }
    assert.deepEqual(calls, Array(6).fill({ operation: "queue", input: { memberId } }));
});

test("rejects missing/tampered signatures, wrong campaigns, unsupported events and oversized bodies", async () => {
    const { handler, calls } = setup();
    assert.equal((await handler(webhook(undefined, undefined, "wrong-secret"))).status, 401);
    const request = webhook();
    request.headers.delete("x-patreon-signature");
    assert.equal((await handler(request)).status, 401);
    const data = membership();
    data.data.relationships.campaign.data.id = "999";
    assert.equal((await handler(webhook(JSON.stringify(data)))).status, 400);
    assert.equal((await handler(webhook(undefined, "posts:publish"))).status, 400);
    assert.equal((await handler(webhook("x".repeat(1024 * 1024 + 1)))).status, 400);
    assert.deepEqual(calls, []);
});

test("queue failures return retryable errors without leaking upstream data", async () => {
    const { options } = setup();
    options.rpc = async () => { throw new Error("secret and patron@example.com"); };
    const response = await createPatreonRoleHandler(options)(webhook());
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { code: "queue_unavailable" });
});

test("matches the configured tier and returns the stable linked identity", () => {
    const data = membership();
    assert.deepEqual(parsePatreonMembership(data, campaignId, tierId, memberId), {
        memberId, userId: "123", eligible: true,
    });
    data.data.relationships.currently_entitled_tiers.data = [{ type: "tier", id: "456" }];
    assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, false);
});

test("paid-through cancellation retains role; explicit loss of tier revokes it", () => {
    const data = { ...membership(), patron_status: "former_patron" };
    assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, true);
    data.data.relationships.currently_entitled_tiers.data = [];
    assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, false);
});

test("trials and failed or reversed charges do not grant the paid benefit; gifts with current tier do", () => {
    const data = membership();
    data.data.attributes.is_free_trial = true;
    assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, false);
    data.data.attributes.is_free_trial = false;
    for (const status of ["Declined", "Refunded", "Refunded by Patreon", "Fraud"]) {
        data.data.attributes.last_charge_status = status;
        assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, false, status);
    }
    // Reset to a failed charge so only the gift can grant the benefit.
    data.data.attributes.last_charge_status = "Declined";
    data.data.attributes.is_gifted = true;
    assert.equal(parsePatreonMembership(data, campaignId, tierId, memberId).eligible, true);
});

test("email visibility does not affect verified OAuth identity membership", () => {
    const data = membership();
    data.data.attributes.email = "";
    data.included[0].attributes.is_email_verified = false;
    data.included[0].attributes.email = "other@example.com";
    assert.deepEqual(parsePatreonMembership(data, campaignId, tierId, memberId), {
        memberId, userId: "123", eligible: true,
    });
    assert.throws(() => parsePatreonMembership(data, "999", tierId, memberId));
    assert.throws(() => parsePatreonMembership(data, campaignId, tierId, token));
    const incomplete = structuredClone(data) as Record<string, unknown>;
    (incomplete.data as Record<string, unknown>).relationships = {};
    assert.throws(() => parsePatreonMembership(incomplete, campaignId, tierId, memberId));
});

test("scheduler secret is distinct from webhook/creator credentials", async () => {
    const { handler, calls } = setup();
    for (const key of [webhookSecret, creatorAccessToken, "wrong"]) assert.equal((await handler(sync(key))).status, 401);
    assert.deepEqual(calls, []);
    const { options } = setup();
    assert.throws(() => createPatreonRoleHandler({ ...options, syncSecret: webhookSecret }));
    assert.throws(() => createPatreonRoleHandler({ ...options, syncSecret: "short" }));
});

test("an expired creator token is rotated through the stored refresh token and the member read retried", async () => {
    const store = { generation: 1, accessToken: "expired-creator-token-fixture", refreshToken: "stored-refresh-token-fixture" };
    const tokenOperations: string[] = [];
    const authorizations: string[] = [];
    const fetchImplementation: typeof fetch = async (input, init) => {
        if (String(input) === PATREON_TOKEN_URL) {
            assert.equal(new URLSearchParams(String(init?.body)).get("refresh_token"), "stored-refresh-token-fixture");
            return Response.json({ access_token: "rotated-creator-token-fixture", refresh_token: "rotated-refresh-token-fixture", expires_in: 2_678_400 });
        }
        const authorization = new Headers(init?.headers).get("authorization") ?? "";
        authorizations.push(authorization);
        return authorization === "Bearer rotated-creator-token-fixture" ? Response.json(membership()) : new Response(null, { status: 401 });
    };
    const { options, calls } = setup(fetchImplementation);
    const handler = createPatreonRoleHandler({ ...options, creatorToken: createCreatorTokenProvider({
        clientId: "client-id-fixture", clientSecret: "client-secret-fixture", fetchImplementation,
        bootstrap: { accessToken: "bootstrap-creator-token-fixture", refreshToken: "bootstrap-refresh-token-fixture" },
        rpc: async (operation, input) => {
            tokenOperations.push(operation);
            if (operation === "read") return { configured: true, ...store, refreshDue: false };
            if (operation === "rotate") {
                assert.equal(input.generation, store.generation);
                Object.assign(store, { generation: 2, accessToken: input.accessToken, refreshToken: input.refreshToken });
                return { rotated: true, generation: 2 };
            }
            throw new Error(`unexpected ${operation}`);
        },
    }) });
    assert.equal((await handler(sync())).status, 200);
    assert.deepEqual(authorizations, ["Bearer expired-creator-token-fixture", "Bearer rotated-creator-token-fixture"]);
    assert.deepEqual(tokenOperations, ["read", "read", "rotate"]);
    assert.deepEqual(calls.map((call) => call.operation), ["acquire", "complete", "release"]);
    assert.equal(store.refreshToken, "rotated-refresh-token-fixture");
});

test("worker fetches authoritative fixed-origin membership and completes under its generation/lease", async () => {
    const { handler, calls } = setup(async (input, init) => {
        const url = new URL(String(input));
        assert.equal(url.origin, "https://www.patreon.com");
        assert.equal(url.pathname, `/api/oauth2/v2/members/${memberId}`);
        assert.equal(url.searchParams.get("fields[user]"), null);
        assert.equal(url.searchParams.get("fields[member]"), "is_free_trial,is_gifted,last_charge_status");
        assert.equal(init?.redirect, "error");
        assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${creatorAccessToken}`);
        return Response.json(membership());
    });
    assert.equal((await handler(sync())).status, 200);
    assert.deepEqual(calls.map((call) => call.operation), ["acquire", "complete", "release"]);
    assert.deepEqual(calls[1].input, { token, generation: 1, memberId, userId: "123", eligible: true });
});

test("Patreon document: role-only reads reject an error alongside a valid member", async () => {
    const { handler, calls } = setup(async () => Response.json({ ...membership(), errors: [{ detail: "untrusted" }] }));
    assert.equal((await handler(sync())).status, 503);
    assert.deepEqual(calls.map(call => call.operation), ["acquire", "failed", "release"]);
    assert.equal(calls[1].input.detail, "invalid_document");
});

test("404, throttling, token expiry, oversized and malformed responses never become revocations", async () => {
    for (const response of [
        new Response(null, { status: 404 }), new Response(null, { status: 401 }), new Response(null, { status: 429 }),
        Response.json({}), new Response("x".repeat(1024 * 1024 + 1)),
    ]) {
        const { handler, calls } = setup(async () => response);
        assert.equal((await handler(sync())).status, 503);
        assert.deepEqual(calls.map((call) => call.operation), ["acquire", "failed", "release"]);
    }
});

const memberResponseFailures = [
    ["missing member", () => new Response(null, { status: 404 }), "member_not_found"],
    ["invalid JSON", () => new Response("{"), "invalid_json"],
    ["oversized body", () => new Response("x".repeat(1024 * 1024 + 1)), "oversized_response"],
    ["invalid member evidence", () => Response.json({}), "invalid_document"],
] as const;
for (const [description, memberResponse, detail] of memberResponseFailures) {
    test(description + " leaves the next member eligible for reconciliation", async () => {
        const malformedMember = "33333333-3333-4333-8333-333333333333";
        const { options, calls } = setup(async input => {
            const url = new URL(String(input));
            assert.equal(url.origin, "https://www.patreon.com");
            if (url.pathname === `/api/oauth2/v2/members/${malformedMember}`) return memberResponse();
            assert.equal(url.pathname, `/api/oauth2/v2/members/${memberId}`);
            return Response.json(membership());
        });
        const rpc = options.rpc;
        options.rpc = async (operation, input) => {
            const result = await rpc(operation, input);
            return operation === "acquire"
                ? { ...(result as object), jobs: [{ memberId: malformedMember, generation: 2 }, { memberId, generation: 1 }] }
                : result;
        };
        assert.equal((await createPatreonRoleHandler(options)(sync())).status, 503);
        assert.deepEqual(calls.slice(1), [
            { operation: "complete", input: { token, generation: 1, memberId, userId: "123", eligible: true } },
            { operation: "failed", input: { token, memberId: malformedMember, generation: 2, reason: "evidence_unavailable", detail,
                ...(detail === "member_not_found" && { validated: true }) } },
            { operation: "release", input: { token } },
        ]);
    });
}

for (const [description, rejection, expectedStatus] of [
    ["a member-specific completion rejection", new Error("patreon_identity_changed"), 503],
    ["a deferred member completion", new DatabaseContention(), 202],
] as const) {
    test(description + " does not discard later valid reads", async () => {
        const rejectedMember = "33333333-3333-4333-8333-333333333333";
        const { options, calls } = setup(async input => {
            const url = new URL(String(input));
            const result = membership();
            if (url.pathname === `/api/oauth2/v2/members/${rejectedMember}`) result.data.id = rejectedMember;
            assert.equal(url.origin + url.pathname, `https://www.patreon.com/api/oauth2/v2/members/${result.data.id}`);
            return Response.json(result);
        });
        const rpc = options.rpc;
        options.rpc = async (operation, input) => {
            const result = await rpc(operation, input);
            if (operation === "acquire") {
                return { ...(result as object), jobs: [{ memberId: rejectedMember, generation: 2 }, { memberId, generation: 1 }] };
            }
            if (operation === "complete" && input.memberId === rejectedMember) throw rejection;
            return result;
        };
        assert.equal((await createPatreonRoleHandler(options)(sync())).status, expectedStatus);
        assert.deepEqual(calls.slice(1), [
            { operation: "complete", input: { token, generation: 2, memberId: rejectedMember, userId: "123", eligible: true } },
            { operation: "complete", input: { token, generation: 1, memberId, userId: "123", eligible: true } },
            ...(expectedStatus === 503
                ? [{ operation: "failed", input: { token, memberId: rejectedMember, generation: 2, reason: "reconciliation_failed", detail: "patreon_identity_changed" } }]
                : []),
            { operation: "release", input: { token } },
        ]);
    });
}

test("only the exact PostgREST identity rejection explains a changed linked identity", async () => {
    for (const [code, message, changed] of [
        ["P0001", "patreon_identity_changed", true],
        ["P0001", "patreon_identity_changed: private", false],
        ["22000", "patreon_identity_changed", false],
    ] as const) {
        const rpc = createPatreonRoleRpc({
            supabaseUrl: "https://project.supabase.co", serviceKey: "fixture-service-role-key", campaignId, tierId,
            fetchImplementation: async () => Response.json({ code, message, details: "private" }, { status: 400 }),
        });
        await assert.rejects(rpc("complete", {}), { message: changed ? "patreon_identity_changed" : "http_error" });
    }
});

test("an unlinked member 404 is durably deferred without reporting an operational error", async () => {
    const { options, calls } = setup(async () => new Response(null, { status: 404 }));
    const rpc = options.rpc;
    options.rpc = async (operation, input) => operation === "failed"
        ? { deferred: true }
        : rpc(operation, input);
    const response = await createPatreonRoleHandler(options)(sync());
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { code: "sync_deferred" });
    assert.deepEqual(calls.map((call) => call.operation), ["acquire", "release"]);
});

test("a current worker lease prevents duplicate work", async () => {
    const { options } = setup(async () => { throw new Error("must not fetch"); });
    options.rpc = async () => null;
    const response = await createPatreonRoleHandler(options)(sync());
    assert.deepEqual(await response.json(), { code: "already_running" });
});

test("discovery is paginated through a validated cursor and never follows arbitrary links", async () => {
    for (const next of [
        `https://www.patreon.com/api/oauth2/v2/campaigns/${campaignId}/members?page%5Bcursor%5D=page-two`,
        "https://attacker.example/?page%5Bcursor%5D=stolen",
    ]) {
        const { options, calls } = setup(async () => Response.json({ data: [membership().data], links: { next } }));
        const rpc = options.rpc;
        options.rpc = async (operation, input) => operation === "acquire"
            ? { token, jobs: [], cursor: "", scanDue: true, scanGeneration: 1 } : rpc(operation, input);
        const response = await createPatreonRoleHandler(options)(sync());
        if (next.includes("attacker")) {
            assert.equal(response.status, 503);
            assert.deepEqual(calls.map((call) => call.operation), ["release"]);
        } else {
            assert.equal(response.status, 200);
            assert.deepEqual(calls[0], { operation: "discovered", input: { token, memberIds: [memberId], members: [{ memberId, userId: "123" }], cursor: "1/ page-two", scanGeneration: 1 } });
        }
    }
});

test("RPC adapter only calls the fixed service-role-only function", async () => {
    const rpc = createPatreonRoleRpc({
        supabaseUrl: "https://project.supabase.co", serviceKey: "fixture-service-role-key", campaignId, tierId,
        fetchImplementation: async (url, init) => {
            assert.equal(String(url), "https://project.supabase.co/rest/v1/rpc/patreon_role_sync");
            assert.equal(init?.redirect, "error");
            assert.deepEqual(JSON.parse(String(init?.body)), { p_campaign: campaignId, p_tier: tierId, p_operation: "queue", p_input: { memberId } });
            return Response.json({ queued: true });
        },
    });
    assert.deepEqual(await rpc("queue", { memberId }), { queued: true });
});

test("discovery consumes V2 metadata cursors and sends the saved cursor on the next request", async () => {
    for (const [next, links] of [
        ["page-two", undefined], [null, undefined], ["page-two", {}],
        ["page-two", { next: `https://www.patreon.com/api/oauth2/v2/campaigns/${campaignId}/members?page%5Bcursor%5D=page-two` }],
    ] as const) {
        const { options, calls } = setup(async (input) => {
            const url = new URL(String(input));
            assert.equal(url.pathname, `/api/oauth2/v2/campaigns/${campaignId}/members`);
            assert.equal(url.searchParams.get("include"), "campaign,user");
            assert.equal(url.searchParams.get("page[cursor]"), "page-one");
            return Response.json({ data: [membership().data], meta: { pagination: { cursors: { next } } }, links });
        });
        const rpc = options.rpc;
        options.rpc = async (operation, input) => operation === "acquire"
            ? { token, jobs: [], cursor: "1/ page-one", scanDue: true, scanGeneration: 1 } : rpc(operation, input);
        assert.equal((await createPatreonRoleHandler(options)(sync())).status, 200);
        assert.deepEqual(calls[0], { operation: "discovered", input: { token, memberIds: [memberId], members: [{ memberId, userId: "123" }], cursor: next ? `2/ ${next}` : "", scanGeneration: 1 } });
    }
});

test("discovery rejects duplicate members or missing stable identities before committing a page", async () => {
    const missingIdentity = structuredClone(membership().data);
    Reflect.deleteProperty(missingIdentity.relationships, "user");
    for (const data of [[membership().data, membership().data], [missingIdentity]]) {
        const { options, calls } = setup(async () => Response.json({ data, meta: { pagination: { cursors: { next: null } } } }));
        const rpc = options.rpc;
        options.rpc = async (operation, input) => operation === "acquire"
            ? { token, jobs: [], cursor: "", scanDue: true, scanGeneration: 1 } : rpc(operation, input);
        assert.equal((await createPatreonRoleHandler(options)(sync())).status, 503);
        assert.deepEqual(calls.map(call => call.operation), ["release"]);
    }
});

test("invalid or inconsistent pagination never advances discovery", async () => {
    for (const pagination of [
        { meta: null }, { meta: { pagination: { total: "1" } } }, { meta: { pagination: { cursors: null } } },
        ...[7, {}, "x".repeat(1025), "page-one", "bad\ncursor"].map((next) => ({ meta: { pagination: { cursors: { next } } } })),
        { meta: { pagination: { cursors: { next: "page-two" } } }, links: { next: null } },
        { meta: { pagination: { cursors: { next: null } } }, links: { next: `https://www.patreon.com/api/oauth2/v2/campaigns/${campaignId}/members?page%5Bcursor%5D=page-two` } },
    ]) {
        const { options, calls } = setup(async () => Response.json({ data: [membership().data], ...pagination }));
        const rpc = options.rpc;
        options.rpc = async (operation, input) => operation === "acquire"
            ? { token, jobs: [], cursor: "1/ page-one", scanDue: true, scanGeneration: 1 } : rpc(operation, input);
        assert.equal((await createPatreonRoleHandler(options)(sync())).status, 503);
        assert.deepEqual(calls.map((call) => call.operation), ["release"]);
    }
});

test("lock refusal is a normal deferred worker outcome and never marks upstream failure", async () => {
    const { DatabaseContention }=await import("../_shared/database-contention.ts");
    for(const refused of ["acquire","complete","release"]) {
        const calls:string[]=[];
        const handler=createPatreonRoleHandler({campaignId,tierId,creatorToken: staticCreatorToken(creatorAccessToken),webhookSecret,syncSecret,
            fetchImplementation:async()=>Response.json(membership()),
            rpc:async(op)=>{calls.push(op);if(op===refused)throw new DatabaseContention();if(op==="acquire")return {token,jobs:[{memberId,generation:1}],scanDue:false};return {applied:true};},
        });
        const response=await handler(new Request("https://example.test",{method:"POST",headers:{"x-patreon-sync-key":syncSecret}}));
        assert.equal(response.status,202);assert.deepEqual(await response.json(),{code:"sync_deferred"});assert.ok(!calls.includes("failed"));
    }
    const rpc=createPatreonRoleRpc({supabaseUrl:"https://project.supabase.co",serviceKey:"synthetic-service-role-only",campaignId,tierId,fetchImplementation:async()=>Response.json({code:"55P03",message:"private"},{status:500})});
    await assert.rejects(rpc("queue",{memberId}),DatabaseContention);
    const typedRetry=createPatreonRoleRpc({supabaseUrl:"https://project.supabase.co",serviceKey:"synthetic-service-role-only",campaignId,tierId,fetchImplementation:async()=>Response.json({retry:true})});
    await assert.rejects(typedRetry("acquire",{}),DatabaseContention);
    assert.deepEqual(await typedRetry("failed",{}),{retry:true});
});

test("release contention does not hide an actionable worker failure", async () => {
    const { DatabaseContention }=await import("../_shared/database-contention.ts");
    for (const [jobs, scanDue, fetchImplementation, code] of [
        [[{memberId,generation:1}],false,async()=>new Response(null,{status:429}),"sync_incomplete"],
        [[],true,async()=>Response.json({}),"sync_unavailable"],
    ] as const) {
        const handler=createPatreonRoleHandler({campaignId,tierId,creatorToken: staticCreatorToken(creatorAccessToken),webhookSecret,syncSecret,
            fetchImplementation,
            rpc:async(op)=>{if(op==="acquire")return {token,jobs,scanDue,cursor:"",scanGeneration:1};if(op==="failed")return {retry:true};if(op==="release")throw new DatabaseContention();return {applied:true};},
        });
        const response=await handler(sync());
        assert.equal(response.status,503);assert.deepEqual(await response.json(),{code});
    }
});

test("failure-record contention does not hide the upstream failure", async () => {
    const rpc=createPatreonRoleRpc({supabaseUrl:"https://project.supabase.co",serviceKey:"synthetic-service-role-only",campaignId,tierId,
        fetchImplementation:async(_url,init)=>{const operation=JSON.parse(String(init?.body)).p_operation;
            if(operation==="acquire")return Response.json({token,jobs:[{memberId,generation:1}],scanDue:false});
            if(operation==="failed")return Response.json({code:"55P03",message:"private"},{status:500});
            if(operation==="release")return Response.json({released:true});throw new Error("unexpected_operation");},
    });
    const handler=createPatreonRoleHandler({campaignId,tierId,creatorToken: staticCreatorToken(creatorAccessToken),webhookSecret,syncSecret,rpc,
        fetchImplementation:async()=>new Response(null,{status:429}),
    });
    const response=await handler(sync());
    assert.equal(response.status,503);assert.deepEqual(await response.json(),{code:"sync_incomplete"});
});

test("allocation workers refuse a pre-migration or mismatched lease before reading Patreon", async () => {
    const { options, calls } = setup(async () => { throw new Error("must not fetch before migration"); });
    const allocationPolicy = { campaignId, qualifyingTierIds: [tierId], currency: "USD" as const, minimumCents: 5000 as const, policyVersion: "patreon-paid-usd50-v1" as const };
    const response = await createPatreonRoleHandler({ ...options, allocationPolicy })(sync());
    assert.equal(response.status, 503);
    assert.deepEqual(calls.map(call => call.operation), ["acquire", "release"]);
    assert.throws(() => createPatreonRoleHandler({ ...options, allocationPolicy: { ...allocationPolicy, campaignId: "999" } }));
    // The reviewed USD20 pair funds allocations too; the pin and CP policy decide which one is live.
    const usd20 = { ...allocationPolicy, minimumCents: 2000 as const, policyVersion: "patreon-paid-usd20-v1" as const };
    assert.equal((await createPatreonRoleHandler({ ...options, allocationPolicy: usd20 })(sync())).status, 503);
    assert.deepEqual(calls.map(call => call.operation), ["acquire", "release", "acquire", "release"]);
});

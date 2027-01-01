import assert from "node:assert/strict";
import test from "node:test";
import { currentDiscord, parsePolicy, POLICY_VERSION, parseSnapshot, validUntil, type Policy } from "./membership.ts";
import { verifyPatreonMembership, verifyPatreonAllocation, PATREON_IDENTITY_URL } from "./patreon-membership.ts";
import { createWebsiteAccountHandler } from "./website-account.ts";
import { createPatreonHandler } from "./patreon.ts";
import { createControlPlaneMembershipHandler } from "./control-plane-membership.ts";
import { composeOnboarding, identityStep, parseAccountStatus } from "../../../src/app/lib/hosting/membership-onboarding.ts";
import { onboardingSummary } from "../../../tests/onboarding-fixtures.ts";
const accountId = "aaaaaaaa-1111-4111-8111-111111111111";
const policy: Policy = { campaignId: "10", qualifyingTierIds: ["20"], currency: "USD", minimumCents: 2000, policyVersion: POLICY_VERSION };
const now = "2026-09-07T12:00:00.000Z";
const memberId = "03ca69c3-ebea-4b9a-8fac-e4a837873254";
function identity() {
    return { data: { type: "user", id: "1", relationships: { memberships: { data: [{ type: "member", id: memberId }] } } }, included: [
        { type: "member", id: memberId, attributes: { patron_status: "active_patron", last_charge_status: "Paid", last_charge_date: "2026-09-01T12:00:00Z", currently_entitled_amount_cents: 2000, is_free_trial: false, is_gifted: false }, relationships: { user: { data: { type: "user", id: "1" } }, campaign: { data: { type: "campaign", id: "10" } }, currently_entitled_tiers: { data: [{ type: "tier", id: "20" }] } } },
        { type: "campaign", id: "10", attributes: { currency: "USD" } }, { type: "tier", id: "20", attributes: { amount_cents: 2000 }, relationships: { campaign: { data: { type: "campaign", id: "10" } } } },
    ] };
}
test("website-account GET exposes only the current configuration flag without identity or database reads", async () => {
    for (const configured of [false, true]) {
        const handler = createWebsiteAccountHandler({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "synthetic-service-key", policy: configured ? policy : null,
            fetch: async () => { throw new Error("Unexpected private read"); } });
        const response = await handler(new Request("https://project.supabase.co/functions/v1/website-account"));
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), { version: 1, configured });
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal((await handler(new Request("https://project.supabase.co/functions/v1/website-account", { method: "DELETE" }))).status, 405);
    }
});
test("policy is bounded, closed and disabled without reviewed IDs", () => {
    assert.equal(parsePolicy(undefined), null); assert.deepEqual(parsePolicy(JSON.stringify(policy)), policy);
    for (const p of [{ ...policy, minimumCents: 100 }, { ...policy, qualifyingTierIds: ["20", "20"] }, { ...policy, campaignId: "marketing-name" }, { ...policy, secret: "no" }]) assert.throws(() => parsePolicy(JSON.stringify(p)));
    const url = new URL(PATREON_IDENTITY_URL); assert.equal(url.origin, "https://www.patreon.com"); assert.match(url.searchParams.get("include")!, /currently_entitled_tiers/u); assert.doesNotMatch(url.search, /next_charge_date/u);
});
test("only an active, entitled first Pending charge qualifies through OAuth and creator reads", async () => {
    assert.ok(new URL(PATREON_IDENTITY_URL).searchParams.get("fields[member]")?.split(",").includes("campaign_lifetime_support_cents"));
    assert.ok(new URL(PATREON_IDENTITY_URL).searchParams.get("fields[member]")?.split(",").includes("pledge_relationship_start"));
    for (const [label, changes, qualifies] of [
        ["pending", {}, true],
        ["undated", { last_charge_date: null }, true],
        ["missing start", { pledge_relationship_start: undefined }, false],
        ["invalid start", { pledge_relationship_start: "2026-02-30T00:00:00Z" }, false],
        ["future start", { pledge_relationship_start: "2026-09-07T12:00:00.001Z" }, false],
        ["renewal", { campaign_lifetime_support_cents: 1 }, false],
        ["unknown history", { campaign_lifetime_support_cents: null }, false],
        ["invalid history", { campaign_lifetime_support_cents: "0" }, false],
        ["former", { patron_status: "former_patron" }, false],
        ["declined", { patron_status: "declined_patron" }, false],
        ["free", { currently_entitled_amount_cents: 0 }, false],
        ["trial", { is_free_trial: true }, false],
        ["unknown trial status", { is_free_trial: null }, false],
        ["gift", { is_gifted: true }, false],
        ["future", { last_charge_date: "2099-01-01T00:00:00Z" }, false],
        ["invalid date", { last_charge_date: "invalid" }, false],
    ] as const) {
        const body = identity();
        Object.assign(body.included[0].attributes, { last_charge_status: "Pending", campaign_lifetime_support_cents: 0, pledge_relationship_start: now }, changes);
        const oauth = await verifyPatreonMembership(body, policy, now);
        assert.equal(oauth.evidence.verification === "qualifying", qualifies, label);
        assert.equal(oauth.evidence.paidThroughAt, null);
        const creator = verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
        if (label === "invalid date" || label === "unknown trial status") await assert.rejects(creator, /charge date|trial flag/u);
        else assert.equal((await creator).evidence.verification === "qualifying", qualifies, label);
    }
});

test("rechecks and relinks stop funding at 48 hours from the pledge, with no allowance beyond 72 hours", async () => {
    const start = Date.parse(now), hour = 3_600_000;
    for (const elapsed of [0, 6 * hour, 36 * hour, 48 * hour - 1, 48 * hour, 60 * hour, 72 * hour, 96 * hour]) {
        const at = new Date(start + elapsed).toISOString();
        const body = identity();
        Object.assign(body.included[0].attributes, { last_charge_status: "Pending", last_charge_date: null,
            campaign_lifetime_support_cents: 0, pledge_relationship_start: now });
        const oauth = await verifyPatreonMembership(body, policy, at);
        const creator = verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, at);
        if (elapsed >= 48 * hour) {
            assert.equal(oauth.evidence.verification, "unknown");
            await assert.rejects(creator, /charge_pending/u);
            continue;
        }
        for (const { evidence } of [oauth, await creator]) {
            assert.equal(evidence.paidThroughAt, null);
            assert.equal(evidence.verification, "qualifying");
            assert.ok(Date.parse(validUntil(evidence)!) <= start + 72 * hour);
            assert.equal(evidence.paidAccessEndedAt, undefined);
        }
    }
});

test("a failed first payment confirms loss only on a creator read, leaving renewals unchanged", async () => {
    for (const status of ["Declined", "Deleted"]) {
        for (const lifetime of [0, 1, null]) {
            const body = identity();
            Object.assign(body.included[0].attributes, { last_charge_status: status, campaign_lifetime_support_cents: lifetime, pledge_relationship_start: now });
            const { evidence } = await verifyPatreonMembership(body, policy, now);
            assert.notEqual(evidence.verification, "qualifying");
            assert.equal(evidence.paidAccessEndedAt, undefined);
            const creator = await verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
            assert.equal(creator.evidence.paidAccessEndedAt, lifetime === 0 ? now : undefined);
            if (lifetime === 0) assert.deepEqual(creator.evidence.tierIds, []);
        }
    }
});

test("a null charge cannot prove first-charge loss even with zero history and a recent pledge", async () => {
    for (const start of [undefined, null, "invalid", "2099-01-01T00:00:00Z", now, "2026-08-01T00:00:00Z"]) {
        const body = identity();
        Object.assign(body.included[0].attributes, { last_charge_status: null, campaign_lifetime_support_cents: 0, pledge_relationship_start: start });
        const { evidence } = await verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
        assert.equal(evidence.paidAccessEndedAt, undefined);
        assert.notEqual(evidence.verification, "qualifying");
    }
});

test("an old pledge alone cannot end a payment, gift, renewal or incomplete read", async () => {
    for (const [changes, expected] of [
        [{ last_charge_status: "Paid" }, "qualifying"],
        [{ last_charge_status: null, is_gifted: true }, "qualifying"],
        [{ last_charge_status: "Pending", campaign_lifetime_support_cents: 1 }, "review_required"],
        [{ last_charge_status: "Pending", campaign_lifetime_support_cents: undefined }, "review_required"],
        [{ last_charge_status: "Pending", is_free_trial: true }, "review_required"],
        [{ last_charge_status: undefined }, "unknown"],
    ] as const) {
        const body = identity();
        Object.assign(body.included[0].attributes, { campaign_lifetime_support_cents: 0, pledge_relationship_start: "2026-01-01T00:00:00Z" }, changes);
        const { evidence } = await verifyPatreonMembership(body, policy, now);
        assert.equal(evidence.verification, expected);
        const read = verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
        if (expected === "unknown") await assert.rejects(read, /Invalid charge status/u);
        else {
            const creator = await read;
            assert.equal(creator.evidence.verification, expected);
            assert.equal(creator.evidence.paidAccessEndedAt, undefined);
        }
    }
});

test("a pending first payment cannot substitute for an entitled hosting tier", async () => {
    for (const empty of [true, false]) {
        const body = identity();
        Object.assign(body.included[0].attributes, { last_charge_status: "Pending", campaign_lifetime_support_cents: 0, pledge_relationship_start: now });
        if (empty) body.included[0].relationships!.currently_entitled_tiers!.data = [];
        else body.included[2].attributes.amount_cents = 0;
        assert.equal((await verifyPatreonMembership(body, policy, now)).evidence.verification, "review_required");
        const result = await verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
        assert.equal(result.evidence.verification, "review_required");
    }
});

test("current entitled upgrade qualifies intentionally, not proof of captured $20 funds; no inferred paid-through", async () => {
    const body = identity();
    // A previous lower payment followed by an upgrade can produce this exact provider
    // state. No last-charge amount is claimed or manufactured by the adapter.
    const result = await verifyPatreonMembership(body, policy, now);
    assert.equal(result.evidence.memberId, memberId);
    assert.equal(result.evidence.verification, "qualifying"); assert.equal(result.evidence.paidThroughAt, null);
    assert.equal(validUntil(result.evidence), "2026-09-08T12:00:00.000Z"); assert.match(result.evidence.evidenceSha256!, /^[a-f0-9]{64}$/u);
    assert.equal((await verifyPatreonMembership(body, null, now)).evidence.verification, "unverified");
});
test("a paid entitled hosting tier qualifies when Patreon omits secondary billing data", async () => {
    const body = identity();
    const attributes: Record<string, unknown> = body.included[0].attributes;
    attributes.is_free_trial = null;
    delete attributes.currently_entitled_amount_cents;
    attributes.last_charge_date = null;

    const oauth = await verifyPatreonMembership(body, policy, now);
    const { evidence: creator } = await verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, policy, now);
    for (const evidence of [oauth.evidence, creator]) {
        assert.equal(evidence.verification, "qualifying");
        assert.equal(validUntil(evidence), "2026-09-08T12:00:00.000Z");
        assert.equal(evidence.paidThroughAt, null);
        assert.equal(evidence.paidAccessEndedAt, undefined);
    }
});

test("wrong campaign/tier, pending, declined, refunded, former, missing, future and incomplete provider data fail closed", async () => {
    const cases: [string, (body: ReturnType<typeof identity>) => void, string][] = [
        ["numeric member", b => { b.included[0].id = "2"; b.data.relationships.memberships.data[0].id = "2"; }, "unknown"],
        ["malformed included member", b => { b.included[0].id = "not-a-uuid"; }, "unknown"],
        ["malformed member reference", b => { b.data.relationships.memberships.data[0].id = "not-a-uuid"; }, "unknown"],
        ["wrong member resource type", b => { b.included[0].type = "user"; }, "unknown"],
        ["wrong member reference type", b => { b.data.relationships.memberships.data[0].type = "tier"; }, "unknown"],
        ["UUID campaign", b => { b.included[1].id = memberId; }, "unknown"],
        ["UUID tier", b => { b.included[2].id = memberId; }, "unknown"],
        ["wrong campaign", b => { b.included[0].relationships!.campaign!.data.id = "11"; }, "nonqualifying"],
        ["unlisted $20 tier", b => { b.included[0].relationships!.currently_entitled_tiers!.data[0].id = "21"; b.included[2].id = "21"; }, "qualifying"],
        ["cheap tier", b => { b.included[2].attributes.amount_cents = 1999; }, "nonqualifying"],
        ["declined", b => { b.included[0].attributes.last_charge_status = "Declined"; }, "nonqualifying"],
        ["refunded holding tier", b => { b.included[0].attributes.last_charge_status = "Refunded"; }, "nonqualifying"],
        ["pending", b => { b.included[0].attributes.last_charge_status = "Pending"; }, "review_required"],
        ["former without paid-through evidence", b => { b.included[0].attributes.patron_status = "former_patron"; }, "review_required"],
        ["future charge", b => { b.included[0].attributes.last_charge_date = "2099-01-01T00:00:00Z"; }, "review_required"],
        ["incomplete includes", b => { b.included.pop(); }, "unknown"],
        ["malformed charge date", b => { b.included[0].attributes.last_charge_date = "invalid"; }, "unknown"],
        ["missing patron status", b => { delete (b.included[0].attributes as { patron_status?: string }).patron_status; }, "unknown"],
        ["missing charge status", b => { delete (b.included[0].attributes as { last_charge_status?: string }).last_charge_status; }, "unknown"],
        ["missing trial status", b => { delete (b.included[0].attributes as { is_free_trial?: boolean }).is_free_trial; }, "unknown"],
        ["wrong member identity", b => { b.included[0].relationships!.user!.data.id = "3"; }, "review_required"],
        ["wrong currency", b => { b.included[1].attributes.currency = "EUR"; }, "review_required"],
        ["free trial", b => { b.included[0].attributes.is_free_trial = true; }, "review_required"],
    ];
    for (const [name, mutate, expected] of cases) { const body = identity(); mutate(body); assert.equal((await verifyPatreonMembership(body, policy, now)).evidence.verification, expected, name); }
    const paged = { ...identity(), links: { next: "https://attacker.invalid/" } }; assert.equal((await verifyPatreonMembership(paged, policy, now)).evidence.verification, "unknown");
    const duplicate = identity(); duplicate.included.push(duplicate.included[0]); assert.equal((await verifyPatreonMembership(duplicate, policy, now)).evidence.verification, "unknown");
});
test("authoritative Discord identities never fall back to metadata or merge conflicting IDs", () => {
    assert.equal(currentDiscord({ identities: [], user_metadata: { provider_id: "123456789012345678" } }), null);
    assert.throws(() => currentDiscord({ user_metadata: { provider_id: "123456789012345678" } }));
    assert.throws(() => currentDiscord({ identities: [{ provider: "discord", identity_data: { sub: "123456789012345678", id: "999456789012345678" } }] }));
    assert.equal(identityStep(null), "signed_out"); assert.equal(identityStep({ id: accountId, identities: [] }), null);
});
test("strict CP endpoint authenticates dedicated token and always fences exact authoritative Auth; outage cannot return positive", async () => {
    const calls: string[] = []; let outage = false; let deleted = false;
    const evidence = (await verifyPatreonMembership(identity(), policy, now)).evidence;
    const snapshot = { version: 1, accountId, discordUserId: "123456789012345678", patreonUserId: "1", linkGeneration: "1", revision: "1", linkState: "linked", ...evidence };
    const handler = createControlPlaneMembershipHandler({ supabaseUrl: "https://wfvqnijwuyqjibhlcrhz.supabase.co", serviceRoleKey: "synthetic-service-key", syncToken: "a".repeat(64), fetch: async (url, init) => {
        const path = new URL(String(url)).pathname; calls.push(path); assert.equal(init?.redirect, "manual");
        if (path.startsWith("/auth/")) return outage ? new Response("outage", { status: 503 }) : deleted ? new Response("missing", { status: 404 }) : Response.json({ id: accountId, identities: [{ provider: "discord", identity_data: { sub: snapshot.discordUserId } }] });
        assert.equal(path, "/rest/v1/rpc/membership_fence");
        const input = JSON.parse(String(init?.body)); assert.equal(input.p_account_id, accountId); assert.equal(input.p_deleted, deleted);
        return Response.json(deleted ? { ...snapshot, discordUserId: null, patreonUserId: null, linkState: "account_deleted", verification: "unverified" } : snapshot);
    } });
    const request = (body: unknown, token = "a".repeat(64), origin?: string, pathname = "/control-plane-membership-v1") => handler(new Request(`https://edge-runtime.supabase.com${pathname}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));
    const body = { version: 1, operation: "snapshot", accountId };
    assert.equal((await request(body, "b".repeat(64))).status, 401); assert.equal((await request(body, "a".repeat(64), "https://site.test")).status, 403);
    assert.equal((await request(body, "a".repeat(64), undefined, "/functions/v1/control-plane-membership-v1")).status, 403);
    for (const bad of [{ ...body, quota: 1 }, { ...body, accountId: accountId.toUpperCase() }, { version: 1, operation: "changes", cursor: null, limit: 51 }, { version: 1, operation: "sql", table: "anything" }]) assert.equal((await request(bad)).status, 400);
    assert.equal(calls.length, 0);
    assert.deepEqual(parseSnapshot(await (await request(body)).json()), snapshot);
    assert.equal(snapshot.memberId, memberId);
    for (const badId of ["2", "not-a-uuid", `${memberId}extra`]) assert.throws(() => parseSnapshot({ ...snapshot, memberId: badId }));
    for (const field of ["patreonUserId", "campaignId"]) assert.throws(() => parseSnapshot({ ...snapshot, [field]: memberId }));
    assert.throws(() => parseSnapshot({ ...snapshot, tierIds: [memberId] }));
    outage = true; assert.equal((await request(body)).status, 503); assert.equal(calls.filter(c => c.includes("membership_fence")).length, 1);
    outage = false; deleted = true; assert.equal((await (await request(body)).json()).linkState, "account_deleted");
});
test("CP claim/ack retries typed contention with the same durable identities", async () => {
    const claimId = "bbbbbbbb-1111-4111-8111-111111111111";
    const eventId = "cccccccc-1111-4111-8111-111111111111";
    const receiptId = "dddddddd-1111-4111-8111-111111111111";
    const bodies: unknown[] = []; const delays: number[] = []; let claimCalls = 0; let ackCalls = 0;
    const handler = createControlPlaneMembershipHandler({ supabaseUrl: "https://wfvqnijwuyqjibhlcrhz.supabase.co",
        serviceRoleKey: "synthetic-service-key", syncToken: "a".repeat(64), sleep: async delay => { delays.push(delay); }, random: () => 0,
        fetch: async (url, init) => {
            const path = new URL(String(url)).pathname; bodies.push(JSON.parse(String(init?.body)));
            if (path.endsWith("/membership_claim")) {
                claimCalls++;
                return Response.json(claimCalls === 1 ? { version: 2, retry: true } : { version: 2, claimId,
                    leaseExpiresAt: "2026-09-07T12:01:00.000Z", events: [{ eventId, accountId }] });
            }
            assert.ok(path.endsWith("/membership_ack_claim")); ackCalls++;
            return Response.json(ackCalls === 1 ? { version: 2, retry: true }
                : { version: 2, acknowledged: true, eventId, receiptId, claimId });
        } });
    const request = (body: unknown) => handler(new Request("https://edge-runtime.supabase.com/control-plane-membership-v1",
        { method: "POST", headers: { Authorization: `Bearer ${"a".repeat(64)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    assert.deepEqual(await (await request({ version: 2, operation: "claim", claimId, limit: 50 })).json(),
        { version: 2, claimId, leaseExpiresAt: "2026-09-07T12:01:00.000Z", events: [{ eventId, accountId }] });
    assert.deepEqual(await (await request({ version: 2, operation: "ack", eventId, receiptId, claimId })).json(),
        { version: 2, acknowledged: true, eventId, receiptId, claimId });
    assert.deepEqual(bodies, [
        { p_claim_id: claimId, p_limit: 50 }, { p_claim_id: claimId, p_limit: 50 },
        { p_event_id: eventId, p_receipt_id: receiptId, p_claim_id: claimId },
        { p_event_id: eventId, p_receipt_id: receiptId, p_claim_id: claimId },
    ]);
    assert.deepEqual(delays, [20, 20]);
    assert.equal((await request({ version: 2, operation: "ack", eventId, receiptId })).status, 400);
});
test("website identity first, independent grant bypasses outage/configuration and expiry is exact", () => {
    const allocation = onboardingSummary();
    assert.equal(composeOnboarding(accountId, "identity_repair", null, allocation).status, "identity_repair");
    assert.equal(composeOnboarding(accountId, null, null, allocation).status, "eligible");
    const status = parseAccountStatus({ version: 1, accountId, hasDiscord: false, configured: true, verificationPending: false, membership: { linked: true, verification: "qualifying", sync: "applied", verifiedAt: now, validUntil: "2026-09-08T12:00:00.000Z", retryAt: null, refreshMode: "oauth_reauthorization" } }, accountId);
    allocation.sources.administrativeBase = 0; allocation.sources.membershipAllowance = 1;
    assert.equal(composeOnboarding(accountId, null, status, allocation, [], Date.parse(status.membership.validUntil!)-1).status, "eligible");
    assert.equal(composeOnboarding(accountId, null, status, allocation, [], Date.parse(status.membership.validUntil!)).status, "verification_expired");
    assert.equal(composeOnboarding(accountId, null, { ...status, verificationPending: true }, allocation).status, "verification_pending");
    assert.throws(() => parseAccountStatus({ ...status, campaignId: "10" }, accountId));
    assert.throws(() => parseAccountStatus(status, "bbbbbbbb-1111-4111-8111-111111111111"));
});

test("incomplete provider reads are retryable with a fixed reason; conflicts and non-paid statuses stay review cases", async () => {
    const complete = await verifyPatreonMembership(identity(), policy, now);
    assert.equal(complete.failure, null); assert.equal(complete.evidence.verification, "qualifying");
    const truncated = identity(); truncated.included.pop();
    const incomplete = await verifyPatreonMembership(truncated, policy, now);
    assert.equal(incomplete.failure, "Missing tier amount"); assert.equal(incomplete.evidence.verification, "unknown");
    assert.equal(incomplete.evidence.memberId, memberId); assert.match(incomplete.evidence.evidenceSha256!, /^[a-f0-9]{64}$/u);
    const conflicting = identity(); conflicting.included[1].attributes.currency = "EUR";
    const review = await verifyPatreonMembership(conflicting, policy, now);
    assert.equal(review.failure, "Unsupported currency"); assert.equal(review.evidence.verification, "review_required");
    const pending = identity(); pending.included[0].attributes.last_charge_status = "Pending";
    const status = await verifyPatreonMembership(pending, policy, now);
    assert.equal(status.failure, null); assert.equal(status.evidence.verification, "review_required");
    // JSON:API may omit "included" entirely when the user has no memberships at all.
    const nobody = { data: { type: "user", id: "1", relationships: { memberships: { data: [] } } } };
    const none = await verifyPatreonMembership(nobody, policy, now);
    assert.equal(none.failure, null); assert.equal(none.evidence.verification, "nonqualifying");
    // A membership reference without resources is still incomplete, not nonqualifying.
    const bare = await verifyPatreonMembership({ data: identity().data }, policy, now);
    assert.equal(bare.failure, "Missing member"); assert.equal(bare.evidence.verification, "unknown");
    // The creator worker retries incomplete reads before sending any allocation evidence.
    await assert.rejects(
        verifyPatreonAllocation({ data: truncated.included[0], included: truncated.included.slice(1) }, policy, now),
        /Missing tier amount/u,
    );
});
test("Patreon document: creator allocation rejects errors even with complete paid data", async () => {
    const source = identity();
    const member = { data: source.included[0], included: source.included.slice(1) };
    const errors = [{ code: "untrusted" }];
    await assert.rejects(verifyPatreonAllocation({ ...member, errors }, policy, now), /invalid_response/u);
    assert.equal((await verifyPatreonAllocation({ ...member, errors: [] }, policy, now)).evidence.verification, "qualifying");
});

test("Patreon pagination refuses cursor-only, malformed and contradictory metadata at every relevant level", async () => {
    const targets = [
        (b: ReturnType<typeof identity>) => b,
        (b: ReturnType<typeof identity>) => b.data.relationships.memberships,
        (b: ReturnType<typeof identity>) => b.included[0].relationships!.user!,
        (b: ReturnType<typeof identity>) => b.included[0].relationships!.campaign!,
        (b: ReturnType<typeof identity>) => b.included[0].relationships!.currently_entitled_tiers!,
        (b: ReturnType<typeof identity>) => b.included[2].relationships!.campaign!,
    ];
    const bad = [
        { meta: { pagination: { cursors: { next: "cursor" } } } },
        { links: { next: null }, meta: { pagination: { total: 1, cursors: { next: "cursor" } } } },
        { meta: { pagination: { total: 2, cursors: { next: null } } } },
        { meta: { pagination: { total: "1" } } },
        { meta: { pagination: { total: -1 } } },
        { meta: { pagination: { cursors: null } } },
        { meta: { pagination: { cursors: {} } } },
        { meta: { pagination: { cursors: { next: false } } } },
        { meta: { pagination: { cursors: { next: "" } } } },
        { meta: { pagination: { cursors: { next: null, prev: "previous" } } } },
        { meta: { pagination: [] } }, { meta: { pagination: {} } }, { meta: { pagination: null } }, { meta: null },
        { links: [] }, { links: { next: false } }, { links: { next: null, prev: "previous-page" } },
    ];
    for (const [index, target] of targets.entries()) {
        for (const extra of bad) {
            const body = identity(); Object.assign(target(body), extra);
            assert.equal((await verifyPatreonMembership(body, policy, now)).evidence.verification, "unknown", `${index}:${JSON.stringify(extra)}`);
        }
        const complete = identity(); Object.assign(target(complete), { links: { next: null }, meta: { pagination: { total: 1, cursors: { next: null } } } });
        assert.equal((await verifyPatreonMembership(complete, policy, now)).evidence.verification, "qualifying");
    }
});
test("applied qualifying membership with denied allocation offers support or disabled guidance, not synchronization", () => {
    const allocation = onboardingSummary(); allocation.sources.administrativeBase = 0;
    allocation.eligibility = { eligible: false, reason: "no_grant", granted: 0, used: 0, remaining: 0 };
    allocation.membership.enabled = true;
    const account = parseAccountStatus({ version: 1, accountId, hasDiscord: false, configured: true, verificationPending: false, membership: { linked: true, verification: "qualifying", sync: "applied", verifiedAt: now, validUntil: "2026-09-08T12:00:00.000Z", retryAt: null, refreshMode: "oauth_reauthorization" } }, accountId);
    assert.equal(composeOnboarding(accountId, null, account, allocation, [], Date.parse(now)).status, "review_required");
    allocation.membership.enabled = false;
    assert.equal(composeOnboarding(accountId, null, account, allocation, [], Date.parse(now)).status, "configuration_blocked");
    allocation.membership.enabled = true; account.membership.sync = "pending";
    assert.equal(composeOnboarding(accountId, null, account, allocation, [], Date.parse(now)).status, "sync_pending");
});

test("authenticated mutation throttles return exact bounded retry contracts without raw database errors", async () => {
    const config = { supabaseUrl: "https://project.supabase.co", serviceRoleKey: "synthetic", policy,
        clientId: "synthetic", clientSecret: "synthetic", redirectUri: "https://project.supabase.co/functions/v1/patreon-callback", siteUrl: "https://website.example",
        fetch: async (input: string | URL | Request) => new URL(String(input)).pathname === "/rest/v1/rpc/website_session_context" ? Response.json({ impersonationId: null }) : new URL(String(input)).pathname === "/auth/v1/user"
            ? Response.json({ id: accountId, identities: [] }) : new Response("private sql message credential", { status: 429 }),
    };
    const account = createWebsiteAccountHandler(config);
    const patreonStart = createPatreonHandler(config, "start"), patreonComplete = createPatreonHandler(config, "complete");
    for (const [handler, body] of [[account, { operation: "discord-start", returnPath: "/servers" }], [account, { operation: "unlink" }], [patreonStart, { returnPath: "/servers" }], [patreonComplete, { token: "a".repeat(64) }]] as const) {
        const result = await handler(new Request("https://project.supabase.co/functions/v1/test", { method: "POST", headers: { Authorization: "Bearer synthetic", "Content-Type": "application/json" }, body: JSON.stringify(body) }));
        assert.equal(result.status, 429); assert.equal(result.headers.get("Retry-After"), null);
        assert.equal(result.headers.get("Cache-Control"), "no-store");
        assert.deepEqual(await result.json(), { error: "membership_rate_limited" });
    }
});

test("participating database contention maps exact SQLSTATE to closed503 at real Edge handlers", async () => {
    for (const code of ["55P03", "40P01", "23505"]) {
        const config = { supabaseUrl: "https://project.supabase.co", serviceRoleKey: "synthetic", policy,
            clientId: "synthetic", clientSecret: "synthetic", redirectUri: "https://project.supabase.co/functions/v1/patreon-callback", siteUrl: "https://website.example",
            fetch: async (input: string | URL | Request) => new URL(String(input)).pathname === "/rest/v1/rpc/website_session_context" ? Response.json({ impersonationId: null }) : new URL(String(input)).pathname === "/auth/v1/user"
                ? Response.json({ id: accountId, identities: [] }) : Response.json({ code, message: "private database data", details: "private" }, { status: 500 }),
        };
        for(const [handler,body] of [[createWebsiteAccountHandler(config),{operation:"discord-confirm",token:"a".repeat(64)}],[createWebsiteAccountHandler(config),{operation:"unlink"}],[createPatreonHandler(config,"complete"),{token:"a".repeat(64)}]] as const) {
            const response=await handler(new Request("https://project.supabase.co/functions/v1/test",{method:"POST",headers:{Authorization:"Bearer synthetic","Content-Type":"application/json"},body:JSON.stringify(body)}));
            assert.equal(response.status,503);const text=await response.text();assert.doesNotMatch(text,/private|55P03|40P01|23505/);
            assert.equal(text.includes("membership_retry"),code==="55P03");assert.equal(response.headers.get("Retry-After"),null);
        }
    }
});

test("$50 allocation policy checks provider amounts and versions for OAuth and webhook evidence", async () => {
    const fifty: Policy = { ...policy, minimumCents: 5000, policyVersion: "patreon-paid-usd50-v1" };
    assert.deepEqual(parsePolicy(JSON.stringify(fifty)), fifty);
    for (const bad of [{ ...fifty, minimumCents: 2000 }, { ...policy, minimumCents: 5000 }]) assert.throws(() => parsePolicy(JSON.stringify(bad)));
    const body = identity();
    body.included[2].attributes.amount_cents = 5000;
    // The tier's list price decides; the entitled (possibly discounted) amount does not.
    for (const [price, expected] of [[4999, "nonqualifying"], [5000, "qualifying"], [10000, "qualifying"]] as const) {
        body.included[2].attributes.amount_cents = price;
        body.included[0].attributes.currently_entitled_amount_cents = 1000;
        const result = await verifyPatreonMembership(body, fifty, now);
        assert.equal(result.evidence.verification, expected);
        assert.equal(result.evidence.policyVersion, fifty.policyVersion);
    }
});


test("a complete creator read without an entitled tier listed at $20+, or with a reversed charge, confirms paid-access loss", async () => {
    const campaign = { data: { type: "campaign", id: "10" } };
    const freeTier = { type: "tier", id: "21", attributes: { amount_cents: 0 }, relationships: { campaign } };
    const lowTier = { type: "tier", id: "22", attributes: { amount_cents: 1000 }, relationships: { campaign } };
    const unlistedTier = { type: "tier", id: "25", attributes: { amount_cents: 2500 }, relationships: { campaign } };
    // Builds one creator-read member holding the given tiers with the given charge outcome.
    const member = (patronStatus: string, entitledCents: number, tierIds: string[], lastChargeStatus = "Paid") => {
        const body = identity();
        const attributes = body.included[0].attributes as Record<string, unknown>;
        attributes.patron_status = patronStatus;
        attributes.last_charge_status = lastChargeStatus;
        attributes.currently_entitled_amount_cents = entitledCents;
        const tiers = body.included[0].relationships?.currently_entitled_tiers;
        assert.ok(tiers);
        tiers.data = tierIds.map((id) => ({ type: "tier", id }));
        return { data: body.included[0], included: [...body.included.slice(1), freeTier, lowTier, unlistedTier] };
    };
    const read = async (body: ReturnType<typeof member>) => (await verifyPatreonAllocation(body, policy, now)).evidence;

    // Declined, refunded or lapsed members, and a $10 paid tier, all start grace; $0 tiers are dropped.
    for (const [status, charge, cents, tiers, kept] of [
        ["declined_patron", "Declined", 0, [], []],
        ["former_patron", "Paid", 0, ["21"], []],
        ["former_patron", "Refunded", 0, ["21"], []],
        ["former_patron", "Declined", 0, [], []],
        ["former_patron", "Paid", 500, ["21"], []],
        ["active_patron", "Paid", 1000, ["21", "22"], ["22"]],
        // A reversed charge is loss even while Patreon still lists the $20 tier until the next charge date.
        ["active_patron", "Refunded", 2000, ["20", "21"], ["20"]],
        ["active_patron", "Refunded by Patreon", 2000, ["20"], ["20"]],
        ["active_patron", "Fraud", 2000, ["20", "22"], ["20", "22"]],
    ] as const) {
        const ended = await read(member(status, cents, [...tiers], charge));
        assert.deepEqual([ended.verification, ended.paidAccessEndedAt, ended.tierIds, ended.paidThroughAt], ["nonqualifying", now, kept, null], `${status} ${charge}`);
    }
    // The campaign allows no custom pledges, so an active Paid patron with no tier at all is loss,
    // even with an entitled amount; a mass glitch of empty tiers is caught by the mass-loss breaker.
    const noTier = await read(member("active_patron", 2000, []));
    assert.deepEqual([noTier.verification, noTier.paidAccessEndedAt, noTier.tierIds], ["nonqualifying", now, []]);

    // Any tier listed at $20+ qualifies: the listed one, an unlisted $25 tier, and a discounted $20 pledge.
    for (const [cents, tiers] of [[2000, ["20"]], [2500, ["25"]], [1500, ["20"]], [2000, ["20", "21"]]] as const) {
        const qualifying = await read(member("active_patron", cents, [...tiers]));
        assert.deepEqual([qualifying.verification, qualifying.paidAccessEndedAt], ["qualifying", undefined], `${tiers} at ${cents}`);
    }
    // A still-entitled $20+ tier with an unreversed or only partly refunded charge, or a charge in flight, is never loss.
    for (const [status, charge, cents, tiers] of [
        ["former_patron", "Paid", 2000, ["20", "21"]],
        ["declined_patron", "Declined", 2000, ["20"]],
        ["active_patron", "Partially Refunded", 2000, ["20"]],
        ["active_patron", "Refund Pending", 2000, ["20"]],
        ["active_patron", "Pending", 1000, ["22"]],
        ["declined_patron", "Pending", 0, []],
        ["former_patron", "Pending", 0, []],
    ] as const) {
        assert.equal((await read(member(status, cents, [...tiers], charge))).paidAccessEndedAt, undefined, `${status} ${charge}`);
    }

    // OAuth identity reads never confirm loss, even for the same member.
    for (const oauth of [
        member("former_patron", 0, ["21"]),
        member("declined_patron", 0, [], "Declined"),
        member("active_patron", 1000, ["22"]),
        member("active_patron", 2000, ["20"], "Refunded"),
    ]) {
        const linked = identity();
        linked.included[0] = oauth.data;
        linked.included.push(freeTier as never, lowTier as never, unlistedTier as never);
        const identityRead = await verifyPatreonMembership(linked, policy, now);
        assert.equal(identityRead.evidence.paidAccessEndedAt, undefined);
        assert.notEqual(identityRead.evidence.verification, "qualifying");
    }
});

// Builds an uncharged gifted membership on one tier at the given list price; an ended gift lists no tier.
function gift(patronStatus: string | null, tierCents: number, ended = false) {
    const body = identity();
    const member = body.included[0];
    const tierIds = ended ? [] : ["20"];
    const amount = ended ? 0 : tierCents;
    Object.assign(member.attributes, { patron_status: patronStatus, is_gifted: true, last_charge_status: null, last_charge_date: null, currently_entitled_amount_cents: amount });
    body.included[2].attributes.amount_cents = tierCents;
    assert.ok(member.relationships?.currently_entitled_tiers);
    member.relationships.currently_entitled_tiers.data = tierIds.map(id => ({ type: "tier", id }));
    return { oauth: body, creator: { data: member, included: body.included.slice(1) } };
}

test("an uncharged or Paid gift qualifies for hosting only on a $20+ tier, on both read paths", async () => {
    const paid = { last_charge_status: "Paid", last_charge_date: "2026-09-01T12:00:00Z" };
    for (const [name, cents, billing, verification] of [
        ["uncharged $20 gift", 2000, {}, "qualifying"],
        ["Paid $20 gift", 2000, paid, "qualifying"],
        ["uncharged $19.99 gift", 1999, {}, "nonqualifying"],
    ] as const) {
        const { oauth, creator } = gift("active_patron", cents);
        Object.assign(creator.data.attributes, billing);
        const identityRead = await verifyPatreonMembership(oauth, policy, now);
        const { evidence: creatorRead } = await verifyPatreonAllocation(creator, policy, now);
        for (const evidence of [identityRead.evidence, creatorRead]) {
            assert.deepEqual([evidence.verification, evidence.tierIds], [verification, ["20"]], name);
        }
    }
});

test("an ended gift, charged or not, records paid-access loss at the observation time unless a charge is pending", async () => {
    // Patreon has no gift expiry field; the ended gift is seen as a lost tier entitlement without a patron status.
    const charged = "2026-09-01T12:00:00Z";
    const cases: [string, Record<string, unknown>, [string, string | undefined]][] = [
        ["uncharged ended gift", {}, ["nonqualifying", now]],
        ["ended gift after a Paid charge", { last_charge_status: "Paid", last_charge_date: charged }, ["nonqualifying", now]],
        ["ended gift with a pending charge", { last_charge_status: "Pending", last_charge_date: charged }, ["review_required", undefined]],
        ["no patron status without the gift flag", { last_charge_status: "Paid", last_charge_date: charged, is_gifted: false }, ["review_required", undefined]],
    ];
    for (const [name, attributes, expected] of cases) {
        const { creator } = gift(null, 2000, true);
        Object.assign(creator.data.attributes, attributes);
        const { evidence: ended } = await verifyPatreonAllocation(creator, policy, now);
        assert.deepEqual([ended.verification, ended.paidAccessEndedAt], expected, name);
    }
    // A former gift still listing the $20 tier keeps its benefit until Patreon removes the tier.
    const { evidence: listed } = await verifyPatreonAllocation(gift("former_patron", 2000).creator, policy, now);
    assert.deepEqual([listed.verification, listed.paidAccessEndedAt], ["review_required", undefined]);
});

test("gifted trials, Pending and statusless gifts need review; a charged gift with incomplete billing is policy-excluded, an uncharged one retries", async () => {
    const charged = "2026-09-01T12:00:00Z";
    const cases: [string, Record<string, unknown>, [string, string | undefined]][] = [
        ["gifted free trial", { is_free_trial: true }, ["review_required", undefined]],
        ["gift with a pending charge", { last_charge_status: "Pending", last_charge_date: charged }, ["review_required", undefined]],
        ["gift with an undated pending charge", { last_charge_status: "Pending" }, ["unknown", "policy_excluded"]],
        ["gift without a patron status", { patron_status: null }, ["review_required", undefined]],
        ["gift with a malformed charge date", { last_charge_date: "invalid" }, ["unknown", "evidence_unavailable"]],
        ["never-charged member without the gift flag", { is_gifted: false }, ["unknown", "evidence_unavailable"]],
    ];
    for (const [name, attributes, expected] of cases) {
        const { oauth } = gift("active_patron", 2000);
        Object.assign(oauth.included[0].attributes, attributes);
        const result = await verifyPatreonMembership(oauth, policy, now);
        assert.deepEqual([result.evidence.verification, result.failureReason], expected, name);
    }
});

test("confirmed former membership with no remaining benefits emits loss, never cancellation or ambiguity alone", async () => {
    const fifty: Policy = { ...policy, minimumCents: 5000, policyVersion: "patreon-paid-usd50-v1" };
    const body = identity();
    body.included[2].attributes.amount_cents = 5000;
    body.included[0].attributes.patron_status = "former_patron";
    const read = async () => (await verifyPatreonAllocation({ data: body.included[0], included: body.included.slice(1) }, fifty, now)).evidence;
    assert.equal((await read()).paidAccessEndedAt, undefined); // Paid benefits remain after cancellation.
    body.included[0].attributes.currently_entitled_amount_cents = 0;
    assert.ok(body.included[0].relationships?.currently_entitled_tiers);
    body.included[0].relationships.currently_entitled_tiers.data = [];
    const ended = await read();
    assert.equal(ended.verification, "nonqualifying"); assert.equal(ended.paidAccessEndedAt, now);
    assert.equal(ended.paidThroughAt, null); // No invented billing period.
    assert.equal((await verifyPatreonMembership(body, fifty, now)).evidence.paidAccessEndedAt, undefined);
    assert.deepEqual(parseSnapshot({ version: 1, accountId, discordUserId: "123456789012345678",
        patreonUserId: "1", linkGeneration: "1", revision: "1", linkState: "linked", ...ended }).paidAccessEndedAt, now);
    // An invalid status retries without claiming loss.
    const attributes: Record<string, unknown> = body.included[0].attributes;
    attributes.patron_status = "unsupported";
    await assert.rejects(read(), /Unrecognized patron status/u);
    body.included[0].attributes.patron_status = "former_patron";
    const incomplete = { data: body.included[0], included: body.included.slice(1), links: { next: "https://untrusted.invalid" } };
    await assert.rejects(verifyPatreonAllocation(incomplete, fifty, now), /Incomplete links/u);
    const partial = { ...body, links: { next: "https://untrusted.invalid" } };
    const unknown = (await verifyPatreonMembership(partial, fifty, now, true)).evidence;
    assert.deepEqual([unknown.verification, unknown.paidAccessEndedAt], ["unknown", undefined]);
});

test("CP version 2 snapshots and version 3 claims are strict per provider and fail closed on mismatched responses", async () => {
    const claimId = "bbbbbbbb-1111-4111-8111-111111111111";
    const eventId = "cccccccc-1111-4111-8111-111111111111";
    const boosty = { version: 2, provider: "boosty", accountId, discordUserId: null, providerUserId: null, linkGeneration: "0", revision: "0", linkState: "unlinked",
        verification: "unverified", programId: null, memberId: null, tierIds: [], verifiedAt: null, paidThroughAt: null, policyVersion: "boosty-paid-v1", evidenceSha256: null };
    const patreon = { ...boosty, provider: "patreon", discordUserId: "123456789012345678", providerUserId: "1", linkGeneration: "3", revision: "9", linkState: "linked",
        verification: "qualifying", programId: "10", memberId, tierIds: ["20"], verifiedAt: now, policyVersion: POLICY_VERSION, evidenceSha256: "e".repeat(64) };
    let reply: unknown = boosty; const bodies: unknown[] = [];
    const handler = createControlPlaneMembershipHandler({ supabaseUrl: "https://wfvqnijwuyqjibhlcrhz.supabase.co", serviceRoleKey: "synthetic-service-key", syncToken: "a".repeat(64),
        fetch: async (url, init) => {
            const path = new URL(String(url)).pathname;
            if (path.startsWith("/auth/")) return Response.json({ id: accountId, identities: [] });
            assert.ok(["/rest/v1/rpc/membership_funding_fence", "/rest/v1/rpc/membership_funding_claim"].includes(path), path);
            bodies.push(JSON.parse(String(init?.body)));
            return Response.json(reply);
        } });
    // Sends one authenticated CP request and returns its status and JSON body.
    const request = async (body: unknown) => {
        const response = await handler(new Request("https://edge-runtime.supabase.com/control-plane-membership-v1",
            { method: "POST", headers: { Authorization: `Bearer ${"a".repeat(64)}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
        return { status: response.status, body: await response.json() };
    };
    // Requests one provider's version 2 snapshot for the fixture account.
    const snapshot = (provider: string) => request({ version: 2, operation: "snapshot", accountId, provider });
    assert.deepEqual(await snapshot("boosty"), { status: 200, body: boosty });
    assert.deepEqual(bodies, [{ p_account_id: accountId, p_provider: "boosty", p_discord_user_id: null, p_deleted: false }]);
    reply = patreon; assert.deepEqual(await snapshot("patreon"), { status: 200, body: patreon });
    for (const paidAccessEndedAt of [null, now]) { reply = { ...patreon, paidAccessEndedAt }; assert.equal((await snapshot("patreon")).status, 200); }
    // Each response must name the requested account and provider and satisfy that provider's grammar; per-field
    // identifier grammar is pinned by the shared provider contract test.
    for (const [provider, bad] of [
        ["boosty", patreon], ["patreon", boosty], ["boosty", { ...boosty, accountId: "dddddddd-1111-4111-8111-111111111111" }], ["boosty", { ...boosty, version: 1 }],
        ["boosty", { ...boosty, memberId }], ["boosty", { ...boosty, policyVersion: POLICY_VERSION }], ["patreon", { ...patreon, policyVersion: "boosty-paid-v1" }],
        ["patreon", { ...patreon, memberId: null, tierIds: ["20", "20"] }], ["boosty", { ...boosty, extra: true }], ["patreon", { ...patreon, patreonUserId: "1" }],
        ["boosty", { ...boosty, linkGeneration: 0 }], ["boosty", { ...boosty, paidAccessEndedAt: "yesterday" }], ["patreon", { ...patreon, campaignId: "10", programId: undefined }],
    ] as const) { reply = bad; assert.equal((await snapshot(provider)).status, 503, JSON.stringify(bad)); }
    reply = { ...boosty, programId: "coop-team_1", providerUserId: "12345678901234567890", tierIds: ["7"], linkState: "linked", verification: "qualifying" };
    assert.equal((await snapshot("boosty")).status, 200);

    const page = { version: 3, claimId, leaseExpiresAt: "2026-09-07T12:01:00.000Z", events: [{ eventId, accountId, provider: "boosty" }, { eventId: claimId, accountId, provider: "patreon" }] };
    reply = page; bodies.length = 0;
    assert.deepEqual(await request({ version: 3, operation: "claim", claimId, limit: 2 }), { status: 200, body: page });
    assert.deepEqual(bodies, [{ p_claim_id: claimId, p_limit: 2 }]);
    for (const bad of [{ ...page, version: 2 }, { ...page, claimId: eventId }, { ...page, events: [{ eventId, accountId }] }, { ...page, events: [{ eventId, accountId, provider: "kofi" }] },
        { ...page, events: [...page.events, { eventId, accountId, provider: "patreon" }] }, { ...page, leaseExpiresAt: "2026-09-07T12:01:00Z" }]) {
        reply = bad; assert.equal((await request({ version: 3, operation: "claim", claimId, limit: 2 })).status, 503, JSON.stringify(bad));
    }
    // Typed contention passes through so the store retries exactly as for version 2.
    reply = { version: 2, retry: true }; assert.equal((await request({ version: 3, operation: "claim", claimId, limit: 2 })).status, 503);
});

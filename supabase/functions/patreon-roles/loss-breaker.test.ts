import assert from "node:assert/strict";
import { test } from "node:test";
import baseline from "../../../tests/fixtures/patreon-creator-checks.json" with { type: "json" };
import type { LossBreaker, LossBreakerVerdict, MassLossAlert } from "../_shared/loss-breaker.ts";
import { staticCreatorToken } from "../_shared/patreon-creator-token.ts";
import { createPatreonRoleHandler } from "../_shared/patreon-roles.ts";
import { lossBreakerDatabase } from "../../../tests/loss-breaker-database.ts";

const campaign = "12345", tier = "28995946", syncSecret = "patreon-sync-secret-fixture", webhookSecret = "patreon-webhook-secret-fixture";
const token = "aaaaaaaa-1111-4111-8111-111111111111";
const policy = { campaignId: campaign, qualifyingTierIds: [tier], currency: "USD" as const, minimumCents: 5000 as const, policyVersion: "patreon-paid-usd50-v1" as const };
const memberId = (i: number) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`;
const accountId = (i: number) => `22222222-2222-4222-8222-${String(i).padStart(12, "0")}`;

// Builds one creator member read: a $50 qualifying patron, or one with no tier left (a former patron,
// or with `emptyTiers` an active $50 patron whose tiers an API glitch dropped).
function memberRead(id: string, qualifying: boolean, emptyTiers = false) {
    const active = qualifying || emptyTiers;
    return { data: { type: "member", id,
        attributes: { patron_status: active ? "active_patron" : "former_patron", last_charge_status: "Paid", last_charge_date: "2026-09-01T00:00:00Z",
            currently_entitled_amount_cents: active ? 5000 : 0, is_free_trial: false, is_gifted: false },
        relationships: { campaign: { data: { type: "campaign", id: campaign } }, user: { data: { type: "user", id: "123" } },
            currently_entitled_tiers: { data: qualifying ? [{ type: "tier", id: tier }] : [] } } },
        included: [{ type: "campaign", id: campaign, attributes: { currency: "USD" } },
            { type: "tier", id: tier, attributes: { amount_cents: 5000 }, relationships: { campaign: { data: { type: "campaign", id: campaign } } } }] };
}

type Run = { lapsing: number; renewing: number; breaker?: LossBreaker; alreadyLost?: boolean; emptyTiers?: boolean; first?: number;
    customize?: (member: ReturnType<typeof memberRead>, index: number) => void };
// Runs one worker pass over `lapsing` newly lost and `renewing` qualifying linked members, numbered from `first`.
async function run({ lapsing, renewing, breaker, alreadyLost = false, emptyTiers = false, first = 0, customize }: Run) {
    const completes: Record<string, unknown>[] = [], alerts: MassLossAlert[] = [], reported: string[][] = [];
    const handler = createPatreonRoleHandler({ campaignId: campaign, tierId: tier, allocationPolicy: policy, creatorToken: staticCreatorToken("fixture-creator-token"),
        syncSecret, webhookSecret, alert: async kind => { alerts.push(kind); },
        ...(breaker ? { lossBreaker: async (lease: string, ids: string[]) => { reported.push(ids); return breaker(lease, ids); } } : {}),
        rpc: async (operation, input) => {
            if (operation === "acquire") return { token, scanDue: false, allocationPolicyVersion: policy.policyVersion, allocationVerifiedAt: new Date().toISOString(),
                jobs: Array.from({ length: lapsing + renewing }, (_, i) => ({ memberId: memberId(first + i), generation: 1,
                    allocationFence: { accountId: accountId(first + i), generation: "1", revision: "1" }, allocationLost: alreadyLost && i < lapsing })) };
            if (operation === "complete") completes.push(input);
            if (operation === "failed" && input.detail === "charge_not_reported") return { checked: true };
            return {};
        },
        fetchImplementation: async input => {
            const id = new URL(String(input)).pathname.split("/").at(-1)!;
            const index = Number(id.slice(-12)) - first;
            const member = memberRead(id, index >= lapsing, emptyTiers);
            customize?.(member, index);
            return Response.json(member);
        } });
    const response = await handler(new Request("https://edge.invalid/patreon-roles", { method: "POST", headers: { "x-patreon-sync-key": syncSecret } }));
    assert.equal(response.status, 200);
    const evidence = completes.map(input => input.allocationEvidence as { verification: string; paidAccessEndedAt?: string } | undefined);
    return { reported, alerts, losses: evidence.filter(row => row?.paidAccessEndedAt !== undefined).length,
        qualifying: evidence.filter(row => row?.verification === "qualifying").length, withheld: evidence.filter(row => row === undefined).length };
}
// A fake breaker answering one fixed verdict.
const answering = (verdict: LossBreakerVerdict): LossBreaker => async () => verdict;
const ids = (count: number, first = 0) => Array.from({ length: count }, (_, i) => accountId(first + i));

test("a Patreon run reports its newly lost accounts and withholds only their loss when the breaker says so", async () => {
    assert.deepEqual(await run({ lapsing: 6, renewing: 14, breaker: answering({ withhold: true, bypass: false, alert: true }) }),
        { reported: [ids(6)], alerts: ["mass_loss_tripped"], losses: 0, qualifying: 14, withheld: 6 });
    assert.deepEqual(await run({ lapsing: 6, renewing: 14, breaker: answering({ withhold: true, bypass: false, alert: false }) }),
        { reported: [ids(6)], alerts: [], losses: 0, qualifying: 14, withheld: 6 }, "a throttled trip still withholds");
    assert.deepEqual(await run({ lapsing: 6, renewing: 14, breaker: answering({ withhold: false, bypass: true, alert: true }) }),
        { reported: [ids(6)], alerts: ["mass_loss_allowed"], losses: 6, qualifying: 14, withheld: 0 }, "an allowance writes the loss and still alerts");
    assert.deepEqual(await run({ lapsing: 1, renewing: 3, breaker: answering({ withhold: false, bypass: false, alert: false }) }),
        { reported: [ids(1)], alerts: [], losses: 1, qualifying: 3, withheld: 0 }, "an untripped window writes the loss");
    assert.deepEqual(await run({ lapsing: 0, renewing: 4, breaker: answering({ withhold: true, bypass: false, alert: true }) }),
        { reported: [], alerts: [], losses: 0, qualifying: 4, withheld: 0 }, "a run without new loss never asks");
    assert.deepEqual((await run({ lapsing: 6, renewing: 14, alreadyLost: true, breaker: answering({ withhold: true, bypass: false, alert: true }) })).reported, [], "recorded loss is not new");
    assert.deepEqual(await run({ lapsing: 1, renewing: 1 }), { reported: [], alerts: [], losses: 0, qualifying: 1, withheld: 1 }, "without a breaker new loss is withheld");
});

// Frozen worker outputs from the commit named in the fixture. Never infer access from the diagnostic.
test("creator requests, access and retries match main across billing combinations", async t => {
    const lines: string[] = [];
    t.mock.method(console, "info", (...args: string[]) => lines.push(...args));
    for (const { status, charge, outcomes } of baseline.cases) {
        let index = 0;
        for (const entitled of [false, true]) for (const amount of [0, 2000])
        for (const gift of [false, true, undefined]) for (const trial of [false, true]) {
            const body = memberRead(memberId(0), entitled);
            Object.assign(body.data.attributes, { patron_status: status, currently_entitled_amount_cents: amount,
                is_gifted: gift, is_free_trial: trial, last_charge_status: charge, last_charge_date: charge === "Paid" ? "2026-09-01T00:00:00Z" : null });
            const writes: Record<string, unknown>[] = [], requests: string[] = [];
            const handler = createPatreonRoleHandler({ campaignId: campaign, tierId: tier, allocationPolicy: policy,
                creatorToken: staticCreatorToken("fixture-creator-token"), syncSecret, webhookSecret,
                lossBreaker: answering({ withhold: false, bypass: false, alert: false }),
                rpc: async (op, input) => {
                    if (op === "acquire") return { token, allocationPolicyVersion: policy.policyVersion, allocationVerifiedAt: "2027-01-01T12:00:00.000Z",
                        jobs: [{ memberId: memberId(0), generation: 1, allocationFence: { accountId: accountId(0) } }] };
                    if (op === "complete" || op === "failed") writes.push(input);
                    return { checked: true };
                },
                fetchImplementation: async url => { requests.push(String(url)); return Response.json(body); } });
            const response = await handler(new Request("https://edge.invalid/patreon-roles", {
                method: "POST", headers: { "x-patreon-sync-key": syncSecret } }));
            assert.equal(writes.length, 1);
            const write = writes[0], evidence = write.allocationEvidence as Record<string, unknown> | undefined;
            const result = { http: response.status, role: write.eligible ?? null, verdict: evidence?.verification ?? null,
                ended: evidence?.paidAccessEndedAt ?? null, failure: write.reason ?? null, detail: write.detail ?? null, validated: write.validated ?? null };
            const expected = baseline.results[outcomes[index++]];
            assert.deepEqual(requests, [baseline.url]);
            assert.deepEqual(result, expected, JSON.stringify(body.data.attributes));
            assert.equal(lines.length, expected.verdict === "qualifying" ? 0 : 1);
            if (!lines.length) continue;
            const entry = JSON.parse(lines.pop()!);
            const code = expected.detail ?? expected.verdict ?? expected.failure;
            assert.deepEqual(Object.keys(entry).sort(), ["account", "activePatron", "eligibleTier", "reason"]);
            assert.equal(entry.account, "22222222");
            assert.equal(entry.activePatron, status === "active_patron");
            assert.equal(entry.eligibleTier, entitled);
            assert.match(entry.reason, /^[a-z_]+$/u);
            if (code === "billing_flags_invalid") assert.equal(entry.reason, code);
            else if (!entitled) assert.equal(entry.reason, "no_eligible_tier");
            else if (charge === null && status === "active_patron" && gift === false && !trial)
                assert.equal(entry.reason, amount === 0 ? "zero_amount" : "active_entitled");
            else if (code === "charge_not_reported" && status === "former_patron") assert.equal(entry.reason, "patron_former");
        }
        assert.equal(index, outcomes.length);
    }
});

test("three free members among ten linked members do not withhold a genuine refund", async () => {
    const { db, link, lease, breaker } = await lossBreakerDatabase();
    try {
        await lease("patreon", token);
        await link("patreon", 10);
        const result = await run({ lapsing: 3, renewing: 7, breaker: breaker("patreon"), customize(member, i) {
            if (i < 3) Object.assign(member.data.attributes, { patron_status: null, campaign_lifetime_support_cents: 0,
                last_charge_status: null, last_charge_date: null, pledge_relationship_start: null });
            if (i === 3) member.data.attributes.last_charge_status = "Refunded";
        } });
        assert.deepEqual(result, { reported: [[accountId(3)]], alerts: [], losses: 1, qualifying: 6, withheld: 0 });
    } finally { await db.close(); }
});

test("the real breaker freezes an empty-tier glitch and small runs that together pass 25% of the linked members", async () => {
    const { db, link, lease, breaker } = await lossBreakerDatabase();
    try {
        await lease("patreon", token);
        await link("patreon", 20);
        // No custom pledges exist, so one tierless active patron is loss; many at once look like a glitch.
        assert.equal((await run({ lapsing: 1, renewing: 0, emptyTiers: true, breaker: breaker("patreon") })).losses, 1, "one tierless patron is loss");
        assert.deepEqual(await run({ lapsing: 15, renewing: 5, emptyTiers: true, first: 100, breaker: breaker("patreon") }),
            { reported: [ids(15, 100)], alerts: ["mass_loss_tripped"], losses: 0, qualifying: 5, withheld: 15 }, "15 of 20 suddenly tierless trips");
        await db.exec("truncate public.membership_loss_observations; update public.membership_loss_breakers set alerted_at = null");
        // Runs of 3 reads, each far below a 10-read floor, still trip once 6 of the 20 linked members newly lost.
        for (const first of [200, 210]) assert.equal((await run({ lapsing: 2, renewing: 1, first, breaker: breaker("patreon") })).losses, 2, `run from ${first}`);
        assert.deepEqual(await run({ lapsing: 2, renewing: 1, first: 220, breaker: breaker("patreon") }),
            { reported: [ids(2, 220)], alerts: ["mass_loss_tripped"], losses: 0, qualifying: 1, withheld: 2 });
    } finally {
        await db.close();
    }
});

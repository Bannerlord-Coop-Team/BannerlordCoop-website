// Run with node --import tsx scripts/compare-patreon-decisions.mjs <pre-607 archive root>.
// The reference is a git archive of f2eb539675e7476fcce0d63abc70743cdb016a26 supabase/functions.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const now = "2027-01-01T16:15:00.000Z", day = 86_400_000;
const memberId = "11111111-1111-4111-8111-111111111111";
const policy = { campaignId: "10", qualifyingTierIds: ["20"], currency: "USD", minimumCents: 2000, policyVersion: "patreon-paid-usd20-v1" };
const syncSecret = "fixture-sync-secret";
const request = new Request("https://edge.invalid/patreon-roles", { method: "POST", headers: { "x-patreon-sync-key": syncSecret } });
const rel = (type, id) => ({ data: { type, id } });

// Capture both public decisions and the worker's actual fenced write, retry or loss report.
async function reader(root) {
  const load = name => import(pathToFileURL(resolve(root, "supabase/functions/_shared", name + ".ts")).href);
  const { createPatreonRoleHandler } = await load("patreon-roles");
  const { verifyPatreonMembership } = await load("patreon-membership");
  const { staticCreatorToken } = await load("patreon-creator-token");
  let document, job, writes;
  const worker = createPatreonRoleHandler({
    campaignId: "10", tierId: "20", allocationPolicy: policy, now: () => Date.parse(now),
    creatorToken: staticCreatorToken("fixture-creator-token"), syncSecret, webhookSecret: "fixture-webhook-secret",
    fetchImplementation: async () => Response.json(document),
    lossBreaker: async (_, ids) => { writes.push(["loss", ids]); return { withhold: false, alert: false, bypass: false }; },
    rpc: async (op, input) => {
      if (op === "acquire") return { token: memberId, allocationPolicyVersion: policy.policyVersion, allocationVerifiedAt: now, jobs: [job] };
      if (op !== "release") writes.push([op, input]);
      return { checked: input.detail === "charge_not_reported" };
    },
  });
  return async (attributes, price, prior) => {
    const campaign = rel("campaign", "10"), user = rel("user", "1"), tier = rel("tier", "20");
    const data = { type: "member", id: memberId, attributes, relationships: {
      campaign, user, currently_entitled_tiers: { data: price === null ? [] : [tier.data] },
    } };
    const included = [{ ...campaign.data, attributes: { currency: "USD" } },
      { ...tier.data, attributes: { amount_cents: price }, relationships: { campaign } }];
    document = { data, included };
    // The creator lease exposes the prior loss bit and generation fence, never a prior charge.
    job = { memberId, generation: 1, allocationLost: prior === "lost",
      allocationFence: { accountId: memberId, generation: "1", revision: prior === "new" ? "1" : "2" } };
    writes = [];
    const response = await worker(request);
    assert.ok(writes.some(([op]) => op === "complete" || op === "failed"));
    const oauth = await verifyPatreonMembership({ data: { ...user.data, relationships: {
      memberships: { data: [{ type: "member", id: memberId }] },
    } }, included: [data, ...included] }, policy, now);
    return { status: response.status, writes, oauth };
  };
}

assert.ok(process.argv[2], "Pass the extracted pre-607 archive root");
const before = await reader(process.argv[2]), after = await reader(".");
const counts = { identical: 0, pending: 0, failed: 0 };
const statuses = [undefined, null, "Unknown", "Paid", "Pending", "Declined", "Refunded", "Refunded by Patreon", "Fraud", "Deleted"];
const flags = [undefined, null, true, false];
for (const last_charge_status of statuses)
for (const patron_status of ["active_patron", "declined_patron", "former_patron", null, "unknown"])
for (const price of [null, 1000, 2000])
for (const is_gifted of flags)
for (const is_free_trial of flags)
for (const prior of ["new", "qualifying", "lost"]) {
  const attributes = { last_charge_status, last_charge_date: last_charge_status === "Paid" ? now : null,
    patron_status, currently_entitled_amount_cents: price ?? 0, is_gifted, is_free_trial };
  // The earlier API request never selected either field, so its result is invariant across both loops.
  const original = await before(attributes, price, prior);
  for (const lifetime of [undefined, null, 0, 1, "0"])
  for (const age of [undefined, null, "malformed", -1, 0, 2 * day - 1, 2 * day, 7 * day, 7 * day + 1, 31 * day]) {
    const pledge = typeof age === "number" ? new Date(Date.parse(now) - age).toISOString() : age;
    const result = await after({ ...attributes, campaign_lifetime_support_cents: lifetime, pledge_relationship_start: pledge }, price, prior);
    const recent = typeof age === "number" && age >= 0 && lifetime === 0 && is_gifted === false && is_free_trial === false;
    const pending = recent && age < 2 * day && last_charge_status === "Pending" && patron_status === "active_patron" && price === 2000;
    const failed = recent && age <= 7 * day && ["Declined", "Refunded", "Fraud", "Deleted"].includes(last_charge_status);
    if (isDeepStrictEqual(original, result)) { counts.identical++; continue; }
    if (!pending && !failed) assert.deepEqual(result, original, JSON.stringify({ attributes, price, prior, lifetime, age }));
    const evidence = result.writes.find(([op]) => op === "complete")?.[1].allocationEvidence;
    assert.equal(evidence?.verification, pending ? "qualifying" : "nonqualifying");
    assert.equal(evidence.paidAccessEndedAt, pending ? undefined : now);
    if (failed) assert.deepEqual(evidence.tierIds, []);
    counts[pending ? "pending" : "failed"]++;
  }
}
assert.ok(counts.pending && counts.failed);
console.log(counts);

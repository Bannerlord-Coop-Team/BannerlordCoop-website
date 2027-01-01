import { IDENTIFIER, UUID, POLICY_VERSION, record, sha256, type Evidence, type Policy, type Verification } from "./membership.ts";

export const PATREON_MEMBER_FIELDS = "patron_status,last_charge_status,last_charge_date,currently_entitled_amount_cents,is_free_trial,is_gifted,campaign_lifetime_support_cents,pledge_relationship_start";
export const PATREON_IDENTITY_URL = (() => {
    const url = new URL("https://www.patreon.com/api/oauth2/v2/identity");
    url.searchParams.set("include", "memberships.campaign,memberships.currently_entitled_tiers.campaign,memberships.user");
    url.searchParams.set("fields[member]", PATREON_MEMBER_FIELDS);
    url.searchParams.set("fields[campaign]", "currency");
    url.searchParams.set("fields[tier]", "amount_cents");
    return url.href;
})();
// Patreon member IDs are UUIDs; user, campaign and tier IDs remain numeric.
function resourceId(type: string, id: string): boolean {
    return type === "member" ? UUID.test(id) : ["user", "campaign", "tier"].includes(type) && IDENTIFIER.test(id);
}
function resource(value: unknown, type: string): value is Record<string, unknown> & { id: string } { return record(value) && value.type === type && typeof value.id === "string" && resourceId(type, value.id); }
// Check the JSON:API envelope before interpreting data. Never forward provider error text.
export function patreonDocument(value: unknown) {
    if (!record(value) || !Object.hasOwn(value, "data") || Object.hasOwn(value, "error")
        || (Object.hasOwn(value, "errors") && (!Array.isArray(value.errors) || value.errors.length > 0))) {
        incomplete("invalid_response");
    }
    return value;
}

// Accept only a complete bounded response; never follow provider pagination URLs.
function completePagination(value: Record<string, unknown>, count: number): void {
    if (value.links !== undefined) {
        if (!record(value.links) || (value.links.next !== undefined && value.links.next !== null) || (value.links.prev !== undefined && value.links.prev !== null)) incomplete("Incomplete links");
    }
    if (value.meta === undefined) return;
    if (!record(value.meta)) incomplete("Invalid metadata");
    if (value.meta.pagination === undefined) return;
    const page = value.meta.pagination;
    if (!record(page) || (!Object.hasOwn(page, "total") && !Object.hasOwn(page, "cursors"))) incomplete("Invalid pagination");
    if (page.total !== undefined && (!Number.isSafeInteger(page.total) || page.total !== count)) incomplete("Contradictory total");
    if (page.cursors !== undefined) {
        if (!record(page.cursors) || !Object.hasOwn(page.cursors, "next") || page.cursors.next !== null) incomplete("Incomplete cursors");
        if (page.cursors.prev !== undefined && page.cursors.prev !== null) incomplete("Partial page");
    }
    // Unrecognized pagination semantics cannot establish completeness.
    if (Object.keys(page).some(key => !["total", "cursors"].includes(key))) incomplete("Unknown pagination");
}
function relationship(value: Record<string, unknown>, name: string): unknown {
    if (!record(value.relationships) || !record(value.relationships[name])) incomplete("Missing relationship");
    const relation = value.relationships[name];
    completePagination(relation, Array.isArray(relation.data) ? relation.data.length : relation.data === null ? 0 : 1);
    return relation.data;
}
// Provider reads that are incomplete or malformed prove nothing either way. They are
// reported as retryable "unknown" evidence, never as a review case; only policy or
// identity conflicts and explicit non-paid statuses require review. Every message is a
// fixed adapter string that is safe to log. Provider bodies are never retained or logged.
type EvidenceFailureReason = "evidence_unavailable" | "policy_excluded";
export class PatreonEvidenceFailure extends Error {
    constructor(message: string, readonly reason: EvidenceFailureReason = "evidence_unavailable") {
        super(message);
    }
}
function incomplete(message: string, reason?: EvidenceFailureReason): never {
    throw new PatreonEvidenceFailure(message, reason);
}
export type MembershipVerification = {
    patreonUserId: string;
    evidence: Evidence;
    failure: string | null;
    failureReason?: EvidenceFailureReason;
};
const LOSS_STATUSES: unknown[] = ["active_patron", "declined_patron", "former_patron"];
const REVERSED_CHARGE_STATUSES: unknown[] = ["Refunded", "Refunded by Patreon", "Fraud"];
// Whether a last charge status is a documented Patreon reversal; Patreon keeps listing the paid tier until the next charge date.
export function isReversedCharge(status: unknown): boolean { return REVERSED_CHARGE_STATUSES.includes(status); }

// Zero campaign support alone cannot tell us whether a member previously had access.
// A final grant just before 48 hours stays fresh for 24 hours at most, even after a relink.
function firstChargeState(member: Record<string, unknown>, now: string): "pending" | "ended" | undefined {
    if (member.campaign_lifetime_support_cents !== 0 || member.is_gifted !== false || member.is_free_trial !== false) return;
    const charge = member.last_charge_status;
    const start = chargeTimestamp(member.pledge_relationship_start);
    if (start === null) return;
    const age = Date.parse(now) - start;
    if (!Number.isFinite(age) || age < 0 || age > 7 * 86_400_000) return;
    if (charge === "Declined" || charge === "Deleted" || charge === "Refunded" || charge === "Fraud") return "ended";
    if (charge !== "Pending" || age >= 48 * 3_600_000) return;
    const amount = member.currently_entitled_amount_cents;
    if (member.patron_status === "active_patron" && typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0) return "pending";
}
export function hasExplicitNonpayment(member: Record<string, unknown>): boolean {
    return isReversedCharge(member.last_charge_status)
        || member.last_charge_status === "Declined" || member.patron_status === "declined_patron";
}

// A gift that Patreon never charged for funds hosting the way a Paid charge does. Role sync accepts a wider set of gifts.
function giftFunded(member: Record<string, unknown>): boolean {
    return member.is_gifted === true && member.last_charge_status === null;
}

// A charge reversal is conclusive. A missing $20+ tier also needs a known patron status (or an ended gift) and no pending charge.
function confirmsLoss(member: Record<string, unknown>, hasQualifyingTier: boolean): boolean {
    if (isReversedCharge(member.last_charge_status)) return true;
    if (hasQualifyingTier || member.last_charge_status === "Pending") return false;
    // A gift without a patron status has ended, charged or not: the lost tier, not the charge, shows the end.
    return LOSS_STATUSES.includes(member.patron_status) || (member.patron_status === null && member.is_gifted === true);
}

function chargeTimestamp(value: unknown): number | null {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value)) return null;
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 19) !== value.slice(0, 19)) return null;
    return timestamp;
}

// Private creator-read diagnostics. Keep them outside the evidence, verdict and retry codes.
export type PatreonCheck = { nullCharge?: { reason: string; nextChargeFuture: boolean } };

function nullChargeReason(billing: Record<string, unknown>, hasQualifyingTier: boolean) {
    if (billing.is_free_trial === true) return "free_trial";
    if (billing.is_gifted === true) return "gift";
    if (billing.patron_status === "former_patron") return "patron_former";
    if (billing.patron_status === "declined_patron") return "patron_declined";
    if (billing.patron_status === null) return "patron_missing";
    if (billing.patron_status !== "active_patron") return "patron_invalid";
    if (!hasQualifyingTier) return "no_eligible_tier";
    const amount = billing.currently_entitled_amount_cents;
    if (amount === 0) return "zero_amount";
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) return "entitlement_invalid";
    if (billing.is_gifted !== false || billing.is_free_trial !== false) return "billing_flags_invalid";
    return "active_entitled";
}

// Throws a fixed per-check message unless the billing attributes can be classified, then returns the parsed charge time.
// `eligible` relaxes the trial flag (may be null), charge date (Patreon's null "never charged", as for an uncharged gift) and amount checks.
function requireCompleteBilling(billing: Record<string, unknown>, eligible: boolean): number | null {
    const { patron_status: patron, last_charge_status: charge, is_free_trial: trial, is_gifted: gifted } = billing;
    const amount = billing.currently_entitled_amount_cents;
    const chargedAt = chargeTimestamp(billing.last_charge_date);
    const neverCharged = billing.last_charge_date == null;
    const checks: [boolean, string][] = [
        [patron === null || LOSS_STATUSES.includes(patron), "Unrecognized patron status"],
        [charge === null || (typeof charge === "string" && charge.length > 0), "Invalid charge status"],
        [typeof gifted === "boolean", "Invalid gift flag"],
        [typeof trial === "boolean" || (eligible && trial === null), "Invalid trial flag"],
        [eligible || (typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0), "Invalid entitled amount"],
        [chargedAt !== null || ((eligible || giftFunded(billing)) && neverCharged), "Missing or invalid charge date"],
    ];
    const failed = checks.find(([complete]) => !complete);
    if (!failed) return chargedAt;
    const [, message] = failed;
    // A gift Patreon charged for does not fund hosting, so its missing billing is a policy case, not a retryable outage.
    const excluded = trial === true || (gifted === true && !giftFunded(billing));
    incomplete(message, excluded ? "policy_excluded" : "evidence_unavailable");
}

// Classifies one member's complete billing state; a trial or future charge conflicts with policy.
// The current tier can fund hosting while a first charge settles. Renewals keep the ordinary paid rule.
function memberVerdict(billing: Record<string, unknown>, hasQualifyingTier: boolean, now: string, pending: boolean): Verification {
    if (hasExplicitNonpayment(billing)) return "nonqualifying";

    const { patron_status: patron, last_charge_status: charge, is_free_trial: trial } = billing;
    const funded = charge === "Paid" || giftFunded(billing) || pending;
    const eligible = patron === "active_patron" && funded && hasQualifyingTier;
    const chargedAt = requireCompleteBilling(billing, eligible);
    if ((chargedAt !== null && chargedAt > Date.parse(now)) || trial === true) {
        throw new Error("Payment/status evidence conflicts with policy");
    }
    // A cancelled member, or one whose charge or gift does not fund hosting, needs paid-through evidence before it can qualify.
    if (patron !== "active_patron" || !funded) return "review_required";
    return eligible ? "qualifying" : "nonqualifying";
}

// This is current subscription-benefit evidence, NOT proof of a settled charge.
// Patreon documents entitled tiers/amount as including a current pledge. An upgrade
// already reported as entitled and paid deliberately qualifies.
export async function verifyPatreonMembership(body: unknown, policy: Policy | null, now = new Date().toISOString(), confirmEndedAccess = false, check?: PatreonCheck): Promise<MembershipVerification> {
    if (!record(body) || !resource(body.data, "user")) throw new Error("Invalid Patreon identity");
    const user = body.data;
    const evidence: Evidence = { verification: policy === null ? "unverified" : "review_required", campaignId: policy?.campaignId ?? null, memberId: null, tierIds: [], verifiedAt: policy === null ? null : now, paidThroughAt: null, policyVersion: policy?.policyVersion ?? POLICY_VERSION, evidenceSha256: null };
    let failure: string | null = null;
    let failureReason: EvidenceFailureReason | undefined;
    if (policy !== null) {
        try {
            completePagination(body, 1);
            // JSON:API permits omitting "included" when nothing is included.
            const includedResources = body.included === undefined ? [] : body.included;
            if (!Array.isArray(includedResources) || includedResources.length > 500) incomplete("Incomplete resources");
            const included = new Map<string, Record<string, unknown>>();
            for (const item of includedResources) {
                if (!record(item) || typeof item.type !== "string" || typeof item.id !== "string" || !resourceId(item.type, item.id)) incomplete("Invalid resource");
                const key = `${item.type}:${item.id}`; if (included.has(key)) incomplete("Duplicate resource"); included.set(key, item);
            }
            const memberships = relationship(user, "memberships");
            if (!Array.isArray(memberships) || memberships.length > 100) incomplete("Incomplete memberships");
            const seen = new Set<string>(); const candidates: Record<string, unknown>[] = [];
            for (const ref of memberships) {
                if (!resource(ref, "member") || seen.has(ref.id)) incomplete("Ambiguous member"); seen.add(ref.id);
                const member = included.get(`member:${ref.id}`); if (!member) incomplete("Missing member");
                const owner = relationship(member, "user"); if (!resource(owner, "user") || owner.id !== user.id) throw new Error("Wrong member identity");
                const campaign = relationship(member, "campaign"); if (!resource(campaign, "campaign")) incomplete("Missing campaign");
                if (campaign.id === policy.campaignId) candidates.push(member);
            }
            if (candidates.length === 0) evidence.verification = "nonqualifying";
            else {
                if (candidates.length !== 1) throw new Error("Ambiguous campaign membership");
                const member = candidates[0]; evidence.memberId = member.id as string;
                const campaign = included.get(`campaign:${policy.campaignId}`);
                if (!campaign || !record(campaign.attributes)) incomplete("Missing campaign attributes");
                if (campaign.attributes.currency !== "USD") throw new Error("Unsupported currency");
                const tiers = relationship(member, "currently_entitled_tiers");
                if (!Array.isArray(tiers) || tiers.length > 50) incomplete("Incomplete entitled tiers");
                const tierIds: string[] = [];
                const paidTierIds: string[] = [];
                let hasQualifyingTier = false;
                for (const ref of tiers) {
                    if (!resource(ref, "tier") || tierIds.includes(ref.id)) incomplete("Ambiguous tier");
                    const tier = included.get(`tier:${ref.id}`);
                    // A tier qualifies by its list price, so discounted pledges and new tiers need no policy edit.
                    if (!tier || !record(tier.attributes) || !Number.isSafeInteger(tier.attributes.amount_cents) || (tier.attributes.amount_cents as number) < 0) incomplete("Missing tier amount");
                    const tierCampaign = relationship(tier, "campaign");
                    if (!resource(tierCampaign, "campaign") || tierCampaign.id !== policy.campaignId) throw new Error("Tier belongs to another campaign");
                    if ((tier.attributes.amount_cents as number) >= policy.minimumCents) hasQualifyingTier = true;
                    if ((tier.attributes.amount_cents as number) > 0) paidTierIds.push(ref.id);
                    tierIds.push(ref.id);
                }
                evidence.tierIds = tierIds.sort();
                const billing = member.attributes;
                if (!record(billing)) incomplete("Missing payment/status evidence");
                if (check && billing.last_charge_status === null && billing.last_charge_date === null) {
                    const next = chargeTimestamp(billing.next_charge_date);
                    check.nullCharge = { reason: nullChargeReason(billing, hasQualifyingTier), nextChargeFuture: next !== null && next > Date.parse(now) };
                }
                const first = firstChargeState(billing, now);
                evidence.verification = first === "ended" ? "nonqualifying" : memberVerdict(billing, hasQualifyingTier, now, hasQualifyingTier && first === "pending");
                // Only creator reads can mark paid access ended. The worker's loss breaker
                // guards a broad loss of tier data before it can change existing servers.
                if (confirmEndedAccess && (first === "ended" || confirmsLoss(billing, hasQualifyingTier))) {
                    evidence.verification = "nonqualifying";
                    evidence.tierIds = paidTierIds.sort();
                    evidence.paidAccessEndedAt = now;
                }
                // An attached tier after a failed first charge cannot fund sponsor codes either.
                if (first === "ended") evidence.tierIds = [];
            }
        } catch (error) {
            failure = error instanceof Error && error.message ? error.message : "Unexpected verification failure";
            if (error instanceof PatreonEvidenceFailure) failureReason = error.reason;
            evidence.verification = failureReason ? "unknown" : "review_required";
        }
        // Only normalized evidence is retained, never raw provider bodies or credentials.
        evidence.evidenceSha256 = await sha256(JSON.stringify({ patreonUserId: user.id, ...evidence }));
    }
    return { patreonUserId: user.id, evidence, failure, ...(failureReason && { failureReason }) };
}

// These codes are private worker diagnostics. Never include them in the signed evidence.
export function unsettledCharge(charge: unknown, date: unknown, verifiedAt?: string) {
    // Role validation may stop before allocation verification. Use the same date
    // precedence there, but a null date is normal while a first charge is pending.
    if (date != null) {
        const chargedAt = chargeTimestamp(date);
        if (chargedAt === null) return "charge_date_invalid";
        if (verifiedAt && chargedAt > Date.parse(verifiedAt)) return "future_charge";
    }
    if (charge === "Pending") return "charge_pending";
    if (charge === null && date === null) return "charge_not_reported";
    if (charge == null) return "charge_missing";
    return "charge_other";
}

function reviewReason(billing: unknown, failure: string | null) {
    if (failure === "Unsupported currency") return "currency_mismatch";
    if (failure === "Tier belongs to another campaign") return "tier_campaign_mismatch";
    if (!record(billing)) return "invalid_billing";
    if (billing.is_free_trial === true) return "free_trial";
    if (failure === "Payment/status evidence conflicts with policy") return "future_charge";
    if (failure !== null) return "verification_conflict";
    if (billing.patron_status === "former_patron") return "patron_former";
    if (billing.patron_status === null) return "patron_missing";
    return unsettledCharge(billing.last_charge_status, billing.last_charge_date);
}

/** Reuse OAuth evidence validation for a creator-authenticated member read. */
export async function verifyPatreonAllocation(body: unknown, policy: Policy, now: string, check?: PatreonCheck) {
    if (!record(body) || !resource(body.data, "member") || !Array.isArray(body.included)) throw new Error("Invalid member response");
    const user = relationship(body.data, "user");
    if (!resource(user, "user")) throw new Error("Invalid member identity");
    patreonDocument(body);
    const result = await verifyPatreonMembership({
        data: { type: "user", id: user.id, relationships: { memberships: { data: [{ type: "member", id: body.data.id }] } } },
        included: [body.data, ...body.included], links: body.links, meta: body.meta,
    }, policy, now, true, check);
    // Let the creator worker retry instead of replacing the last authoritative allocation evidence.
    if (result.evidence.verification === "unknown") {
        if (result.failureReason === "policy_excluded" && record(body.data.attributes)) {
            incomplete(body.data.attributes.is_free_trial === true ? "free_trial" : "gift_incomplete", result.failureReason);
        }
        const billing = body.data.attributes;
        if (result.failure === "Missing or invalid charge date" && record(billing)
            && billing.last_charge_date === null && billing.last_charge_status !== "Paid") {
            incomplete(unsettledCharge(billing.last_charge_status, billing.last_charge_date));
        }
        incomplete(result.failure ?? "Incomplete member evidence", result.failureReason);
    }
    const { evidence } = result;
    return { evidence, detail: evidence.verification === "review_required" ? reviewReason(body.data.attributes, result.failure) : undefined };
}

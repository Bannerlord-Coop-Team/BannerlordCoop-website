import { IDENTIFIER, UUID, POLICY_VERSION, record, sha256, type Evidence, type Policy, type Verification } from "./membership.ts";

export const PATREON_IDENTITY_URL = (() => {
    const url = new URL("https://www.patreon.com/api/oauth2/v2/identity");
    url.searchParams.set("include", "memberships.campaign,memberships.currently_entitled_tiers.campaign,memberships.user");
    url.searchParams.set("fields[member]", "patron_status,last_charge_status,last_charge_date,currently_entitled_amount_cents,is_free_trial,is_gifted");
    url.searchParams.set("fields[campaign]", "currency");
    url.searchParams.set("fields[tier]", "amount_cents");
    return url.href;
})();
// Patreon member IDs are UUIDs; user, campaign and tier IDs remain numeric.
function resourceId(type: string, id: string): boolean {
    return type === "member" ? UUID.test(id) : ["user", "campaign", "tier"].includes(type) && IDENTIFIER.test(id);
}
function resource(value: unknown, type: string): value is Record<string, unknown> & { id: string } { return record(value) && value.type === type && typeof value.id === "string" && resourceId(type, value.id); }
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
class IncompleteProviderRead extends Error {}
function incomplete(message: string): never { throw new IncompleteProviderRead(message); }
export type MembershipVerification = { patreonUserId: string; evidence: Evidence; failure: string | null };
const LOSS_STATUSES: unknown[] = ["active_patron", "declined_patron", "former_patron"];
const REVERSED_CHARGE_STATUSES: unknown[] = ["Refunded", "Refunded by Patreon", "Fraud"];
// Whether a last charge status is a documented Patreon reversal; Patreon keeps listing the paid tier until the next charge date.
export function isReversedCharge(status: unknown): boolean { return REVERSED_CHARGE_STATUSES.includes(status); }
// Whether a validated known patron with no charge still Pending has lost access: a reversed charge or no $20+ tier.
function confirmsLoss(a: Record<string, unknown>, hasQualifyingTier: boolean): boolean {
    return (isReversedCharge(a.last_charge_status) || !hasQualifyingTier) && LOSS_STATUSES.includes(a.patron_status) && a.last_charge_status !== "Pending";
}
// Decide a validated member's verification when no loss is confirmed; declined or reversed charges are nonqualifying.
function memberVerdict(a: Record<string, unknown>, hasQualifyingTier: boolean): Verification {
    if (isReversedCharge(a.last_charge_status) || a.patron_status === "declined_patron" || a.last_charge_status === "Declined") return "nonqualifying";
    if (a.last_charge_status !== "Paid") return "review_required";
    if (a.patron_status === "active_patron") return hasQualifyingTier ? "qualifying" : "nonqualifying";
    // Patreon can continue to entitle a former patron through the period they paid for.
    if (a.patron_status === "former_patron" && hasQualifyingTier) return "qualifying";
    return "review_required";
}

function chargeTimestamp(value: unknown): number | null {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/u.test(value)) return null;
    const timestamp = Date.parse(value);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 19) !== value.slice(0, 19)) return null;
    return timestamp;
}

// This is current subscription-benefit evidence, NOT proof of a settled charge.
// Patreon documents entitled tiers/amount as including a current pledge. An upgrade
// already reported as entitled and paid deliberately qualifies.
export async function verifyPatreonMembership(body: unknown, policy: Policy | null, now = new Date().toISOString(), confirmEndedAccess = false): Promise<MembershipVerification> {
    if (!record(body) || !resource(body.data, "user")) throw new Error("Invalid Patreon identity");
    const user = body.data;
    const evidence: Evidence = { verification: policy === null ? "unverified" : "review_required", campaignId: policy?.campaignId ?? null, memberId: null, tierIds: [], verifiedAt: policy === null ? null : now, paidThroughAt: null, policyVersion: policy?.policyVersion ?? POLICY_VERSION, evidenceSha256: null };
    let failure: string | null = null;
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
                const a = member.attributes;
                if (!record(a) || typeof a.is_gifted !== "boolean") incomplete("Missing payment/status evidence");
                const verdict = memberVerdict(a, hasQualifyingTier);
                const paid = verdict === "qualifying";
                const chargedAt = chargeTimestamp(a.last_charge_date);
                // The paid status and currently entitled tier establish a positive benefit.
                // Keep requiring full billing data before treating a read as evidence of loss.
                if ((typeof a.is_free_trial !== "boolean" && !(paid && a.is_free_trial === null))
                    || (chargedAt === null && !(paid && a.last_charge_date == null))
                    || (!paid && (!Number.isSafeInteger(a.currently_entitled_amount_cents) || (a.currently_entitled_amount_cents as number) < 0))) {
                    incomplete("Missing payment/status evidence");
                }
                if ((chargedAt !== null && chargedAt > Date.parse(now)) || a.is_free_trial === true || a.is_gifted) {
                    throw new Error("Payment/status evidence conflicts with policy");
                }
                // Only a complete creator read confirms loss (keeping only paid tiers), even for an active Paid patron with no tier, since the campaign allows no custom pledges and the mass-loss breaker catches an empty-tier API glitch.
                if (confirmEndedAccess && confirmsLoss(a, hasQualifyingTier)) { evidence.verification = "nonqualifying"; evidence.tierIds = paidTierIds.sort(); evidence.paidAccessEndedAt = now; }
                else evidence.verification = verdict;
            }
        } catch (error) {
            failure = error instanceof Error && error.message ? error.message : "Unexpected verification failure";
            evidence.verification = error instanceof IncompleteProviderRead ? "unknown" : "review_required";
        }
        // Only normalized evidence is retained, never raw provider bodies or credentials.
        evidence.evidenceSha256 = await sha256(JSON.stringify({ patreonUserId: user.id, ...evidence }));
    }
    return { patreonUserId: user.id, evidence, failure };
}

/** Reuse OAuth evidence validation for a creator-authenticated member read. */
export async function verifyPatreonAllocation(body: unknown, policy: Policy, now: string) {
    if (!record(body) || !resource(body.data, "member") || !Array.isArray(body.included)) throw new Error("Invalid member response");
    const user = relationship(body.data, "user");
    if (!resource(user, "user")) throw new Error("Invalid member identity");
    const result = await verifyPatreonMembership({
        data: { type: "user", id: user.id, relationships: { memberships: { data: [{ type: "member", id: body.data.id }] } } },
        included: [body.data, ...body.included], links: body.links, meta: body.meta,
    }, policy, now, true);
    // Let the creator worker retry instead of replacing the last authoritative allocation evidence.
    if (result.evidence.verification === "unknown") incomplete(result.failure ?? "Incomplete member evidence");
    return result.evidence;
}

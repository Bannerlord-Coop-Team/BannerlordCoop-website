import { ALLOCATION_POLICY_VERSION, POLICY_VERSION, boundedJson, parsePolicy, record, timestamp, UUID, type Policy } from "./membership.ts";
import { hasExplicitNonpayment, PATREON_MEMBER_FIELDS, patreonDocument, type PatreonCheck, PatreonEvidenceFailure, unsettledCharge, verifyPatreonAllocation } from "./patreon-membership.ts";
import { DatabaseContention, isDatabaseContention } from "./database-contention.ts";
import { fetchWithCreatorToken, type CreatorTokenProvider } from "./patreon-creator-token.ts";
import { WITHHOLD_ALL_NEW_LOSS, type LossBreaker, type MassLossAlert } from "./loss-breaker.ts";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Buffer } from "node:buffer";

const ID = /^[1-9][0-9]{0,19}$/;
const MEMBER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EVENTS = new Set([
    "members:create", "members:update", "members:delete",
    "members:pledge:create", "members:pledge:update", "members:pledge:delete",
]);
const PATREON = "https://www.patreon.com/api/oauth2/v2/";
const MAX_BYTES = 1024 * 1024;

type ObjectValue = Record<string, unknown>;
type Rpc = (operation: string, input: ObjectValue) => Promise<unknown>;

export interface PatreonRoleOptions {
    allocationPolicy?: Policy | null;
    campaignId: string;
    tierId: string;
    /** Creator token source: `staticCreatorToken(secret)` or the rotating Vault-backed provider. */
    creatorToken: CreatorTokenProvider;
    webhookSecret: string;
    syncSecret: string;
    rpc: Rpc;
    fetchImplementation?: typeof fetch;
    now?: () => number;
    /** Mass-loss breaker; without one every new loss is withheld and nobody is alerted. */
    lossBreaker?: LossBreaker;
    alert?: (kind: MassLossAlert) => Promise<void>;
}

/** One member read in a run, kept until the mass-loss breaker has seen the whole run. */
type MemberRead = { job: ObjectValue; snapshot: ObjectValue } & Partial<Awaited<ReturnType<typeof verifyPatreonAllocation>>>;
type MemberFailureReason = PatreonEvidenceFailure["reason"] | "upstream_unavailable" | "reconciliation_failed";
type MemberFailure = { job: ObjectValue; reason: MemberFailureReason; detail?: string };

function logUnqualified(job: ObjectValue, check: PatreonCheck, code: string) {
    const account = record(job.allocationFence) && job.allocationFence.accountId;
    if (typeof account !== "string" || !UUID.test(account)) return;
    try {
        console.info(JSON.stringify({ account: account.slice(0, 8), reason: check.reason ?? code,
            activePatron: check.activePatron, eligibleTier: check.eligibleTier }));
    } catch { /* Logging must never affect a member check. */ }
}

// Never send exception text (including transport errors) or a provider field to the RPC.
// Unknown failures retain the existing coarse category, as do older database releases.
const failureDetails = new Map<string, string>([
    ["Member not found", "member_not_found"], ["Invalid response document", "invalid_json"],
    ["missing_body", "empty_response"], ["body_too_large", "oversized_response"],
    ["invalid_response", "invalid_document"], ["Invalid member response", "invalid_document"],
    ["invalid_resource", "invalid_resource"], ["Invalid resource", "invalid_resource"], ["Duplicate resource", "invalid_resource"],
    ["Missing relationship", "missing_relationship"], ["Missing campaign attributes", "campaign_missing"],
    ["Missing tier amount", "tier_price_missing"], ["Ambiguous tier", "invalid_tiers"], ["Incomplete entitled tiers", "invalid_tiers"],
    ["Missing payment/status evidence", "invalid_billing"], ["Unrecognized patron status", "patron_invalid"],
    ["Invalid charge status", "charge_invalid"], ["Invalid gift flag", "gift_flag_invalid"], ["Invalid trial flag", "trial_flag_invalid"],
    ["Missing or invalid charge date", "charge_date_invalid"], ["Invalid entitled amount", "entitlement_invalid"],
    ...["Incomplete links", "Invalid metadata", "Invalid pagination", "Contradictory total", "Incomplete cursors", "Partial page",
        "Unknown pagination"].map(message => [message, "incomplete_page"] as const),
    ...["member_mismatch", "campaign_mismatch", "invalid_tiers", "billing_flags_invalid", "charge_pending", "charge_missing",
        "charge_other", "charge_not_reported", "charge_date_invalid", "future_charge", "rate_limited", "http_error",
        "body_timeout", "free_trial", "gift_incomplete"].map(code => [code, code] as const),
]);

function object(value: unknown): ObjectValue {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid_response");
    return value as ObjectValue;
}

function resource(value: unknown, type: string, pattern: RegExp): ObjectValue {
    const result = object(value);
    if (result.type !== type || typeof result.id !== "string" || !pattern.test(result.id)) {
        throw new Error("invalid_resource");
    }
    return result;
}

function relationship(value: ObjectValue, name: string): unknown {
    return object(object(value.relationships)[name]).data;
}

function member(value: unknown, campaignId: string): ObjectValue {
    const result = resource(value, "member", MEMBER_ID);
    if (resource(relationship(result, "campaign"), "campaign", ID).id !== campaignId) {
        throw new Error("campaign_mismatch");
    }
    return result;
}

function discoveryCursor(page: ObjectValue, campaignId: string, previous: string): string {
    let cursor: unknown;
    // V2 documents the cursor in metadata. Some responses also include a next link.
    if (page.meta !== undefined) {
        cursor = object(object(object(page.meta).pagination).cursors).next;
    }
    if (page.links !== undefined) {
        const link = object(page.links).next;
        let linkedCursor: string | null = null;
        if (link !== undefined && link !== null) {
            if (typeof link !== "string" || link.length > 4096) throw new Error("invalid_cursor");
            const next = new URL(link);
            if (next.origin !== "https://www.patreon.com" || next.pathname !== `/api/oauth2/v2/campaigns/${campaignId}/members`
                || next.username || next.password || next.hash) throw new Error("invalid_cursor");
            linkedCursor = next.searchParams.get("page[cursor]");
            if (!linkedCursor || next.searchParams.getAll("page[cursor]").length !== 1) throw new Error("invalid_cursor");
        }
        if (cursor !== undefined && link !== undefined && (cursor ?? "") !== (linkedCursor ?? "")) throw new Error("invalid_cursor");
        cursor ??= linkedCursor;
    }
    if (page.meta === undefined && page.links === undefined) throw new Error("invalid_cursor");
    if (cursor === undefined || cursor === null || cursor === "") return "";
    if (typeof cursor !== "string" || cursor.length > 1024 || /\s/.test(cursor)
        || [...cursor].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) || cursor === previous) {
        throw new Error("invalid_cursor");
    }
    return cursor;
}

export function parsePatreonMembership(value: unknown, campaignId: string, tierId: string, memberId: string, verifiedAt?: string, pendingAllowance = false) {
    const document = object(value);
    const data = member(document.data, campaignId);
    if (data.id !== memberId) throw new Error("member_mismatch");
    const userId = resource(relationship(data, "user"), "user", ID).id as string;
    const tierRelationship = object(data.relationships).currently_entitled_tiers;
    if (tierRelationship == null) throw new Error("invalid_tiers");
    const tiers = object(tierRelationship).data;
    if (!Array.isArray(tiers) || tiers.length > 100) throw new Error("invalid_tiers");
    const entitled = tiers.map((tier) => resource(tier, "tier", ID).id).includes(tierId);
    const attributes = object(data.attributes);
    // Entitled tiers include an already-paid period after cancellation. A cancel
    // event itself never revokes access. Trials do not receive this paid benefit.
    let eligible = false;
    if (entitled) {
        const charge = attributes.last_charge_status;
        const trial = attributes.is_free_trial;
        const gifted = attributes.is_gifted;
        const knownUnpaid = charge === "Deleted" || hasExplicitNonpayment(attributes);
        const knownBillingFlags = (trial === null || typeof trial === "boolean") && typeof gifted === "boolean";
        if (!knownBillingFlags) {
            if (!knownUnpaid) throw new Error("billing_flags_invalid");
        } else if (trial !== true) {
            // Roles deliberately accept any gift, Pending charge included; hosting accepts only uncharged gifts.
            if (gifted || (charge === "Paid" && !knownUnpaid)) eligible = true;
            else if (!knownUnpaid && !(charge === "Pending" && pendingAllowance)) throw new Error(unsettledCharge(charge, attributes.last_charge_date, verifiedAt));
        }
    }
    // The database resolves this stable identity through the existing OAuth link.
    // Email, display name and caller-controlled profile metadata are not authority.
    return { memberId, userId, eligible };
}

async function boundedBody(input: Request | Response): Promise<Uint8Array> {
    if (!input.body) throw new PatreonEvidenceFailure("missing_body");
    const reader = input.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let timedOut = false;
    const deadline = setTimeout(() => {
        timedOut = true;
        void reader.cancel().catch(() => undefined);
    }, 8_000);
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) throw new PatreonEvidenceFailure("body_too_large");
            chunks.push(value);
        }
    } finally {
        clearTimeout(deadline);
        void reader.cancel().catch(() => undefined);
    }
    if (timedOut) throw new Error("body_timeout");
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
}

async function json(response: Response): Promise<unknown> {
    if (!response.ok) throw new Error(response.status === 429 ? "rate_limited" : "http_error");
    const body = await boundedBody(response);
    try {
        return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) as unknown;
    } catch {
        throw new PatreonEvidenceFailure("Invalid response document");
    }
}

function reply(status: number, code: string) {
    return Response.json({ code }, { status, headers: { "cache-control": "no-store" } });
}

function secretEqual(left: string, right: string) {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    return a.length === b.length && timingSafeEqual(a, b);
}

export function createPatreonRoleHandler(options: PatreonRoleOptions) {
    if (!ID.test(options.campaignId) || !ID.test(options.tierId)) throw new Error("invalid_patreon_configuration");
    if (options.webhookSecret === options.syncSecret) throw new Error("patreon_secrets_must_be_distinct");
    for (const secret of [options.webhookSecret, options.syncSecret]) {
        if (!secret || secret.length < 16 || secret.length > 4096) throw new Error("invalid_patreon_secret");
    }
    const allocationPolicy = options.allocationPolicy ? parsePolicy(JSON.stringify(options.allocationPolicy)) : null;
    // Either reviewed paid policy may fund allocations; the database pin and CP policy must use the same one.
    if (allocationPolicy && (allocationPolicy.campaignId !== options.campaignId || (allocationPolicy.policyVersion !== ALLOCATION_POLICY_VERSION && allocationPolicy.policyVersion !== POLICY_VERSION))) throw new Error("invalid_allocation_policy");
    const fetcher = options.fetchImplementation ?? fetch;
    const now = options.now ?? Date.now;
    const lossBreaker = options.lossBreaker ?? WITHHOLD_ALL_NEW_LOSS;
    /** Reports the run's newly lost linked accounts to the breaker and returns the reads whose loss it withholds. */
    async function withheldLoss(token: string, reads: MemberRead[]): Promise<Set<MemberRead>> {
        const newLoss = reads.filter(read => typeof read.evidence?.paidAccessEndedAt === "string" && read.job.allocationLost !== true
            && typeof (read.job.allocationFence as ObjectValue | null | undefined)?.accountId === "string");
        if (newLoss.length === 0) return new Set();
        const verdict = await lossBreaker(token, newLoss.map(read => (read.job.allocationFence as ObjectValue).accountId as string));
        if (verdict.alert) await options.alert?.(verdict.bypass ? "mass_loss_allowed" : "mass_loss_tripped").catch(() => console.warn("Patreon operator alert could not be sent"));
        if (!verdict.withhold) return new Set();
        console.warn("Patreon members newly lost too fast; their loss is withheld");
        return new Set(newLoss);
    }
    async function patreon(path: string, params: Record<string, string>) {
        const url = new URL(path, PATREON);
        for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
        // Only called under the sync worker lease, so a single worker refreshes the creator token at a
        // time. A rejected token is replaced once from the store; any other failure stays a retry.
        const response = await fetchWithCreatorToken(options.creatorToken, fetcher, url, {
            headers: { "user-agent": "BannerlordCoop - website membership sync" }, redirect: "error",
        });
        if (response.status === 404 && path.startsWith("members/")) {
            void response.body?.cancel().catch(() => undefined);
            throw new PatreonEvidenceFailure("Member not found");
        }
        if (response.ok && (response.status !== 200 || response.headers.has("content-range"))) {
            void response.body?.cancel().catch(() => undefined);
            throw new PatreonEvidenceFailure("invalid_response");
        }
        return patreonDocument(await json(response));
    }

    return async (request: Request): Promise<Response> => {
        if (request.method !== "POST") return reply(405, "method_not_allowed");
        // A dedicated scheduler secret is independent of Patreon and Supabase credentials.
        if (request.headers.has("x-patreon-sync-key")) {
            if (!secretEqual(request.headers.get("x-patreon-sync-key") ?? "", options.syncSecret)) return reply(401, "unauthorized");
            let token: string | undefined;
            let outcome = reply(503, "sync_unavailable");
            try {
                const acquired = await options.rpc("acquire", allocationPolicy ? { allocationPolicy } : {});
                if (acquired === null) return reply(200, "already_running");
                const lease = object(acquired);
                if (typeof lease.token !== "string" || !MEMBER_ID.test(lease.token) || !Array.isArray(lease.jobs) || lease.jobs.length > 20) {
                    throw new Error("invalid_lease");
                }
                token = lease.token;
                if (allocationPolicy && (lease.allocationPolicyVersion !== allocationPolicy.policyVersion || !timestamp(lease.allocationVerifiedAt))) throw new Error("invalid_allocation_lease");
                const started = now();
                // Drain existing work before discovery, so a failing scan cannot block revocations.
                let deferred = true;
                const failures: MemberFailure[] = [];
                // Every job is read before any completes, so the breaker sees the whole run first.
                const reads: MemberRead[] = [];
                for (const rawJob of lease.jobs) {
                    if (now() - started > 25_000) break;
                    const job = object(rawJob);
                    if (typeof job.memberId !== "string" || !MEMBER_ID.test(job.memberId)
                        || !Number.isSafeInteger(job.generation) || Number(job.generation) < 1) throw new Error("invalid_job");
                    const check: PatreonCheck = { activePatron: false, eligibleTier: false };
                    let reason: MemberFailureReason = "upstream_unavailable";
                    try {
                        const result = await patreon(`members/${job.memberId}`, {
                            include: allocationPolicy ? "campaign,currently_entitled_tiers.campaign,user" : "campaign,currently_entitled_tiers,user",
                            "fields[member]": allocationPolicy ? PATREON_MEMBER_FIELDS : "is_free_trial,is_gifted,last_charge_status",
                            ...(allocationPolicy ? { "fields[campaign]": "currency", "fields[tier]": "amount_cents" } : {}),
                        });
                        reason = "evidence_unavailable";
                        const verifiedAt = allocationPolicy ? lease.allocationVerifiedAt as string : undefined;
                        const role = (pending = false) => parsePatreonMembership(result, options.campaignId, options.tierId, job.memberId as string, verifiedAt, pending);
                        let snapshot, allocation;
                        try {
                            snapshot = role();
                        } catch (error) {
                            if (!(error instanceof Error)) throw error;
                            if (error.message === "charge_pending" && allocationPolicy && verifiedAt) {
                                // Keep the original retry unless the full document proves a qualifying pending allowance.
                                allocation = await verifyPatreonAllocation(result, allocationPolicy, verifiedAt, check).catch(() => undefined);
                                if (allocation?.evidence.verification !== "qualifying") throw error;
                                snapshot = role(true);
                            } else if (error.message !== "charge_not_reported") {
                                // A role billing error can precede tier validation. Read only the flags from the same document.
                                if (allocationPolicy && verifiedAt && job.allocationFence && (error.message === "billing_flags_invalid"
                                    || error.message.startsWith("charge_") || error.message === "future_charge")) {
                                    await verifyPatreonAllocation(result, allocationPolicy, verifiedAt, check).catch(() => undefined);
                                    check.reason = undefined;
                                }
                                throw error;
                            }
                        }
                        if (!allocation && allocationPolicy && verifiedAt) allocation = await verifyPatreonAllocation(result, allocationPolicy, verifiedAt, check);
                        // Only the validator's typed failure can confirm an unreported charge. No role snapshot is safe to apply here.
                        if (!snapshot) throw new Error("charge_missing");
                        reads.push({ job, snapshot, ...allocation });
                        if (allocation && allocation.evidence.verification !== "qualifying") {
                            logUnqualified(job, check, allocation.detail ?? allocation.evidence.verification);
                        }
                    } catch (error) {
                        if (error instanceof DatabaseContention) throw error;
                        const failure = { job, reason: error instanceof PatreonEvidenceFailure ? error.reason : reason,
                            detail: error instanceof Error ? failureDetails.get(error.message) : undefined };
                        failures.push(failure);
                        logUnqualified(job, check, failure.detail ?? failure.reason);
                        // Evidence for one member can fail independently. Bound load after transport failure.
                        if (reason === "upstream_unavailable" && !(error instanceof PatreonEvidenceFailure)) break;
                    }
                }
                const withheld = await withheldLoss(token, reads);
                let completionDeferred = false;
                for (const read of reads) {
                    try {
                        // A withheld read completes its role sync and keeps the account's current evidence.
                        await options.rpc("complete", { token, generation: read.job.generation, ...read.snapshot,
                            ...(allocationPolicy && !withheld.has(read) ? { allocationEvidence: read.evidence, allocationFence: read.job.allocationFence ?? null } : {}),
                            ...(read.detail && { detail: read.detail }),
                        });
                    } catch (error) {
                        if (error instanceof DatabaseContention) {
                            completionDeferred = true;
                            continue;
                        }
                        failures.push({ job: read.job, reason: "reconciliation_failed",
                            detail: error instanceof Error && error.message === "patreon_identity_changed" ? "patreon_identity_changed" : undefined });
                    }
                }
                let failed = false;
                for (const failure of failures) {
                    // Only the fenced database write can acknowledge an inconclusive member check.
                    try {
                        const known = failure.reason === "evidence_unavailable"
                            && (failure.detail === "member_not_found" || failure.detail === "charge_not_reported");
                        const receipt = object(await options.rpc("failed", {
                            token, memberId: failure.job.memberId, generation: failure.job.generation, reason: failure.reason,
                            ...(failure.detail && { detail: failure.detail }), ...(known && { validated: true }),
                        }));
                        if (known && receipt.checked === true) continue;
                        // Parking an unlinked job says nothing about the health of the provider or database.
                        deferred = known && receipt.deferred === true && deferred;
                    } catch (recordError) {
                        if (!(recordError instanceof DatabaseContention)) throw recordError;
                        deferred = false;
                    }
                    failed = true;
                }
                if (!failed && !completionDeferred && lease.scanDue === true && now() - started < 20_000) {
                    if (typeof lease.cursor !== "string" || lease.cursor.length > 1024
                        || !Number.isSafeInteger(lease.scanGeneration) || Number(lease.scanGeneration) < 1) throw new Error("invalid_cursor");
                    const params: Record<string, string> = { include: "campaign,user", "page[count]": "100" };
                    if (lease.cursor) params["page[cursor]"] = lease.cursor;
                    const page = object(await patreon(`campaigns/${options.campaignId}/members`, params));
                    if (!Array.isArray(page.data) || page.data.length > 1000) throw new Error("invalid_page");
                    const members = page.data.map((value) => {
                        const data = member(value, options.campaignId);
                        return { memberId: data.id, userId: resource(relationship(data, "user"), "user", ID).id };
                    });
                    const memberIds = members.map((value) => value.memberId);
                    if (new Set(memberIds).size !== memberIds.length) throw new Error("duplicate_member");
                    const cursor = discoveryCursor(page, options.campaignId, lease.cursor);
                    await options.rpc("discovered", { token, memberIds, members, cursor, scanGeneration: lease.scanGeneration });
                }
                outcome = failed
                    ? reply(deferred ? 202 : 503, deferred ? "sync_deferred" : "sync_incomplete")
                    : completionDeferred ? reply(202, "sync_deferred") : reply(200, "synced");
            } catch (error) {
                outcome = error instanceof DatabaseContention
                    ? reply(202, "sync_deferred")
                    : reply(503, "sync_unavailable");
            } finally {
                if (token) {
                    try { await options.rpc("release", { token }); }
                    catch (error) {
                        if (outcome.status < 500) {
                            outcome = error instanceof DatabaseContention
                                ? reply(202, "sync_deferred")
                                : reply(503, "sync_unavailable");
                        }
                    }
                }
            }
            return outcome;
        }
        if (!EVENTS.has(request.headers.get("x-patreon-event") ?? "")) return reply(400, "invalid_event");
        const signature = request.headers.get("x-patreon-signature") ?? "";
        if (!/^[0-9a-f]{32}$/i.test(signature)) return reply(401, "invalid_signature");
        let data: ObjectValue;
        try {
            const bytes = await boundedBody(request);
            const expected = createHmac("md5", options.webhookSecret).update(bytes).digest("hex");
            if (!secretEqual(signature.toLowerCase(), expected)) return reply(401, "invalid_signature");
            data = member(object(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))).data, options.campaignId);
        } catch {
            return reply(400, "invalid_payload");
        }
        try {
            // Webhook content is a refresh signal, never role or deletion authority.
            await options.rpc("queue", { memberId: data.id });
            return reply(202, "queued");
        } catch (error) {
            return reply(503, error instanceof DatabaseContention ? "queue_retry" : "queue_unavailable");
        }
    };
}

export function createPatreonRoleRpc(options: {
    supabaseUrl: string; serviceKey: string; campaignId: string; tierId: string; fetchImplementation?: typeof fetch;
}): Rpc {
    const origin = new URL(options.supabaseUrl);
    if (origin.protocol !== "https:" || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") {
        throw new Error("invalid_supabase_url");
    }
    if (!options.serviceKey || options.serviceKey.length < 20 || options.serviceKey.length > 4096) throw new Error("invalid_service_key");
    const endpoint = new URL("/rest/v1/rpc/patreon_role_sync", origin);
    return async (operation, input) => {
        const response = await (options.fetchImplementation ?? fetch)(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8_000),
        headers: { apikey: options.serviceKey, authorization: `Bearer ${options.serviceKey}`, "content-type": "application/json" },
        body: JSON.stringify({ p_campaign: options.campaignId, p_tier: options.tierId, p_operation: operation, p_input: input }),
        });
        if (!response.ok) {
            const rejection = await boundedJson(response).catch(() => null);
            if (isDatabaseContention(rejection)) throw new DatabaseContention();
            if (operation === "complete" && record(rejection) && rejection.code === "P0001"
                && rejection.message === "patreon_identity_changed") throw new Error("patreon_identity_changed");
        }
        const value = await json(response);
        if (operation !== "failed" && value !== null && typeof value === "object" && !Array.isArray(value)
            && (value as ObjectValue).retry === true) throw new DatabaseContention();
        return value;
    };
}

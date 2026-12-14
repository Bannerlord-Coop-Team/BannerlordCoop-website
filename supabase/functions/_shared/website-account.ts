import { DatabaseContention, databaseContentionResponse } from "./database-contention.ts";
import { boundedJson, exact, HASH, parseSnapshot, randomToken, record, sha256, validUntil, type Policy, type Snapshot } from "./membership.ts";
import { membershipStore, MembershipRateLimit, membershipRateLimitResponse, type StoreConfig } from "./membership-store.ts";
import { boostyStatus } from "./boosty-account.ts";
import type { BoostyPolicy } from "./boosty-policy.ts";
type AccountUser = { accountId: string; discordUserId: string | null };
/** Validates a membership_status result and its snapshot against the signed-in account. Both projections start here. */
function membershipSnapshot(value: unknown, user: AccountUser) {
    if (!record(value) || typeof value.pending !== "boolean" || typeof value.verificationPending !== "boolean") throw new Error("Invalid status");
    const s = parseSnapshot(value.snapshot);
    if (s.accountId !== user.accountId || s.discordUserId !== user.discordUserId) throw new Error("Account status identity mismatch");
    return { s, pending: value.pending, verificationPending: value.verificationPending };
}
/**
 * The one "Patreon is linked" rule. membership_unlink and membership_fence write link_state and patreon_user_id together,
 * but only link_state says the link is current: a snapshot that is not "linked" never counts, whatever user ID it keeps.
 */
function isLinked(s: Snapshot) { return s.linkState === "linked" && s.patreonUserId !== null; }
/** The Edge Function and website server share the same bounded public status projection. */
export function websiteAccountStatus(value: unknown, user: AccountUser, configured: boolean) {
    const { s, pending, verificationPending } = membershipSnapshot(value, user);
    return { version: 1, accountId: user.accountId, hasDiscord: user.discordUserId !== null, configured, verificationPending, membership: { linked: isLinked(s), verification: s.verification, sync: pending ? "pending" : s.revision === "0" ? "not_needed" : "applied", verifiedAt: s.verifiedAt, validUntil: validUntil(s), retryAt: null, refreshMode: "oauth_reauthorization" } };
}
/**
 * The signed-in account's own Patreon entitlement for bannerlordcoop.com/subscription (the character editors):
 * the linked Patreon user ID and the tier IDs behind the verdict. The private member UUID stays out of it.
 * The contract is pinned by patreon-entitlement.v1.json (and the 403 refusal by patreon-entitlement-refused.v1.json),
 * which the subscription app also parses.
 */
export function websitePatreonEntitlement(value: unknown, user: AccountUser) {
    const { s } = membershipSnapshot(value, user);
    const linked = isLinked(s);
    return { version: 1, accountId: user.accountId, linked, patreonUserId: linked ? s.patreonUserId : null, verification: s.verification, tierIds: linked ? s.tierIds : [], validUntil: validUntil(s) };
}
export function createWebsiteAccountHandler(config: StoreConfig & { policy: Policy | null; boosty?: BoostyPolicy | null }) {
    const store = membershipStore(config);
    const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
    return async (request: Request) => {
        if (request.method === "GET") return response({ version: 1, configured: config.policy !== null });
        if (request.method !== "POST") return response({ error: "method_not_allowed" }, 405);
        const authorization = request.headers.get("authorization"); if (!authorization?.startsWith("Bearer ")) return response({ error: "unauthorized" }, 401);
        try {
            const user = await store.user(authorization);
            const body = await boundedJson(new Response(request.body, { headers: request.headers }), 4096);
            if (!record(body)) return response({ error: "invalid_request" }, 400);
            const membershipStatus = () => store.rpc("membership_status", { p_account_id: user.accountId, p_discord_user_id: user.discordUserId });
            if (body.operation === "status" && exact(body, ["operation"])) {
                return response(websiteAccountStatus(await membershipStatus(), user, config.policy !== null));
            }
            if (body.operation === "patreon-entitlement" && exact(body, ["operation"])) {
                // An admin "view as user" session must not hand the target's Patreon identity to the character editors.
                if (user.impersonationId !== null) return response({ error: "impersonation_refused" }, 403);
                return response(websitePatreonEntitlement(await membershipStatus(), user));
            }
            if (body.operation === "boosty-status" && exact(body, ["operation"])) return response(await boostyStatus(store, user, Boolean(config.boosty)));
            if (body.operation === "unlink" && exact(body, ["operation"])) {
                await store.rpc("membership_unlink", { p_account_id: user.accountId, p_discord_user_id: user.discordUserId }); return response({ unlinked: true });
            }
            if (body.operation === "discord-start" && exact(body, ["operation", "returnPath"]) && ["/servers", "/account"].includes(body.returnPath as string)) {
                if (user.discordUserId !== null) return response({ error: "identity_repair" }, 409);
                const token = randomToken();
                await store.rpc("membership_discord_begin", { p_account_id: user.accountId, p_token_hash: await sha256(token), p_operation_id: crypto.randomUUID(), p_return_path: body.returnPath });
                return response({ token, accountId: user.accountId });
            }
            if (body.operation === "discord-check" && exact(body, ["operation", "token"]) && typeof body.token === "string" && HASH.test(body.token)) {
                return response(await store.rpc("membership_discord_check", { p_account_id: user.accountId, p_token_hash: await sha256(body.token) }));
            }
            if (body.operation === "discord-confirm" && exact(body, ["operation", "token"]) && typeof body.token === "string" && HASH.test(body.token)) {
                return response(await store.rpc("membership_discord_confirm", { p_account_id: user.accountId, p_token_hash: await sha256(body.token), p_discord_user_id: user.discordUserId }));
            }
            return response({ error: "invalid_request" }, 400);
        } catch (error) { return error instanceof DatabaseContention ? databaseContentionResponse() : error instanceof MembershipRateLimit ? membershipRateLimitResponse() : response({ error: "account_unavailable" }, 503); }
    };
}

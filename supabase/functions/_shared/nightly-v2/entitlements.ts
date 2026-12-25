import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { readGuildMember } from "../nightly/discord.ts";
import { unexpectedCause } from "../nightly/gateway.ts";
import { GatewayError } from "../nightly/http.ts";
import type { GatewayLog } from "../nightly/log.ts";
import { qualifiesForNightly } from "../nightly/policy.ts";

/** Whether an account is funded; "unavailable" means the evidence can't tell yet, so nobody may be denied over it. */
export type FundingAnswer = "funded" | "unfunded" | "unavailable";

/** One source that can grant nightly access to a website account; a failed read may throw. */
export interface EntitlementAdapter {
    readonly name: string;
    check(accountId: string, tx?: GatewayQueries): Promise<FundingAnswer>;
}

/** Every funding source together. */
export class Entitlements {
    /** Adapters are asked in order, so the cheapest come first. */
    constructor(private readonly adapters: readonly EntitlementAdapter[], private readonly log: GatewayLog) {}

    /** The first yes decides; without one, any source that failed or can't tell makes the answer "unavailable". */
    async check(accountId: string, tx?: GatewayQueries): Promise<FundingAnswer> {
        let answer: FundingAnswer = "unfunded";
        for (const adapter of this.adapters) {
            const given = await this.ask(adapter, accountId, tx);
            if (given === "funded") return given;
            if (given === "unavailable") answer = given;
        }
        return answer;
    }

    /** One adapter's answer; a failed read is "unavailable". Either way the log names the source that couldn't tell. */
    private async ask(adapter: EntitlementAdapter, accountId: string, tx?: GatewayQueries): Promise<FundingAnswer> {
        try {
            const answer = await adapter.check(accountId, tx);
            if (answer === "unavailable") this.log({ event: "nightly_v2_entitlement_unconfirmed", adapter: adapter.name });
            return answer;
        } catch (error) {
            const upstream = error instanceof GatewayError ? error.upstream : undefined;
            this.log({ event: "nightly_v2_entitlement_source_failed", adapter: adapter.name, ...unexpectedCause(error), ...upstream });
            return "unavailable";
        }
    }
}

/** Patreon supporters on any paid tier: the role sync's standard-tier check, or the account's own evidence. */
export class PatreonAdapter implements EntitlementAdapter {
    readonly name = "patreon";

    constructor(private readonly db: GatewayQueries) {}

    /**
     * The sync clears `eligible` even for a loss it distrusts, but then keeps the evidence `qualifying`. A patron it
     * hasn't read since they linked, or whose lost tier needs review, can't tell. Someone who never was a patron has no
     * membership row, so a link without one can't tell for 10 minutes only; the sync's recovery cron runs every 5.
     *
     * The evidence is about hosting, so a patron below $20 is `nonqualifying` there, with the paid tier still listed. A
     * $20+ tier listed as `nonqualifying` was refunded or declined.
     */
    async check(accountId: string, db = this.db): Promise<FundingAnswer> {
        const evidence = firstRow(await db.query<{ funded: boolean; uncertain: boolean }>(
            `WITH head AS (
                SELECT evidence FROM public.membership_heads WHERE account_id = $1 AND link_state = 'linked'
             ), link AS (
                SELECT account.linked_at, max(membership.observed_at) AS read_at, count(membership.member_id) > 0 AS is_member
                FROM public.patreon_accounts AS account
                LEFT JOIN patreon_roles.memberships AS membership ON membership.patreon_user_id = account.patreon_user_id
                WHERE account.user_id = $1 GROUP BY account.linked_at
             )
             SELECT
                EXISTS (SELECT 1 FROM patreon_roles.memberships WHERE website_user_id = $1 AND eligible)
                    OR EXISTS (SELECT 1 FROM head WHERE evidence->>'verification' = 'qualifying')
                    OR EXISTS (
                        SELECT 1 FROM head
                        WHERE evidence->>'verification' = 'nonqualifying' AND evidence->>'paidAccessEndedAt' IS NOT NULL
                          AND evidence->'tierIds' <> '[]' AND NOT EXISTS (
                            SELECT 1 FROM patreon_roles.sync_state, jsonb_array_elements(evidence->'tierIds') AS tier
                            WHERE allocation_policy->'qualifyingTierIds' @> tier
                          )
                    ) AS funded,
                EXISTS (
                    SELECT 1 FROM link WHERE CASE WHEN is_member
                        THEN read_at IS NULL OR read_at < linked_at OR EXISTS (
                            SELECT 1 FROM head WHERE evidence->>'verification' = 'review_required' AND evidence->'tierIds' = '[]')
                        ELSE linked_at > now() - interval '10 minutes' END
                ) AS uncertain`,
            [accountId],
        ))!;
        if (evidence.funded) return "funded";
        return evidence.uncertain ? "unavailable" : "unfunded";
    }
}

/** Longest a paid Boosty level counts after the sync last verified it, so a stopped sync funds nobody for ever. */
const MAXIMUM_BOOSTY_AGE_MS = 48 * 3_600_000;

/** Boosty supporters: a linked account whose stored evidence lists an active paid level, whatever its price. */
export class BoostyAdapter implements EntitlementAdapter {
    readonly name = "boosty";

    constructor(private readonly db: GatewayQueries) {}

    /** The sync also stores no level when it is unsure, so only `paidAccessEndedAt` proves that a subscription ended. */
    async check(accountId: string, db = this.db): Promise<FundingAnswer> {
        const head = firstRow(await db.query<{ evidence: { tierIds?: string[]; verifiedAt?: string; paidAccessEndedAt?: string } }>(
            "SELECT evidence FROM public.membership_provider_heads WHERE account_id = $1 AND provider = 'boosty' AND link_state = 'linked'",
            [accountId],
        ));
        if (head === null) return "unfunded";
        const { tierIds, verifiedAt, paidAccessEndedAt } = head.evidence;
        if (tierIds?.length) return Date.now() - Date.parse(verifiedAt ?? "") <= MAXIMUM_BOOSTY_AGE_MS ? "funded" : "unavailable";
        return paidAccessEndedAt ? "unfunded" : "unavailable";
    }
}

/** Discord roles: staff, testers, Competition Winners and supporter roles, through the account's linked Discord. */
export class DiscordRolesAdapter implements EntitlementAdapter {
    readonly name = "discord-roles";

    constructor(private readonly db: GatewayQueries, private readonly botToken: string, private readonly fetchImplementation: typeof fetch) {}

    /** Only an account with exactly one linked Discord identity can qualify. */
    async check(accountId: string): Promise<FundingAnswer> {
        const { rows: identities } = await this.db.query<{ provider_id: string }>(
            "SELECT provider_id FROM auth.identities WHERE user_id = $1 AND provider = 'discord' LIMIT 2",
            [accountId],
        );
        if (identities.length !== 1) return "unfunded";
        return this.checkMember(identities[0]!.provider_id);
    }

    async checkMember(discordId: string): Promise<FundingAnswer> {
        const member = await readGuildMember(discordId, this.botToken, this.fetchImplementation);
        return qualifiesForNightly(member) ? "funded" : "unfunded";
    }
}

/** Both protocols use the same funding decision for a linked identity. */
export function websiteFunding(db: GatewayQueries, token: string, fetcher: typeof fetch, log: GatewayLog) {
    const discord = new DiscordRolesAdapter(db, token, fetcher);
    return {
        entitlements: new Entitlements([new PatreonAdapter(db), new BoostyAdapter(db)], log),
        discordEntitlements: new Entitlements([{ name: discord.name, check: (id) => discord.checkMember(id) }], log),
    };
}

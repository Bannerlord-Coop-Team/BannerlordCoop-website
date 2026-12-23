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
    check(accountId: string): Promise<FundingAnswer>;
}

/** Every funding source together. */
export class Entitlements {
    /** Adapters are asked in order, so the cheapest come first. */
    constructor(private readonly adapters: readonly EntitlementAdapter[], private readonly log: GatewayLog) {}

    /** The first yes decides; without one, any source that failed or can't tell makes the answer "unavailable". */
    async check(accountId: string): Promise<FundingAnswer> {
        let answer: FundingAnswer = "unfunded";
        for (const adapter of this.adapters) {
            const given = await this.ask(adapter, accountId);
            if (given === "funded") return given;
            if (given === "unavailable") answer = given;
        }
        return answer;
    }

    /** One adapter's answer; a failed read is "unavailable". Either way the log names the source that couldn't tell. */
    private async ask(adapter: EntitlementAdapter, accountId: string): Promise<FundingAnswer> {
        try {
            const answer = await adapter.check(accountId);
            if (answer === "unavailable") this.log({ event: "nightly_v2_entitlement_unconfirmed", adapter: adapter.name });
            return answer;
        } catch (error) {
            const upstream = error instanceof GatewayError ? error.upstream : undefined;
            this.log({ event: "nightly_v2_entitlement_source_failed", adapter: adapter.name, ...unexpectedCause(error), ...upstream });
            return "unavailable";
        }
    }
}

/** Patreon supporters: the standard-tier check the Patreon role sync stores per website account. */
export class PatreonAdapter implements EntitlementAdapter {
    readonly name = "patreon";

    constructor(private readonly db: GatewayQueries) {}

    /**
     * A new link the role sync hasn't read yet can't tell, for at most 10 minutes: its recovery cron runs every 5, and
     * someone who isn't a patron never gets a membership row.
     */
    async check(accountId: string): Promise<FundingAnswer> {
        const evidence = firstRow(await this.db.query<{ eligible: boolean; unread: boolean }>(
            `SELECT
                EXISTS (SELECT 1 FROM patreon_roles.memberships WHERE website_user_id = $1 AND eligible) AS eligible,
                EXISTS (
                    SELECT 1 FROM public.patreon_accounts AS link
                    WHERE link.user_id = $1 AND link.linked_at > now() - interval '10 minutes'
                      AND NOT EXISTS (
                        SELECT 1 FROM patreon_roles.memberships AS membership
                        WHERE membership.patreon_user_id = link.patreon_user_id AND membership.observed_at >= link.linked_at
                      )
                ) AS unread`,
            [accountId],
        ))!;
        if (evidence.eligible) return "funded";
        return evidence.unread ? "unavailable" : "unfunded";
    }
}

/** Longest a paid Boosty level counts after the sync last verified it, so a stopped sync funds nobody for ever. */
const MAXIMUM_BOOSTY_AGE_MS = 48 * 3_600_000;

/** Boosty supporters: a linked account whose stored evidence lists an active paid level, whatever its price. */
export class BoostyAdapter implements EntitlementAdapter {
    readonly name = "boosty";

    constructor(private readonly db: GatewayQueries) {}

    /** The sync also stores no level when it is unsure, so only `paidAccessEndedAt` proves that a subscription ended. */
    async check(accountId: string): Promise<FundingAnswer> {
        const head = firstRow(await this.db.query<{ evidence: { tierIds?: string[]; verifiedAt?: string; paidAccessEndedAt?: string } }>(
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
        const member = await readGuildMember(identities[0]!.provider_id, this.botToken, this.fetchImplementation);
        return qualifiesForNightly(member) ? "funded" : "unfunded";
    }
}

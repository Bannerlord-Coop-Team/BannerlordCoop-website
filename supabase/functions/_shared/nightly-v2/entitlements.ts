import { boostyPaidAccess } from "../boosty-evidence.ts";
import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { unexpectedCause } from "../nightly/failures.ts";
import { isDiscordSnowflake } from "../nightly/formats.ts";
import { GatewayError } from "../nightly/http.ts";
import type { GatewayLog } from "../nightly/log.ts";
import { qualifiesForNightly } from "../nightly/policy.ts";

// Who may install nightly in v2: a website account qualifies when any funding source or Discord role says so.
// Each source is an adapter over its own stored evidence, so adding a provider is one new class.

/** One source that can grant nightly access to a website account. */
export interface EntitlementAdapter {
    readonly name: string;
    /** Whether this source grants nightly access to the account; throws when the source can't be read. */
    qualifies(accountId: string): Promise<boolean>;
}

/** What funding sources say about an account; "unavailable" is no yes while at least one could not be read. */
export type FundingAnswer = "funded" | "unfunded" | "unavailable";

/** Refuses to act on an unknown answer: `503 entitlement_unavailable`, never a denial. */
export function assertFundingKnown(answer: FundingAnswer): void {
    if (answer === "unavailable") throw new GatewayError(503, "entitlement_unavailable");
}

/** The answer of all sources together: any yes wins, then any unreadable source. */
function combine(answers: readonly FundingAnswer[]): FundingAnswer {
    if (answers.includes("funded")) return "funded";
    return answers.includes("unavailable") ? "unavailable" : "unfunded";
}

/** Asks every adapter at once; qualifies when any does, and never denies while a source could not be read. */
export class Entitlements {
    constructor(private readonly adapters: readonly EntitlementAdapter[], private readonly log: GatewayLog) {}

    /** True when any adapter qualifies; `503 entitlement_unavailable` when none does and at least one failed. */
    async qualifies(accountId: string): Promise<boolean> {
        const answer = await this.check(accountId);
        assertFundingKnown(answer);
        return answer === "funded";
    }

    /** The adapters' combined answer, given at the first yes without waiting for slower adapters. */
    check(accountId: string): Promise<FundingAnswer> {
        return new Promise((resolve, reject) => {
            const answers = this.adapters.map(async (adapter) => {
                const answer = await this.ask(adapter, accountId);
                if (answer === "funded") resolve(answer);
                return answer;
            });
            Promise.all(answers).then((given) => resolve(combine(given)), reject);
        });
    }

    /** One adapter's answer; a failure is logged and becomes "unavailable", so this never rejects. */
    private async ask(adapter: EntitlementAdapter, accountId: string): Promise<FundingAnswer> {
        try {
            return await adapter.qualifies(accountId) ? "funded" : "unfunded";
        } catch (error) {
            this.logFailure(adapter.name, error);
            return "unavailable";
        }
    }

    /** Logs why one source could not be read, with safe codes only. */
    private logFailure(adapter: string, error: unknown): void {
        const cause = error instanceof GatewayError ? { error: error.code, ...error.upstream } : unexpectedCause(error);
        this.log({ event: "nightly_v2_entitlement_source_failed", adapter, ...cause });
    }
}

/**
 * How long a new Patreon link may wait for the role sync's first read. Its retry cron runs every 5 minutes, so this
 * allows one missed run; it is bounded because a non-patron never gets a membership row to read.
 */
const PATREON_FIRST_READ_MINUTES = 10;

/** Patreon supporters: the standard-tier check the Patreon role sync stores per website account. */
export class PatreonAdapter implements EntitlementAdapter {
    readonly name = "patreon";

    constructor(private readonly db: GatewayQueries) {}

    /** Whether any Patreon membership linked to the account is eligible; throws while a new link is still unread. */
    async qualifies(accountId: string): Promise<boolean> {
        // One statement, so a sync finishing between two reads can't look like "read and not eligible".
        const patreon = firstRow(await this.db.query<{ eligible: boolean; link_unread: boolean }>(
            `SELECT
                EXISTS (SELECT 1 FROM patreon_roles.memberships WHERE website_user_id = $1 AND eligible) AS eligible,
                EXISTS (
                    SELECT 1 FROM public.patreon_accounts AS link
                    WHERE link.user_id = $1 AND link.linked_at > now() - make_interval(mins => $2)
                      AND NOT EXISTS (
                        SELECT 1 FROM patreon_roles.memberships AS membership
                        WHERE membership.patreon_user_id = link.patreon_user_id AND membership.observed_at >= link.linked_at
                      )
                ) AS link_unread`,
            [accountId, PATREON_FIRST_READ_MINUTES],
        ))!;
        if (patreon.eligible) return true;
        if (patreon.link_unread) throw new Error("patreon_evidence_unconfirmed");
        return false;
    }
}

/** Boosty supporters: a linked account whose latest evidence holds an active paid level, whatever its price. */
export class BoostyAdapter implements EntitlementAdapter {
    readonly name = "boosty";

    constructor(private readonly db: GatewayQueries) {}

    /** Whether the account's linked Boosty head lists a paid level; throws while a loss is not yet confirmed. */
    async qualifies(accountId: string): Promise<boolean> {
        const head = firstRow(await this.db.query<{ evidence: unknown }>(
            "SELECT evidence FROM public.membership_provider_heads WHERE account_id = $1 AND provider = 'boosty' AND link_state = 'linked'",
            [accountId],
        ));
        if (head === null) return false;
        const access = boostyPaidAccess(head.evidence);
        if (access === "uncertain") throw new Error("boosty_evidence_unconfirmed");
        return access === "active";
    }
}

/** The bot's view of one guild member, null when they are not in the guild. */
export type GuildMemberLookup = (discordUserId: string) => Promise<{ roles?: unknown } | null>;

/** Discord roles: staff, testers, Competition Winners and provider supporter roles, via the account's linked Discord. */
export class DiscordRolesAdapter implements EntitlementAdapter {
    readonly name = "discord-roles";

    constructor(private readonly db: GatewayQueries, private readonly lookup: GuildMemberLookup) {}

    /** Whether the account has exactly one linked Discord identity whose guild roles grant nightly access. */
    async qualifies(accountId: string): Promise<boolean> {
        const discordUserId = await this.linkedDiscord(accountId);
        if (discordUserId === null) return false;
        return qualifiesForNightly(await this.lookup(discordUserId));
    }

    /** The account's Discord user id, or null when it has none or more than one. */
    private async linkedDiscord(accountId: string): Promise<string | null> {
        const identities = await this.db.query<{ provider_id: string }>(
            "SELECT provider_id FROM auth.identities WHERE user_id = $1 AND provider = 'discord' LIMIT 2",
            [accountId],
        );
        if (identities.rows.length !== 1) return null;
        const discordUserId = identities.rows[0]!.provider_id;
        return isDiscordSnowflake(discordUserId) ? discordUserId : null;
    }
}

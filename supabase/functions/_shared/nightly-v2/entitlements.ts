import { firstRow, type GatewayQueries } from "../nightly/database.ts";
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

/** Asks every adapter at once; qualifies when any does, and never denies while a source could not be read. */
export class Entitlements {
    constructor(private readonly adapters: readonly EntitlementAdapter[], private readonly log: GatewayLog) {}

    /** True when any adapter qualifies; `503 entitlement_unavailable` when none does and at least one failed. */
    async qualifies(accountId: string): Promise<boolean> {
        const results = await Promise.allSettled(this.adapters.map((adapter) => adapter.qualifies(accountId)));
        if (results.some((result) => result.status === "fulfilled" && result.value)) return true;
        const failed = this.adapters.filter((_, index) => results[index]!.status === "rejected").map((adapter) => adapter.name);
        if (failed.length === 0) return false;
        this.log({ event: "nightly_v2_entitlement_unavailable", adapters: failed });
        throw new GatewayError(503, "entitlement_unavailable");
    }
}

/** Patreon supporters: the standard-tier check the Patreon role sync stores per website account. */
export class PatreonAdapter implements EntitlementAdapter {
    readonly name = "patreon";

    constructor(private readonly db: GatewayQueries) {}

    /** Whether any Patreon membership linked to the account is currently eligible. */
    async qualifies(accountId: string): Promise<boolean> {
        return exists(this.db, "SELECT 1 FROM patreon_roles.memberships WHERE website_user_id = $1 AND eligible", accountId);
    }
}

/** Boosty supporters: a linked account whose latest evidence holds an active paid level, whatever its price. */
export class BoostyAdapter implements EntitlementAdapter {
    readonly name = "boosty";

    constructor(private readonly db: GatewayQueries) {}

    /** Whether the account's Boosty head is linked and lists a paid level (lapsed, paused or banned heads list none). */
    async qualifies(accountId: string): Promise<boolean> {
        return exists(
            this.db,
            `SELECT 1 FROM public.membership_provider_heads
             WHERE account_id = $1 AND provider = 'boosty' AND link_state = 'linked'
               AND jsonb_typeof(evidence->'tierIds') = 'array' AND jsonb_array_length(evidence->'tierIds') > 0`,
            accountId,
        );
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

/** Whether a one-parameter `SELECT 1 ...` finds a row. */
async function exists(db: GatewayQueries, sql: string, accountId: string): Promise<boolean> {
    return firstRow(await db.query(`${sql} LIMIT 1`, [accountId])) !== null;
}

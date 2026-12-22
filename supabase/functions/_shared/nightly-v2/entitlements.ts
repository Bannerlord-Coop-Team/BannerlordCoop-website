import { boostyPaidAccess } from "../boosty-evidence.ts";
import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { unexpectedCause } from "../nightly/failures.ts";
import { isDiscordSnowflake } from "../nightly/formats.ts";
import { GatewayError } from "../nightly/http.ts";
import type { GatewayLog } from "../nightly/log.ts";
import { qualifiesForNightly } from "../nightly/policy.ts";
import { patreonSupport } from "../patreon-role-evidence.ts";

// Who may install nightly in v2: a website account qualifies when any funding source or Discord role says so.
// Each source is an adapter over its own stored evidence, so adding a provider is one new class.

/** What funding sources say about an account; "unavailable" is no yes while at least one could not tell. */
export type FundingAnswer = "funded" | "unfunded" | "unavailable";

/** One source that can grant nightly access to a website account. */
export interface EntitlementAdapter {
    readonly name: string;
    /** This source's answer for the account: "unavailable" when its evidence can't tell yet; throws when it can't be read. */
    check(accountId: string): Promise<FundingAnswer>;
}

/** Refuses to act on an unknown answer: `503 entitlement_unavailable`, never a denial. */
export function assertFundingKnown(answer: FundingAnswer): void {
    if (answer === "unavailable") throw new GatewayError(503, "entitlement_unavailable");
}

/** The answer of all sources together: any yes wins, then any that could not tell. */
function combine(answers: readonly FundingAnswer[]): FundingAnswer {
    if (answers.includes("funded")) return "funded";
    return answers.includes("unavailable") ? "unavailable" : "unfunded";
}

/** Resolves at the first "funded" answer, and never settles without one. */
function firstYesOf(answers: readonly Promise<FundingAnswer>[]): Promise<FundingAnswer> {
    return new Promise((resolve) => {
        for (const answer of answers) void answer.then((given) => { if (given === "funded") resolve(given); });
    });
}

/** Asks every adapter at once; qualifies when any does, and never denies while a source could not tell. */
export class Entitlements {
    constructor(private readonly adapters: readonly EntitlementAdapter[], private readonly log: GatewayLog) {}

    /** True when any adapter says funded; `503 entitlement_unavailable` when none does and at least one could not tell. */
    async qualifies(accountId: string): Promise<boolean> {
        const answer = await this.check(accountId);
        assertFundingKnown(answer);
        return answer === "funded";
    }

    /** The adapters' combined answer, given at the first yes without waiting for slower adapters. */
    check(accountId: string): Promise<FundingAnswer> {
        const answers = this.adapters.map((adapter) => this.ask(adapter, accountId));
        const firstYes = firstYesOf(answers);
        const combined = Promise.all(answers).then(combine);
        return Promise.race([firstYes, combined]);
    }

    /** One adapter's answer, logged when "unavailable"; a failed read is logged and becomes that, so this never rejects. */
    private async ask(adapter: EntitlementAdapter, accountId: string): Promise<FundingAnswer> {
        try {
            const answer = await adapter.check(accountId);
            if (answer === "unavailable") this.log({ event: "nightly_v2_entitlement_unconfirmed", adapter: adapter.name });
            return answer;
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

/** What each answer of the Patreon role sync means for funding. */
const PATREON_FUNDING = Object.freeze({ eligible: "funded", ineligible: "unfunded", unread: "unavailable" } as const);

/** Patreon supporters: the standard-tier check the Patreon role sync stores per website account. */
export class PatreonAdapter implements EntitlementAdapter {
    readonly name = "patreon";

    constructor(private readonly db: GatewayQueries) {}

    /** Whether any Patreon membership linked to the account is eligible; a new link still unread can't tell. */
    async check(accountId: string): Promise<FundingAnswer> {
        return PATREON_FUNDING[await patreonSupport(this.db, accountId)];
    }
}

/** What each state of a linked Boosty subscription means for funding. */
const BOOSTY_FUNDING = Object.freeze({ active: "funded", ended: "unfunded", uncertain: "unavailable" } as const);

/** Boosty supporters: a linked account whose latest evidence holds an active paid level, whatever its price. */
export class BoostyAdapter implements EntitlementAdapter {
    readonly name = "boosty";

    /** `clock` is wall-clock milliseconds, like Date.now. */
    constructor(private readonly db: GatewayQueries, private readonly clock: () => number = Date.now) {}

    /** Whether the account's linked Boosty head lists a paid level; outdated evidence or an unconfirmed loss can't tell. */
    async check(accountId: string): Promise<FundingAnswer> {
        const head = firstRow(await this.db.query<{ evidence: unknown }>(
            "SELECT evidence FROM public.membership_provider_heads WHERE account_id = $1 AND provider = 'boosty' AND link_state = 'linked'",
            [accountId],
        ));
        if (head === null) return "unfunded";
        return BOOSTY_FUNDING[boostyPaidAccess(head.evidence, this.clock())];
    }
}

/** The bot's view of one guild member, null when they are not in the guild. */
export type GuildMemberLookup = (discordUserId: string) => Promise<{ roles?: unknown } | null>;

/** Discord roles: staff, testers, Competition Winners and provider supporter roles, via the account's linked Discord. */
export class DiscordRolesAdapter implements EntitlementAdapter {
    readonly name = "discord-roles";

    constructor(private readonly db: GatewayQueries, private readonly lookup: GuildMemberLookup) {}

    /** Whether the account has exactly one linked Discord identity whose guild roles grant nightly access. */
    async check(accountId: string): Promise<FundingAnswer> {
        const discordUserId = await this.linkedDiscord(accountId);
        if (discordUserId === null) return "unfunded";
        return qualifiesForNightly(await this.lookup(discordUserId)) ? "funded" : "unfunded";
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

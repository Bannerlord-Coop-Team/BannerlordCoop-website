import { firstRow, type GatewayQueries } from "./database.ts";
import { GatewayError } from "./http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "./policy.ts";

/** A verified website or Discord identity. A private sponsor key can only come from the database. */
export type Identity = { account: string } | { discord: string };
export type Pool = { account: string | null; discord: string | null; reference: string | null };

/** Resolve only unambiguous Auth identities. Never infer a link from profile metadata. */
export async function resolvePool(db: GatewayQueries, id: Identity): Promise<Pool> {
    const account = "account" in id ? id.account : null;
    const discord = "discord" in id ? id.discord : null;
    const mapping = firstRow(await db.query<{ discord_id: string; sponsor_key: string }>(
        "SELECT discord_id, sponsor_key FROM nightly_gateway_v2.discord_sponsors WHERE sponsor_key = $1 OR discord_id = $2",
        [account, discord],
    ));
    const member = mapping?.discord_id ?? discord;
    const links = await db.query<{ user_id: string; provider_id: string }>(
        `SELECT user_id, provider_id FROM auth.identities WHERE provider = 'discord'
           AND (user_id = $1 OR provider_id = $2 OR user_id IN
               (SELECT user_id FROM auth.identities WHERE provider = 'discord' AND provider_id = $2))
         LIMIT 2 FOR SHARE`,
        [member ? null : account, member],
    );
    if (links.rows.length > 1) throw new GatewayError(503, "entitlement_unavailable");
    const link = firstRow(links);
    const discordId = link?.provider_id ?? member;
    const reference = mapping ?? (discordId ? firstRow(await db.query<{ sponsor_key: string }>(
        "SELECT sponsor_key FROM nightly_gateway_v2.discord_sponsors WHERE discord_id = $1", [discordId],
    )) : null);
    return { account: link?.user_id ?? (member ? null : account), discord: discordId, reference: reference?.sponsor_key ?? null };
}

/**
 * Both Edge functions serialize rare seat/code mutations using the same transaction lock, before reading
 * either pool. A link can change the sponsor's key, so locking by just one ID would race. Never hold over HTTP.
 */
export async function lockPool(tx: GatewayQueries, owner: Identity): Promise<Pool> {
    await tx.query("SELECT pg_advisory_xact_lock(773413654)");
    return resolvePool(tx, owner);
}

/** Share one definition of a seat with the portal. Preserve the earliest date on carry-over. */
export const POOL_SEATS = `
    SELECT account_id, CASE WHEN account_id IS NULL THEN discord_id END AS reserved_for, min(created_at) AS created_at
    FROM (
        SELECT sponsored_account_id AS account_id, NULL::text AS discord_id, created_at
          FROM nightly_gateway_v2.sponsorships
         WHERE supporter_account_id IN ($1, $2) AND revoked_at IS NULL
        UNION ALL
        SELECT coalesce(s.linked_account_id, friend.user_id), s.sponsored_discord_user_id, s.created_at
          FROM nightly_gateway.sponsorships s
          LEFT JOIN auth.identities friend ON friend.provider = 'discord' AND friend.provider_id = s.sponsored_discord_user_id
         WHERE s.supporter_discord_user_id = $3 AND s.revoked_at IS NULL
           AND (s.linked_sponsor_id IS NULL OR s.linked_sponsor_id IN ($1, $2))
    ) combined
    GROUP BY account_id, CASE WHEN account_id IS NULL THEN discord_id END`;

/** A carried seat counts once. Unlinked friends still reserve one place each. */
async function usedSeats(tx: GatewayQueries, pool: Pool): Promise<number> {
    const count = await tx.query<{ used: number }>(
        `SELECT count(*)::int AS used FROM (${POOL_SEATS}) seats`,
        [pool.account, pool.reference, pool.discord],
    );
    return count.rows[0]!.used;
}

/** Checks the combined pool and binds an existing Discord reservation before a v2 insert. */
export async function reserveSeat(tx: GatewayQueries, owner: Identity, friend: Identity, carry = false): Promise<void> {
    const pool = await lockPool(tx, owner);
    const member = await resolvePool(tx, friend);
    if ((pool.account && pool.account === member.account) || (pool.discord && pool.discord === member.discord)) {
        throw new GatewayError(400, "invalid_sponsor_code");
    }
    const legacy = firstRow(await tx.query<{ supporter_discord_user_id: string; linked_account_id: string | null; linked_sponsor_id: string | null }>(
        `SELECT supporter_discord_user_id, linked_account_id, linked_sponsor_id FROM nightly_gateway.sponsorships
          WHERE sponsored_discord_user_id = $1 AND revoked_at IS NULL FOR UPDATE`, [member.discord],
    ));
    const existing = firstRow(await tx.query<{ supporter_account_id: string }>(
        "SELECT supporter_account_id FROM nightly_gateway_v2.sponsorships WHERE sponsored_account_id = $1 AND revoked_at IS NULL FOR UPDATE",
        [member.account],
    ));
    if (carry && !legacy) throw new GatewayError(403, "funding_required");
    if ((legacy && legacy.supporter_discord_user_id !== pool.discord) ||
        (existing && existing.supporter_account_id !== pool.account && existing.supporter_account_id !== pool.reference)) {
        throw new GatewayError(409, "already_sponsored");
    }
    if (legacy && "account" in owner && "account" in friend) {
        if ((legacy.linked_account_id && legacy.linked_account_id !== friend.account) ||
            (legacy.linked_sponsor_id && legacy.linked_sponsor_id !== owner.account)) {
            throw new GatewayError(409, "already_sponsored");
        }
        await tx.query(
            `UPDATE nightly_gateway.sponsorships SET linked_sponsor_id = $1, linked_account_id = $2
              WHERE sponsored_discord_user_id = $3 AND revoked_at IS NULL`, [owner.account, friend.account, member.discord],
        );
    }
    if (!legacy && !existing && await usedSeats(tx, pool) >= SPONSORED_ACCOUNT_LIMIT) throw new GatewayError(409, "seats_full");
}

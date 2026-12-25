import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { GatewayError } from "../nightly/http.ts";
import { reserveSeat, resolvePool } from "../nightly/sponsor-pool.ts";
import { withdrawSeat, withdrawSponsor } from "../nightly/withdrawals.ts";
import type { V2Context } from "./context.ts";

/** One seat: the account holding it and the sponsor giving it. */
export type Seat = { accountId: string; sponsorId: string };

/** Returns the sponsor whose seat an account holds, or null. */
export async function findSeatHolder(queries: GatewayQueries, accountId: string): Promise<string | null> {
    const seat = firstRow(await queries.query<{ sponsor_id: string }>(
        "SELECT supporter_account_id::text AS sponsor_id FROM nightly_gateway_v2.sponsorships WHERE sponsored_account_id = $1 AND revoked_at IS NULL",
        [accountId],
    ));
    return seat?.sponsor_id ?? null;
}

/** Gives the account a seat under the sponsor unless it has it already; `409 seats_full` or `already_sponsored` otherwise. */
export async function takeSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat, now: number, carry = false): Promise<void> {
    await reserveSeat(tx, { account: sponsorId }, { account: accountId }, carry);
    // The enforce_sponsorship_limit trigger skips the insert when the sponsor is full.
    await tx.query(
        `INSERT INTO nightly_gateway_v2.sponsorships AS seat (supporter_account_id, sponsored_account_id, created_at)
         VALUES ($1, $2, $3) ON CONFLICT (sponsored_account_id) DO UPDATE SET
            supporter_account_id = excluded.supporter_account_id, created_at = excluded.created_at,
            revoked_at = NULL WHERE seat.revoked_at IS NOT NULL`,
        [sponsorId, accountId, now],
    );
    const holderId = await findSeatHolder(tx, accountId);
    if (holderId !== sponsorId) throw new GatewayError(409, holderId === null ? "seats_full" : "already_sponsored");
}

/** Requires that a seat still exists and locks it until the transaction ends; a removed one is `403 funding_required`. */
export async function requireSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat): Promise<void> {
    const seat = firstRow(await tx.query(
        "SELECT 1 FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2 AND revoked_at IS NULL FOR SHARE",
        [sponsorId, accountId],
    ));
    if (seat === null) throw new GatewayError(403, "funding_required");
}

/** Resolve the sponsor of a stored grant or seat. Only a verified Auth link identifies a website account. */
export async function legacySponsorKey(db: GatewayQueries, discord: string): Promise<string> {
    const pool = await resolvePool(db, { discord });
    if (pool.account) return pool.account;
    if (pool.reference) return pool.reference;
    // Concurrent first use must converge without creating, or signing in as, an Auth user.
    await db.query("INSERT INTO nightly_gateway_v2.discord_sponsors (discord_id) VALUES ($1) ON CONFLICT DO NOTHING", [discord]);
    const key = firstRow(await db.query<{ sponsor_key: string }>(
        "SELECT sponsor_key FROM nightly_gateway_v2.discord_sponsors WHERE discord_id = $1", [discord],
    ));
    if (!key) throw new GatewayError(503, "entitlement_unavailable");
    return key.sponsor_key;
}

/** Carry an existing reservation even if its sponsor has never signed into the website. */
export async function carryOverV1Seat(context: V2Context, accountId: string): Promise<string | null> {
    const friend = await resolvePool(context.db, { account: accountId });
    if (!friend.discord) return null;
    const seat = firstRow(await context.db.query<{ supporter_discord_user_id: string }>(
        `SELECT supporter_discord_user_id FROM nightly_gateway.sponsorships
          WHERE sponsored_discord_user_id = $1 AND revoked_at IS NULL
            AND (linked_account_id IS NULL OR linked_account_id = $2)`, [friend.discord, accountId],
    ));
    if (!seat) return null;
    const sponsorId = await legacySponsorKey(context.db, seat.supporter_discord_user_id);
    if (sponsorId === accountId || !(await revokeSponsorIfUnfunded(context, sponsorId))) return null;
    try {
        await context.db.transaction((tx) => takeSeat(tx, { accountId, sponsorId }, context.now(), true));
    } catch (error) {
        if (error instanceof GatewayError && (error.code === "already_sponsored" || error.code === "funding_required")) return null;
        throw error;
    }
    return sponsorId;
}

/** Revoke both representations under the verified sponsor. */
export function removeSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat, now: number): Promise<void> {
    return withdrawSeat(tx, { account: sponsorId }, { account: accountId }, now);
}

/**
 * Re-checks a sponsor and returns whether they are still funded. One whose funding ended loses their seats, code and
 * downloads; uncertain funding takes nothing and is `503 entitlement_unavailable`.
 */
export async function revokeSponsorIfUnfunded(context: V2Context, sponsorId: string): Promise<boolean> {
    const owner = { account: sponsorId };
    const pool = await resolvePool(context.db, owner);
    const funding = pool.account ? await context.entitlements.check(pool.account)
        : pool.discord ? await context.discordEntitlements.check(pool.discord) : "unavailable";
    if (funding === "unavailable") throw new GatewayError(503, "entitlement_unavailable");
    if (funding === "funded") return true;
    await context.db.transaction((tx) => withdrawSponsor(tx, owner, context.now(), pool));
    return false;
}

/** Refuses an account whose funding ended with `403 funding_required`, after revoking it as a sponsor. */
export async function assertFunded(context: V2Context, accountId: string): Promise<void> {
    if (!(await revokeSponsorIfUnfunded(context, accountId))) throw new GatewayError(403, "funding_required");
}

import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { GatewayError } from "../nightly/http.ts";
import type { V2Context } from "./context.ts";

// Sponsors' seats, and what a sponsor loses with their funding. Statements that free a seat run before the one that
// deletes downloads: a token issue holding the seat (`requireSeat`) then commits first, and its download is deleted too.

/** One seat: the account holding it and the sponsor giving it. */
export type Seat = { accountId: string; sponsorId: string };

/** Returns the sponsor whose seat an account holds, or null. */
export async function findSeatHolder(queries: GatewayQueries, accountId: string): Promise<string | null> {
    const seat = firstRow(await queries.query<{ sponsor_id: string }>(
        "SELECT supporter_account_id::text AS sponsor_id FROM nightly_gateway_v2.sponsorships WHERE sponsored_account_id = $1",
        [accountId],
    ));
    return seat?.sponsor_id ?? null;
}

/** Gives the account a seat under the sponsor unless it has it already; `409 seats_full` or `already_sponsored` otherwise. */
export async function takeSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat, now: number): Promise<void> {
    // The enforce_sponsorship_limit trigger skips the insert when the sponsor is full.
    await tx.query(
        `INSERT INTO nightly_gateway_v2.sponsorships (supporter_account_id, sponsored_account_id, created_at)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [sponsorId, accountId, now],
    );
    const holderId = await findSeatHolder(tx, accountId);
    if (holderId !== sponsorId) throw new GatewayError(409, holderId === null ? "seats_full" : "already_sponsored");
}

/** Requires that a seat still exists and locks it until the transaction ends; a removed one is `403 funding_required`. */
export async function requireSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat): Promise<void> {
    const seat = firstRow(await tx.query(
        "SELECT 1 FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2 FOR SHARE",
        [sponsorId, accountId],
    ));
    if (seat === null) throw new GatewayError(403, "funding_required");
}

/** Frees one seat and ends the downloads issued to that friend under this sponsor. */
export async function removeSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat): Promise<void> {
    await tx.query(
        "DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2",
        [sponsorId, accountId],
    );
    await tx.query(
        "DELETE FROM nightly_gateway_v2.download_sessions WHERE sponsor_account_id = $1 AND account_id = $2",
        [sponsorId, accountId],
    );
}

/**
 * Re-checks a sponsor and returns whether they are still funded. One whose funding ended loses their seats, code and
 * downloads; uncertain funding takes nothing and is `503 entitlement_unavailable`.
 */
export async function revokeSponsorIfUnfunded(context: V2Context, sponsorId: string): Promise<boolean> {
    const funding = await context.entitlements.check(sponsorId);
    if (funding === "funded") return true;
    if (funding === "unavailable") throw new GatewayError(503, "entitlement_unavailable");
    await context.db.transaction(async (tx) => {
        await tx.query("DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1", [sponsorId]);
        await tx.query("DELETE FROM nightly_gateway_v2.sponsor_codes WHERE supporter_account_id = $1", [sponsorId]);
        await tx.query("DELETE FROM nightly_gateway_v2.download_sessions WHERE sponsor_account_id = $1", [sponsorId]);
    });
    return false;
}

/** Refuses an account whose funding ended with `403 funding_required`, after revoking it as a sponsor. */
export async function assertFunded(context: V2Context, accountId: string): Promise<void> {
    if (!(await revokeSponsorIfUnfunded(context, accountId))) throw new GatewayError(403, "funding_required");
}

import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { GatewayError } from "../nightly/http.ts";
import { revokeDownloadsForSponsor, revokeDownloadsUnder } from "./downloads.ts";

// The single owner of nightly_gateway_v2.sponsorships and sponsor_codes: seats and sponsor codes.

/** One seat: the account holding it and the sponsor giving it. */
export type Seat = { accountId: string; sponsorId: string };

/** One seat as the sponsor portal lists it. */
export type SeatRow = { sponsored_account_id: string; created_at: number };

/** Returns the sponsor whose seat an account holds, or null when nobody sponsors it. */
export async function findSeatHolder(queries: GatewayQueries, accountId: string): Promise<string | null> {
    const seat = firstRow(await queries.query<{ supporter_account_id: string }>(
        "SELECT supporter_account_id::text AS supporter_account_id FROM nightly_gateway_v2.sponsorships WHERE sponsored_account_id = $1",
        [accountId],
    ));
    return seat?.supporter_account_id ?? null;
}

/** Lists a sponsor's seats, oldest first. */
export async function listSeats(queries: GatewayQueries, sponsorId: string): Promise<SeatRow[]> {
    const seats = await queries.query<SeatRow>(
        `SELECT sponsored_account_id::text AS sponsored_account_id, created_at FROM nightly_gateway_v2.sponsorships
         WHERE supporter_account_id = $1 ORDER BY created_at`,
        [sponsorId],
    );
    return seats.rows;
}

/**
 * Makes sure the account holds a seat under the sponsor, taking a free one unless it already does. A seat under
 * another sponsor is `409 already_sponsored`; a full sponsor is `409 seats_full`.
 */
export async function takeSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat, now: number): Promise<void> {
    // The enforce_sponsorship_limit trigger alone decides the limit: it serializes a sponsor's claims and skips the insert when full.
    const inserted = await tx.query(
        `INSERT INTO nightly_gateway_v2.sponsorships (supporter_account_id, sponsored_account_id, created_at)
         VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [sponsorId, accountId, now],
    );
    if (inserted.rowCount === 1) return;
    const holderId = await findSeatHolder(tx, accountId);
    if (holderId === sponsorId) return;
    throw new GatewayError(409, holderId === null ? "seats_full" : "already_sponsored");
}

/** Requires that a seat still exists, keeping it until the transaction ends; a removed seat is `403 funding_required`. */
export async function requireSeat(tx: GatewayQueries, { accountId, sponsorId }: Seat): Promise<void> {
    // FOR SHARE orders this with a concurrent removal: one of the two waits for the other to commit.
    const seat = firstRow(await tx.query(
        "SELECT 1 FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2 FOR SHARE",
        [sponsorId, accountId],
    ));
    if (seat === null) throw new GatewayError(403, "funding_required");
}

/** Frees one seat and ends the friend's download sessions issued under that sponsor. */
export async function removeSeat(tx: GatewayQueries, seat: Seat): Promise<void> {
    // Seat before downloads: a token issue holding the seat (`requireSeat`) commits first, so its download is deleted too.
    await tx.query(
        "DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2",
        [seat.sponsorId, seat.accountId],
    );
    await revokeDownloadsUnder(tx, seat);
}

/** Frees every seat a sponsor gives, withdraws their code and ends all download sessions issued under them. */
export async function revokeSponsor(tx: GatewayQueries, sponsorId: string): Promise<void> {
    // Seats before downloads: a token issue holding a seat (`requireSeat`) commits first, so its download is deleted too.
    await tx.query("DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1", [sponsorId]);
    await tx.query("DELETE FROM nightly_gateway_v2.sponsor_codes WHERE supporter_account_id = $1", [sponsorId]);
    await revokeDownloadsForSponsor(tx, sponsorId);
}

/** Replaces a sponsor's code hash, so only the newest code redeems. */
export async function replaceSponsorCode(queries: GatewayQueries, sponsorId: string, codeHash: string, now: number): Promise<void> {
    await queries.query(
        `INSERT INTO nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (supporter_account_id) DO UPDATE SET code_hash = excluded.code_hash, updated_at = excluded.updated_at`,
        [sponsorId, codeHash, now],
    );
}

/** Returns the sponsor whose current code has this hash, or null. */
export async function findSponsorByCodeHash(queries: GatewayQueries, codeHash: string): Promise<string | null> {
    const code = firstRow(await queries.query<{ supporter_account_id: string }>(
        "SELECT supporter_account_id::text AS supporter_account_id FROM nightly_gateway_v2.sponsor_codes WHERE code_hash = $1",
        [codeHash],
    ));
    return code?.supporter_account_id ?? null;
}

/** Requires that this is still the sponsor's code, keeping it until the transaction ends; a replaced or withdrawn one is `400 invalid_sponsor_code`. */
export async function requireCurrentCode(tx: GatewayQueries, sponsorId: string, codeHash: string): Promise<void> {
    // FOR SHARE orders this with a concurrent replacement or withdrawal: one of the two waits for the other to commit.
    const code = firstRow(await tx.query(
        "SELECT 1 FROM nightly_gateway_v2.sponsor_codes WHERE supporter_account_id = $1 AND code_hash = $2 FOR SHARE",
        [sponsorId, codeHash],
    ));
    if (code === null) throw new GatewayError(400, "invalid_sponsor_code");
}

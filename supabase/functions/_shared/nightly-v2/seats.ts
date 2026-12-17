import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { GatewayError } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import type { V2Context } from "./context.ts";

// The single owner of nightly_gateway_v2.sponsorships, sponsor_codes and download_sessions: seats, sponsor codes,
// download sessions, and revoking a sponsor whose funding ended.

/** One seat as the sponsor portal lists it. */
export type SeatRow = { sponsored_account_id: string; created_at: number };

/** The download session a consumed device session issues. */
export type NewDownloadSession = { tokenHash: string; deviceId: string; accountId: string; sponsorId: string; createdAt: number; expiresAt: number };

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

/** Gives the account a seat under the sponsor; a full sponsor is `409 seats_full`. */
export async function takeSeat(queries: GatewayQueries, accountId: string, sponsorId: string, now: number): Promise<void> {
    // The enforce_sponsorship_limit trigger also skips the insert at the limit, serializing concurrent claims.
    const inserted = await queries.query(
        `INSERT INTO nightly_gateway_v2.sponsorships (supporter_account_id, sponsored_account_id, created_at)
         SELECT $1, $2, $3
         WHERE (SELECT COUNT(*) FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1) < $4
         ON CONFLICT DO NOTHING`,
        [sponsorId, accountId, now, SPONSORED_ACCOUNT_LIMIT],
    );
    if (inserted.rowCount !== 1) throw new GatewayError(409, "seats_full");
}

/** Frees one seat and ends the friend's download sessions issued under that sponsor. */
export async function removeSeat(tx: GatewayQueries, sponsorId: string, accountId: string): Promise<void> {
    await tx.query(
        "DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1 AND sponsored_account_id = $2",
        [sponsorId, accountId],
    );
    await tx.query(
        "DELETE FROM nightly_gateway_v2.download_sessions WHERE account_id = $1 AND sponsor_account_id = $2",
        [accountId, sponsorId],
    );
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

/** Records a download session; a second session for the same device is PostgreSQL's unique_violation. */
export async function insertDownloadSession(tx: GatewayQueries, session: NewDownloadSession): Promise<void> {
    await tx.query(
        `INSERT INTO nightly_gateway_v2.download_sessions
            (token_hash, device_session_id, account_id, sponsor_account_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [session.tokenHash, session.deviceId, session.accountId, session.sponsorId, session.createdAt, session.expiresAt],
    );
}

/** Re-checks a sponsor's funding; one whose funding ended loses their seats, code and issued download sessions. */
export async function sponsorStillQualifies(context: V2Context, sponsorId: string): Promise<boolean> {
    if (await context.entitlements.qualifies(sponsorId)) return true;
    await context.db.transaction(async (tx) => {
        await tx.query("DELETE FROM nightly_gateway_v2.download_sessions WHERE sponsor_account_id = $1", [sponsorId]);
        await tx.query("DELETE FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id = $1", [sponsorId]);
        await tx.query("DELETE FROM nightly_gateway_v2.sponsor_codes WHERE supporter_account_id = $1", [sponsorId]);
    });
    return false;
}

/** Throws `403 funding_required` unless the account still qualifies (revoking it as a sponsor when it does not). */
export async function assertFunded(context: V2Context, accountId: string): Promise<void> {
    if (!(await sponsorStillQualifies(context, accountId))) throw new GatewayError(403, "funding_required");
}

import { firstRow, type GatewayQueries } from "./database.ts";
import { GatewayError } from "./http.ts";
import { type Identity, lockPool, type Pool, resolvePool } from "./sponsor-pool.ts";

// The Worker accepts a hash through expires_at, inclusive. During the issue second, the lifetime
// check constraint prevents an earlier expiry, so also invalidate the credential in that case.
const EXPIRE = `SET expires_at = greatest(created_at, $1::bigint - 1),
    token_hash = CASE WHEN created_at >= $1 THEN encode(sha256(uuid_send(gen_random_uuid())), 'hex') ELSE token_hash END`;

/** Ends the downloads under one sponsor, optionally for just one friend, without removing records. */
async function expireDownloads(tx: GatewayQueries, now: number, sponsor: Identity, friend: string | null): Promise<void> {
    if ("discord" in sponsor) {
        await tx.query(`UPDATE nightly_gateway.download_sessions ${EXPIRE}
            WHERE supporter_discord_user_id = $2 AND ($3::text IS NULL OR discord_user_id = $3) AND expires_at >= $1`,
        [now, sponsor.discord, friend]);
    } else {
        await tx.query(`UPDATE nightly_gateway_v2.download_sessions ${EXPIRE}
            WHERE sponsor_account_id = $2 AND ($3::uuid IS NULL OR account_id = $3) AND expires_at >= $1`,
        [now, sponsor.account, friend]);
    }
}

/** A sponsor's explicit removal ends both representations and their issued downloads. */
export async function withdrawSeat(tx: GatewayQueries, owner: Identity, friend: Identity, now: number): Promise<void> {
    const pool = await lockPool(tx, owner);
    const member = await resolvePool(tx, friend);
    if ("account" in owner && "discord" in friend && member.account) {
        throw new GatewayError(400, "reservation_changed");
    }
    const legacy = firstRow(await tx.query<{
        supporter_discord_user_id: string; sponsored_discord_user_id: string;
        linked_sponsor_id: string | null; linked_account_id: string | null;
    }>(`UPDATE nightly_gateway.sponsorships SET revoked_at = $1 WHERE revoked_at IS NULL
          AND ((supporter_discord_user_id = $2 AND sponsored_discord_user_id = $3
                AND (linked_sponsor_id IS NULL OR linked_sponsor_id IN ($4, $5))
                AND (linked_account_id IS NULL OR linked_account_id = $6))
            OR (linked_sponsor_id IN ($4, $5) AND linked_account_id = $6))
          RETURNING supporter_discord_user_id, sponsored_discord_user_id, linked_sponsor_id, linked_account_id`,
    [now, pool.discord, member.discord, pool.account, pool.reference, member.account]));
    if (!legacy && "discord" in owner) return;
    if (legacy) {
        await expireDownloads(tx, now, { discord: legacy.supporter_discord_user_id }, legacy.sponsored_discord_user_id);
    }
    const account = legacy?.linked_account_id ?? member.account;
    if (!account) return;
    const sponsors = await tx.query<{ supporter_account_id: string }>(
        `UPDATE nightly_gateway_v2.sponsorships SET revoked_at = $1 WHERE revoked_at IS NULL
           AND supporter_account_id IN ($2, $3, $4) AND sponsored_account_id = $5 RETURNING supporter_account_id`,
        [now, pool.account, pool.reference, legacy?.linked_sponsor_id ?? null, account],
    );
    for (const row of sponsors.rows) await expireDownloads(tx, now, { account: row.supporter_account_id }, account);
}

/** Confirmed loss of eligibility. A Discord-only check cannot revoke independent website funding. */
export async function withdrawSponsor(tx: GatewayQueries, owner: Identity, now: number, checked?: Pool): Promise<void> {
    const pool = await lockPool(tx, owner);
    if (checked && (checked.account !== pool.account || checked.discord !== pool.discord)) {
        throw new GatewayError(503, "entitlement_unavailable");
    }
    if (pool.discord) {
        await tx.query(`UPDATE nightly_gateway.sponsorships SET revoked_at = $1
            WHERE supporter_discord_user_id = $2 AND revoked_at IS NULL`, [now, pool.discord]);
        await tx.query(`UPDATE nightly_gateway.supporter_grants SET revoked_at = $1, code_retired_at = $1
            WHERE supporter_discord_user_id = $2 AND revoked_at IS NULL`, [now, pool.discord]);
        await tx.query(`UPDATE nightly_gateway.sponsor_sessions ${EXPIRE}
            WHERE supporter_discord_user_id = $2 AND expires_at >= $1`, [now, pool.discord]);
        await expireDownloads(tx, now, { discord: pool.discord }, null);
    }
    const ids = new Set([pool.reference, "account" in owner ? pool.account : null]);
    for (const id of ids) {
        if (!id) continue;
        await tx.query(`UPDATE nightly_gateway_v2.sponsorships SET revoked_at = $1
            WHERE supporter_account_id = $2 AND revoked_at IS NULL`, [now, id]);
        await tx.query(`UPDATE nightly_gateway_v2.sponsor_codes SET revoked_at = $1
            WHERE supporter_account_id = $2 AND revoked_at IS NULL`, [now, id]);
        await expireDownloads(tx, now, { account: id }, null);
    }
}

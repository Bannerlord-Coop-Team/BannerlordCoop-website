import type { GatewayQueries } from "./database.ts";
import { isDiscordSnowflake } from "./formats.ts";
import { type Proof, subjectKey, type Subjects } from "./sponsor-pool.ts";

// At the issue second the lifetime constraint forbids an earlier expiry. Also
// invalidate that exact hash so an inclusive Worker expiry check cannot accept it.
const EXPIRE = `SET expires_at = greatest(created_at, $1::bigint - 1),
    token_hash = CASE WHEN created_at >= $1 THEN encode(sha256(uuid_send(gen_random_uuid())), 'hex') ELSE token_hash END`;

/** Under the owner's lock, end only downloads against this original seat (or all for a lost owner). */
async function expire(tx: GatewayQueries, sponsor: string, now: number, seat?: Proof): Promise<void> {
    const key = await subjectKey(tx, sponsor);
    const friend = seat?.friend ?? null;
    // Older credentials predate receipts. Match their native identity pair only in their original schema.
    for (const schema of ["nightly_gateway", "nightly_gateway_v2"]) {
        const discord = schema === "nightly_gateway";
        const ownerColumn = discord ? "supporter_discord_user_id" : "sponsor_account_id";
        const userColumn = discord ? "discord_user_id" : "account_id";
        const native = discord ? isDiscordSnowflake(sponsor) && (!seat || seat.source === "discord")
            : !seat || seat.source === "website";
        await tx.query(
            `UPDATE ${schema}.download_sessions d ${EXPIRE}
              WHERE expires_at >= $1 AND (
                (d.${ownerColumn} = $2 AND ($3::text IS NULL OR d.${userColumn}::text = $3)
                 AND NOT EXISTS (SELECT 1 FROM nightly_gateway_v2.device_proofs p WHERE p.token_hash = d.token_hash))
                OR EXISTS (SELECT 1 FROM nightly_gateway_v2.device_proofs p WHERE p.token_hash = d.token_hash
                    AND p.sponsor = $4 AND ($5::text IS NULL OR (p.friend = $5 AND p.source = $6 AND p.claim_id IS NOT DISTINCT FROM $7::uuid)))
              )`,
            [now, native ? (discord ? sponsor : key) : null, friend, sponsor, friend, seat?.source ?? null, seat?.claim_id ?? null],
        );
    }
}

/** Only the exact row selected in the portal can be retired. Never follow a friend's present link. */
export async function withdrawSeat(tx: GatewayQueries, seat: Proof, now: number): Promise<void> {
    if (seat.source === "discord") {
        await tx.query(`UPDATE nightly_gateway.sponsorships SET revoked_at = $1
            WHERE supporter_discord_user_id = $2 AND sponsored_discord_user_id = $3 AND revoked_at IS NULL`,
        [now, seat.sponsor, seat.friend]);
    } else {
        await tx.query(`UPDATE nightly_gateway_v2.sponsorships SET revoked_at = $1
            WHERE supporter_account_id = $2 AND sponsored_account_id = $3 AND claim_id IS NOT DISTINCT FROM $4::uuid AND revoked_at IS NULL`,
        [now, await subjectKey(tx, seat.sponsor), await subjectKey(tx, seat.friend), seat.claim_id]);
    }
    await expire(tx, seat.sponsor, now, seat);
}

/** All sources were confirmed unfunded and this exact identity set is locked. */
export async function withdrawSponsor(tx: GatewayQueries, owner: Subjects, now: number): Promise<void> {
    for (const id of [owner.account, owner.discord]) {
        if (!id) continue;
        const key = await subjectKey(tx, id);
        await tx.query(`UPDATE nightly_gateway_v2.sponsorships SET revoked_at = $1
            WHERE supporter_account_id = $2 AND revoked_at IS NULL`, [now, key]);
        await tx.query(`UPDATE nightly_gateway_v2.sponsor_codes SET revoked_at = $1
            WHERE supporter_account_id = $2 AND revoked_at IS NULL`, [now, key]);
        await expire(tx, id, now);
    }
    if (!owner.discord) return;
    await tx.query(`UPDATE nightly_gateway.supporter_grants SET revoked_at = $1, code_retired_at = $1
        WHERE supporter_discord_user_id = $2 AND revoked_at IS NULL`, [now, owner.discord]);
    await tx.query(`UPDATE nightly_gateway.sponsorships SET revoked_at = $1
        WHERE supporter_discord_user_id = $2 AND revoked_at IS NULL`, [now, owner.discord]);
    await tx.query(`UPDATE nightly_gateway.sponsor_sessions ${EXPIRE}
        WHERE supporter_discord_user_id = $2 AND expires_at >= $1`, [now, owner.discord]);
}

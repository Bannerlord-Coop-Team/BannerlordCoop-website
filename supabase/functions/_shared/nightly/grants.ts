import type { GatewayQueries } from "./database.ts";
import { subjectKey, type Subjects } from "./sponsor-pool.ts";

// Record eligible members and resolve the current, non-retired code hash.

/** Records (or refreshes) an eligible member's supporter grant; refresh tokens are no longer stored. */
export async function storeSupporterGrant(queries: GatewayQueries, supporterId: string, now: number): Promise<void> {
    await queries.query(
        `INSERT INTO nightly_gateway.supporter_grants (supporter_discord_user_id, encrypted_refresh_token, token_nonce, updated_at)
         VALUES ($1, NULL, NULL, $2)
         ON CONFLICT (supporter_discord_user_id) DO UPDATE SET
           encrypted_refresh_token = NULL,
           token_nonce = NULL,
           updated_at = excluded.updated_at, revoked_at = NULL`,
        [supporterId, now],
    );
}

/** Both claim protocols consult the same set of current hashes. Ambiguity proves nothing. */
export async function resolveOwner(db: GatewayQueries, hash: string): Promise<string | null> {
    const result = await db.query<{ owner: string }>(
        `SELECT supporter_discord_user_id AS owner FROM nightly_gateway.supporter_grants
          WHERE sponsor_code_hash = $1 AND code_retired_at IS NULL AND revoked_at IS NULL
         UNION ALL
         SELECT coalesce(d.discord_id, c.supporter_account_id::text) FROM nightly_gateway_v2.sponsor_codes c
           LEFT JOIN nightly_gateway_v2.discord_subjects d ON d.subject_id = c.supporter_account_id
          WHERE c.code_hash = $1 AND c.revoked_at IS NULL`, [hash],
    );
    return result.rows.length === 1 ? result.rows[0]!.owner : null;
}

/** After the owner lock, retire all codes held together and issue one replacement in v2. Seats do not move. */
export async function rotateCode(tx: GatewayQueries, owner: Subjects, hash: string, now: number): Promise<void> {
    const discordKey = owner.discord ? await subjectKey(tx, owner.discord) : null;
    await tx.query(
        `UPDATE nightly_gateway_v2.sponsor_codes SET revoked_at = $1
          WHERE supporter_account_id IN ($2, $3) AND revoked_at IS NULL`, [now, owner.account, discordKey],
    );
    await tx.query(
        `UPDATE nightly_gateway.supporter_grants SET code_retired_at = $1
          WHERE supporter_discord_user_id = $2 AND sponsor_code_hash IS NOT NULL AND code_retired_at IS NULL`, [now, owner.discord],
    );
    await tx.query(
        `INSERT INTO nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (supporter_account_id) DO UPDATE SET code_hash = excluded.code_hash, updated_at = excluded.updated_at, revoked_at = NULL`,
        [owner.subject === owner.discord ? discordKey : owner.subject, hash, now],
    );
}

import { firstRow, type GatewayQueries } from "./database.ts";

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

/** Replaces a supporter's sponsor-code hash, so only the newest code redeems. */
export async function replaceSponsorCodeHash(
    queries: GatewayQueries,
    supporterId: string,
    codeHash: string,
    now: number,
): Promise<void> {
    await queries.query(
        "UPDATE nightly_gateway.supporter_grants SET sponsor_code_hash = $1, updated_at = $2, code_retired_at = NULL WHERE supporter_discord_user_id = $3 AND revoked_at IS NULL",
        [codeHash, now, supporterId],
    );
}

/** Returns the supporter whose current sponsor code has this hash, or null when no grant has it. */
export async function findSupporterByCodeHash(queries: GatewayQueries, codeHash: string): Promise<string | null> {
    const grant = firstRow(await queries.query<{ supporter_discord_user_id: string }>(
        "SELECT supporter_discord_user_id FROM nightly_gateway.supporter_grants WHERE sponsor_code_hash = $1 AND code_retired_at IS NULL AND revoked_at IS NULL",
        [codeHash],
    ));
    return grant?.supporter_discord_user_id ?? null;
}

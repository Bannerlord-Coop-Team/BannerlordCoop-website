import type { GatewayQueries } from "../nightly/database.ts";

// The single writer of nightly_gateway_v2.download_sessions: issuing a download session and revoking them.
// External reader: the Worker's authorizeDownload looks sessions up by token_hash (SHA-256 hex of the access
// token) and checks expires_at (epoch seconds), so those two columns are a contract with the Worker.

/** The download session a consumed device session issues. */
export type NewDownloadSession = { tokenHash: string; deviceId: string; accountId: string; sponsorId: string; createdAt: number; expiresAt: number };

/** Records a download session. */
export async function insertDownloadSession(tx: GatewayQueries, session: NewDownloadSession): Promise<void> {
    await tx.query(
        `INSERT INTO nightly_gateway_v2.download_sessions
            (token_hash, device_session_id, account_id, sponsor_account_id, created_at, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [session.tokenHash, session.deviceId, session.accountId, session.sponsorId, session.createdAt, session.expiresAt],
    );
}

/** Ends every download session issued under a sponsor, their own and their friends' alike. */
export async function revokeDownloadsForSponsor(tx: GatewayQueries, sponsorId: string): Promise<void> {
    await tx.query("DELETE FROM nightly_gateway_v2.download_sessions WHERE sponsor_account_id = $1", [sponsorId]);
}

/** Ends only an account's download sessions issued under one sponsor. */
export async function revokeDownloadsUnder(tx: GatewayQueries, issued: { accountId: string; sponsorId: string }): Promise<void> {
    await tx.query(
        "DELETE FROM nightly_gateway_v2.download_sessions WHERE account_id = $1 AND sponsor_account_id = $2",
        [issued.accountId, issued.sponsorId],
    );
}

import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { DOWNLOAD_SESSION_SECONDS } from "../nightly/policy.ts";

// The single owner of nightly_gateway_v2.device_sessions: every query on the table, for the installer's routes (device.ts)
// and the website's (approval.ts, sponsor.ts), so no other module names it.

// Which live devices an account may act on. Every query using these passes $1 = account id and $2 = now.
/** A live device waiting for a sponsor code redeemed by this account. */
const PARKED_FOR_ACCOUNT = "(expires_at >= $2 AND status = 'awaiting-sponsor' AND account_id = $1)";
/** A live device this account may sign in: still pending, or already parked for it. */
const OPEN_TO_ACCOUNT = `((expires_at >= $2 AND status = 'pending') OR ${PARKED_FOR_ACCOUNT})`;
/** A live device this account already got approved, whether or not the installer has collected its token. */
const APPROVED_FOR_ACCOUNT = "(expires_at >= $2 AND status IN ('approved', 'consumed') AND account_id = $1)";

/** Most expired device sessions one new session deletes, so a backlog never slows a sign-in noticeably. */
const PURGE_BATCH_SIZE = 100;

/** A device session an installer starts, holding only the hash of its device secret. */
export type NewDeviceSession = { id: string; secretHash: string; userCode: string; createdAt: number; expiresAt: number };

/** What an installer's poll reads of its own device session. */
export type PolledDevice = { id: string; status: string; sponsor_account_id: string | null; expires_at: number };

/** An account's change to one device, and when it happens. */
export type DeviceChange = { deviceId: string; accountId: string; now: number };

/** Whom a waiting device is approved for: an account and its sponsor (itself when funded). */
export type DeviceApproval = DeviceChange & { sponsorId: string };

/** Records a pending device session. */
export async function insertDeviceSession(queries: GatewayQueries, session: NewDeviceSession): Promise<void> {
    await queries.query(
        `INSERT INTO nightly_gateway_v2.device_sessions (id, device_secret_hash, user_code, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'pending', $4, $5)`,
        [session.id, session.secretHash, session.userCode, session.createdAt, session.expiresAt],
    );
}

/** The device session whose secret has this hash, in any state, or null. */
export async function findDeviceBySecretHash(queries: GatewayQueries, secretHash: string): Promise<PolledDevice | null> {
    return firstRow(await queries.query<PolledDevice>(
        `SELECT id::text AS id, status, sponsor_account_id::text AS sponsor_account_id, expires_at
         FROM nightly_gateway_v2.device_sessions WHERE device_secret_hash = $1`,
        [secretHash],
    ));
}

/** The id of the device a user code names, when this account may still sign it in. */
export async function findOpenDevice(queries: GatewayQueries, userCode: string, accountId: string, now: number): Promise<string | null> {
    const device = firstRow(await queries.query<{ id: string }>(
        `SELECT id::text AS id FROM nightly_gateway_v2.device_sessions WHERE user_code = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, now, userCode],
    ));
    return device?.id ?? null;
}

/** Whether a device session awaits a sponsor code for this account and has not expired. */
export async function isClaimableBy(queries: GatewayQueries, deviceId: string, accountId: string, now: number): Promise<boolean> {
    const parked = await queries.query(
        `SELECT 1 FROM nightly_gateway_v2.device_sessions WHERE id = $3 AND ${PARKED_FOR_ACCOUNT}`,
        [accountId, now, deviceId],
    );
    return firstRow(parked) !== null;
}

/** The sponsor the live device with this user code was already approved under for this account, or null. */
export function findApprovalByUserCode(queries: GatewayQueries, userCode: string, accountId: string, now: number): Promise<string | null> {
    return findApprovalWhere(queries, "user_code = $3", [accountId, now, userCode]);
}

/** The sponsor the live device with this id was already approved under for this account, or null. */
export function findApprovalByDeviceId(queries: GatewayQueries, { deviceId, accountId, now }: DeviceChange): Promise<string | null> {
    return findApprovalWhere(queries, "id = $3", [accountId, now, deviceId]);
}

/** The approving sponsor of the account's live device that meets the condition on $3, or null; a repeated request finds its first try here. */
async function findApprovalWhere(
    queries: GatewayQueries, condition: "user_code = $3" | "id = $3", values: [accountId: string, now: number, device: string],
): Promise<string | null> {
    const approval = firstRow(await queries.query<{ sponsor_account_id: string }>(
        `SELECT sponsor_account_id::text AS sponsor_account_id FROM nightly_gateway_v2.device_sessions
         WHERE ${condition} AND ${APPROVED_FOR_ACCOUNT}`,
        values,
    ));
    return approval?.sponsor_account_id ?? null;
}

/** Binds an open device to the signed-in account to wait for a sponsor code; false when it no longer is open. */
export async function parkAwaitingSponsor(queries: GatewayQueries, { deviceId, accountId, now }: DeviceChange): Promise<boolean> {
    const parked = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'awaiting-sponsor', account_id = $1
         WHERE id = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, now, deviceId],
    );
    return parked.rowCount === 1;
}

/** Declines a device parked for this account; false when it no longer is. */
export async function declineParked(queries: GatewayQueries, { deviceId, accountId, now }: DeviceChange): Promise<boolean> {
    const declined = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'declined' WHERE id = $3 AND ${PARKED_FOR_ACCOUNT}`,
        [accountId, now, deviceId],
    );
    return declined.rowCount === 1;
}

/** Marks a device still open to this account approved; false when it no longer is (expired, or a lost race). */
export async function markApproved(queries: GatewayQueries, { deviceId, accountId, sponsorId, now }: DeviceApproval): Promise<boolean> {
    const approved = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions
         SET status = 'approved', account_id = $1, authorized_at = $2, sponsor_account_id = $4
         WHERE id = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, now, deviceId, sponsorId],
    );
    return approved.rowCount === 1;
}

/** Consumes an approved device and returns whom it was approved for, or null when a concurrent poll already consumed it. */
export async function consumeApproved(tx: GatewayQueries, deviceId: string): Promise<{ accountId: string; sponsorId: string } | null> {
    // The UPDATE row-locks the session until the transaction ends, so a concurrent poll then finds it consumed.
    const device = firstRow(await tx.query<{ account_id: string; sponsor_account_id: string }>(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'consumed'
         WHERE id = $1 AND status = 'approved'
         RETURNING account_id::text AS account_id, sponsor_account_id::text AS sponsor_account_id`,
        [deviceId],
    ));
    if (device === null) return null;
    return { accountId: device.account_id, sponsorId: device.sponsor_account_id };
}

/**
 * Deletes a batch of device sessions that expired more than a download lifetime ago. Their download sessions cascade
 * and have expired too, since a token is only issued before its device session expires.
 */
export async function purgeExpiredDeviceSessions(queries: GatewayQueries, now: number): Promise<void> {
    // ARRAY(...) runs the locking subquery exactly once, so LIMIT bounds the batch.
    await queries.query(
        `DELETE FROM nightly_gateway_v2.device_sessions WHERE id = ANY(ARRAY(
            SELECT id FROM nightly_gateway_v2.device_sessions WHERE expires_at < $1
            ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED
         ))`,
        [now - DOWNLOAD_SESSION_SECONDS, PURGE_BATCH_SIZE],
    );
}

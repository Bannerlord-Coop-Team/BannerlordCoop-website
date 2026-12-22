import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { isDeviceId, parseUserCode, SECRET_TOKEN_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json, readForm } from "../nightly/http.ts";
import { DEVICE_POLL_INTERVAL_SECONDS, DEVICE_SESSION_SECONDS, DOWNLOAD_SESSION_SECONDS } from "../nightly/policy.ts";
import { randomToken, randomUserCode, randomUuid, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { insertDownloadSession } from "./downloads.ts";
import { assertFunded, revokeSponsorIfUnfunded } from "./eligibility.ts";
import { assertFundingKnown } from "./entitlements.ts";
import { findSeatHolder, requireSeat } from "./seats.ts";

// The single owner of nightly_gateway_v2.device_sessions: the installer's device routes, the website's approve and
// decline routes, and the device queries the sponsorship claim needs.

// Which live devices an account may act on. Every query using these passes $1 = account id and $2 = now.
/** A live device waiting for a sponsor code redeemed by this account. */
const PARKED_FOR_ACCOUNT = "(expires_at >= $2 AND status = 'awaiting-sponsor' AND account_id = $1)";
/** A live device this account may sign in: still pending, or already parked for it. */
const OPEN_TO_ACCOUNT = `((expires_at >= $2 AND status = 'pending') OR ${PARKED_FOR_ACCOUNT})`;

/** Most expired device sessions one new session deletes, so a backlog never slows a sign-in noticeably. */
const PURGE_BATCH_SIZE = 100;

/** `POST /v2/device/sessions`: purges old sessions, then starts a pending one; the Worker adds `verification_uri`. */
export async function createDeviceSession(context: V2Context): Promise<Response> {
    const deviceSecret = randomToken(context.random);
    const userCode = randomUserCode(context.random);
    const now = context.now();
    await purgeExpiredDeviceSessions(context.db, now);
    await context.db.query(
        `INSERT INTO nightly_gateway_v2.device_sessions (id, device_secret_hash, user_code, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'pending', $4, $5)`,
        [randomUuid(context.random), await sha256(deviceSecret), userCode, now, now + DEVICE_SESSION_SECONDS],
    );
    return json({ device_code: deviceSecret, user_code: userCode, expires_in: DEVICE_SESSION_SECONDS, interval: DEVICE_POLL_INTERVAL_SECONDS }, 201);
}

/** `POST /v2/device/token`: trades an approved session for a download token once, after re-checking its sponsor. */
export async function pollDeviceSession(context: V2Context, request: Request): Promise<Response> {
    const deviceSecret = (await readForm(request)).get("device_code");
    if (deviceSecret === null || !SECRET_TOKEN_PATTERN.test(deviceSecret)) throw new GatewayError(400, "invalid_request");
    const row = firstRow(await context.db.query<{ id: string; status: string; sponsor_account_id: string | null; expires_at: number }>(
        `SELECT id::text AS id, status, sponsor_account_id::text AS sponsor_account_id, expires_at
         FROM nightly_gateway_v2.device_sessions WHERE device_secret_hash = $1`,
        [await sha256(deviceSecret)],
    ));
    const now = context.now();
    if (row === null || row.expires_at < now) throw new GatewayError(400, "expired_token");
    if (row.status === "pending" || row.status === "awaiting-sponsor") throw new GatewayError(428, "authorization_pending");
    if (row.status === "declined") throw new GatewayError(403, "funding_required");
    if (row.status !== "approved" || row.sponsor_account_id === null) throw new GatewayError(409, "already_used");
    await assertFunded(context, row.sponsor_account_id);
    return issueDownloadToken(context, row.id, now);
}

/** `POST /v2/device/approve`: approves a funded or still-sponsored account, otherwise parks the device for a sponsor code. */
export async function approveDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const userCode = parseUserCode(body.user_code);
    if (userCode === null) throw new GatewayError(400, "invalid_code");
    const deviceId = await findOpenDevice(context.db, userCode, accountId, context.now());
    if (deviceId === null) return repeatApproval(context, userCode, accountId);
    const ownFunding = await context.entitlements.check(accountId);
    if (ownFunding === "funded") return approveUnder(context, { userCode, deviceId, accountId, sponsorId: accountId });
    const holderId = await findSeatHolder(context.db, accountId);
    if (holderId !== null) {
        const stillFunded = await revokeSponsorIfUnfunded(context, holderId);
        if (stillFunded) return approveUnder(context, { userCode, deviceId, accountId, sponsorId: holderId });
    }
    // Only here, because an unreadable own source matters only once no funded sponsor covers the account.
    assertFundingKnown(ownFunding);
    await parkAwaitingSponsor(context.db, { deviceId, accountId, now: context.now() });
    const previousSponsorRevoked = holderId !== null;
    return json({ outcome: "needs-sponsor", device_id: deviceId, previous_sponsor_revoked: previousSponsorRevoked });
}

/** Approves an open device under a sponsor; when it closed meanwhile, a double click may have approved it already. */
async function approveUnder(
    context: V2Context,
    { userCode, ...approval }: { userCode: string; deviceId: string; accountId: string; sponsorId: string },
): Promise<Response> {
    const approved = await markApproved(context.db, { ...approval, now: context.now() });
    if (!approved) return repeatApproval(context, userCode, approval.accountId);
    return approvalOutcome(approval);
}

/** Answers a repeated approve (lost reply, double click) with its original outcome; without one it is `400 expired`. */
async function repeatApproval(context: V2Context, userCode: string, accountId: string): Promise<Response> {
    const approval = firstRow(await context.db.query<{ sponsor_account_id: string }>(
        `SELECT sponsor_account_id::text AS sponsor_account_id FROM nightly_gateway_v2.device_sessions
         WHERE user_code = $1 AND account_id = $2 AND status IN ('approved', 'consumed') AND expires_at >= $3`,
        [userCode, accountId, context.now()],
    ));
    if (approval === null) throw new GatewayError(400, "expired");
    return approvalOutcome({ accountId, sponsorId: approval.sponsor_account_id });
}

/** The reply to an approved account: it is its own sponsor, or another account's seat covers it. */
function approvalOutcome({ accountId, sponsorId }: { accountId: string; sponsorId: string }): Response {
    return json({ outcome: sponsorId === accountId ? "approved" : "sponsored-approved" });
}

/** `POST /v2/device/decline`: the account has no sponsor code, so the installer's next poll is `403 funding_required`. */
export async function declineDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = body.device_id;
    if (!isDeviceId(deviceId)) throw new GatewayError(400, "invalid_request");
    const declined = await context.db.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'declined' WHERE id = $3 AND ${PARKED_FOR_ACCOUNT}`,
        [accountId, context.now(), deviceId],
    );
    if (declined.rowCount !== 1) throw new GatewayError(400, "expired");
    return json({ outcome: "declined" });
}

/** Whether a device session awaits a sponsor code for this account and has not expired. */
export async function isClaimableBy(queries: GatewayQueries, deviceId: string, accountId: string, now: number): Promise<boolean> {
    const parked = await queries.query(
        `SELECT 1 FROM nightly_gateway_v2.device_sessions WHERE id = $3 AND ${PARKED_FOR_ACCOUNT}`,
        [accountId, now, deviceId],
    );
    return firstRow(parked) !== null;
}

/** Whom a waiting device is approved for: an account and its sponsor (itself when funded). */
type DeviceApproval = { deviceId: string; accountId: string; sponsorId: string; now: number };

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

/** The id of the device a user code names, when this account may still sign it in. */
async function findOpenDevice(queries: GatewayQueries, userCode: string, accountId: string, now: number): Promise<string | null> {
    const device = firstRow(await queries.query<{ id: string }>(
        `SELECT id::text AS id FROM nightly_gateway_v2.device_sessions WHERE user_code = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, now, userCode],
    ));
    return device?.id ?? null;
}

/** Binds a pending device to the signed-in account to wait for a sponsor code; a lost race is `400 expired`. */
async function parkAwaitingSponsor(
    queries: GatewayQueries,
    { deviceId, accountId, now }: { deviceId: string; accountId: string; now: number },
): Promise<void> {
    const parked = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'awaiting-sponsor', account_id = $1
         WHERE id = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, now, deviceId],
    );
    if (parked.rowCount !== 1) throw new GatewayError(400, "expired");
}

/**
 * Deletes a batch of device sessions that expired more than a download lifetime ago. Their download sessions cascade
 * and have expired too, since a token is only issued before its device session expires.
 */
async function purgeExpiredDeviceSessions(queries: GatewayQueries, now: number): Promise<void> {
    // ARRAY(...) runs the locking subquery exactly once, so LIMIT bounds the batch.
    await queries.query(
        `DELETE FROM nightly_gateway_v2.device_sessions WHERE id = ANY(ARRAY(
            SELECT id FROM nightly_gateway_v2.device_sessions WHERE expires_at < $1
            ORDER BY expires_at LIMIT $2 FOR UPDATE SKIP LOCKED
         ))`,
        [now - DOWNLOAD_SESSION_SECONDS, PURGE_BATCH_SIZE],
    );
}

/**
 * Consumes the approved session and inserts its download session in one transaction. The consuming UPDATE row-locks
 * the session, so a concurrent poll finds it consumed (`409 already_used`); a removed seat rolls it all back.
 */
async function issueDownloadToken(context: V2Context, deviceId: string, now: number): Promise<Response> {
    const accessToken = randomToken(context.random);
    const tokenHash = await sha256(accessToken);
    await context.db.transaction(async (tx) => {
        const device = firstRow(await tx.query<{ account_id: string; sponsor_account_id: string }>(
            `UPDATE nightly_gateway_v2.device_sessions SET status = 'consumed'
             WHERE id = $1 AND status = 'approved'
             RETURNING account_id::text AS account_id, sponsor_account_id::text AS sponsor_account_id`,
            [deviceId],
        ));
        if (device === null) throw new GatewayError(409, "already_used");
        const seat = { accountId: device.account_id, sponsorId: device.sponsor_account_id };
        if (seat.sponsorId !== seat.accountId) await requireSeat(tx, seat);
        await insertDownloadSession(tx, { tokenHash, deviceId, ...seat, createdAt: now, expiresAt: now + DOWNLOAD_SESSION_SECONDS });
    });
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: DOWNLOAD_SESSION_SECONDS });
}

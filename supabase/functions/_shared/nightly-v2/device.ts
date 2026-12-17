import { firstRow, type GatewayQueries, isUniqueViolation } from "../nightly/database.ts";
import { DEVICE_ID_PATTERN, normalizeUserCode, SECRET_TOKEN_PATTERN, USER_CODE_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json, readForm } from "../nightly/http.ts";
import { DEVICE_POLL_INTERVAL_SECONDS, DEVICE_SESSION_SECONDS, DOWNLOAD_SESSION_SECONDS } from "../nightly/policy.ts";
import { randomToken, randomUserCode, randomUuid, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { findSeatHolder, insertDownloadSession, sponsorStillQualifies } from "./seats.ts";

// The single owner of nightly_gateway_v2.device_sessions: the installer's device routes, the website's approve and
// decline routes, and the device queries the sponsorship claim needs.

/** The device_sessions columns these routes read. */
type DeviceRow = { id: string; status: string; account_id: string | null; sponsor_account_id: string | null; expires_at: number };

const DEVICE_COLUMNS = "id::text AS id, status, account_id::text AS account_id, sponsor_account_id::text AS sponsor_account_id, expires_at";

/** `POST /v2/device/sessions`: starts a pending device session; the Worker adds `verification_uri`. */
export async function createDeviceSession(context: V2Context): Promise<Response> {
    const deviceSecret = randomToken(context.random);
    const userCode = randomUserCode(context.random);
    const now = context.now();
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
    const row = firstRow(await context.db.query<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM nightly_gateway_v2.device_sessions WHERE device_secret_hash = $1`,
        [await sha256(deviceSecret)],
    ));
    const now = context.now();
    if (row === null || row.expires_at < now) throw new GatewayError(400, "expired_token");
    if (row.status === "pending" || row.status === "awaiting-sponsor") throw new GatewayError(428, "authorization_pending");
    if (row.status === "declined") throw new GatewayError(403, "funding_required");
    if (row.status !== "approved" || row.sponsor_account_id === null) throw new GatewayError(409, "already_used");
    if (!(await sponsorStillQualifies(context, row.sponsor_account_id))) throw new GatewayError(403, "funding_required");
    return issueDownloadToken(context, row.id, now);
}

/** `POST /v2/device/approve`: approves a funded or still-sponsored account, otherwise parks the device for a sponsor code. */
export async function approveDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const userCode = typeof body.user_code === "string" ? normalizeUserCode(body.user_code) : "";
    if (!USER_CODE_PATTERN.test(userCode)) throw new GatewayError(400, "invalid_code");
    const device = await findApprovableDevice(context.db, userCode, accountId, context.now());
    if (device === null) throw new GatewayError(400, "expired");
    if (await context.entitlements.qualifies(accountId)) {
        await markApproved(context.db, device.id, accountId, accountId, context.now());
        return json({ outcome: "approved" });
    }
    const holderId = await findSeatHolder(context.db, accountId);
    const holderQualifies = holderId !== null && await sponsorStillQualifies(context, holderId);
    if (holderQualifies) {
        await markApproved(context.db, device.id, accountId, holderId, context.now());
        return json({ outcome: "sponsored-approved" });
    }
    await parkAwaitingSponsor(context.db, device.id, accountId);
    return json({ outcome: "needs-sponsor", device_id: device.id, previous_sponsor_revoked: holderId !== null });
}

/** `POST /v2/device/decline`: the account has no sponsor code, so the installer's next poll is `403 funding_required`. */
export async function declineDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = body.device_id;
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) throw new GatewayError(400, "invalid_request");
    const declined = await context.db.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'declined'
         WHERE id = $1 AND account_id = $2 AND status = 'awaiting-sponsor' AND expires_at >= $3`,
        [deviceId, accountId, context.now()],
    );
    if (declined.rowCount !== 1) throw new GatewayError(400, "expired");
    return json({ outcome: "declined" });
}

/** Whether a device session awaits a sponsor code for this account and has not expired. */
export async function isClaimableBy(queries: GatewayQueries, deviceId: string, accountId: string, now: number): Promise<boolean> {
    const device = firstRow(await queries.query<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM nightly_gateway_v2.device_sessions WHERE id = $1`,
        [deviceId],
    ));
    return device !== null && device.status === "awaiting-sponsor" && device.account_id === accountId && device.expires_at >= now;
}

/** Marks a waiting device approved for an account under a sponsor (itself when funded); a lost race is `400 expired`. */
export async function markApproved(queries: GatewayQueries, deviceId: string, accountId: string, sponsorId: string, now: number): Promise<void> {
    const approved = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions
         SET status = 'approved', account_id = $1, sponsor_account_id = $2, authorized_at = $3
         WHERE id = $4 AND status IN ('pending', 'awaiting-sponsor') AND expires_at >= $3`,
        [accountId, sponsorId, now, deviceId],
    );
    if (approved.rowCount !== 1) throw new GatewayError(400, "expired");
}

/** The live device a user code names, when it is still pending or already waits for this same account. */
async function findApprovableDevice(queries: GatewayQueries, userCode: string, accountId: string, now: number): Promise<DeviceRow | null> {
    const device = firstRow(await queries.query<DeviceRow>(
        `SELECT ${DEVICE_COLUMNS} FROM nightly_gateway_v2.device_sessions WHERE user_code = $1`,
        [userCode],
    ));
    if (device === null || device.expires_at < now) return null;
    if (device.status === "pending") return device;
    return device.status === "awaiting-sponsor" && device.account_id === accountId ? device : null;
}

/** Binds the device to the signed-in account and waits for a sponsor code. */
async function parkAwaitingSponsor(queries: GatewayQueries, deviceId: string, accountId: string): Promise<void> {
    await queries.query(
        "UPDATE nightly_gateway_v2.device_sessions SET status = 'awaiting-sponsor', account_id = $1 WHERE id = $2",
        [accountId, deviceId],
    );
}

/**
 * Consumes the approved session and inserts its download session in one transaction. The consuming UPDATE row-locks
 * the session, so a concurrent poll finds it consumed; either loss is `409 already_used`.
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
        await insertDownloadSession(tx, {
            tokenHash, deviceId, accountId: device.account_id, sponsorId: device.sponsor_account_id,
            createdAt: now, expiresAt: now + DOWNLOAD_SESSION_SECONDS,
        });
    }).catch(rethrowUniqueViolationAsAlreadyUsed);
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: DOWNLOAD_SESSION_SECONDS });
}

/** A download session already issued for this device is the same `409 already_used`. */
function rethrowUniqueViolationAsAlreadyUsed(error: unknown): never {
    if (isUniqueViolation(error)) throw new GatewayError(409, "already_used");
    throw error;
}

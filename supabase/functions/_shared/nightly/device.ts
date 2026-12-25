import { pollWebsiteSession } from "../nightly-v2/device.ts";
import type { GatewayContext } from "./context.ts";
import { firstRow, type GatewayQueries, isUniqueViolation } from "./database.ts";
import { checkApproval, issueUnderProof } from "../nightly-v2/seats.ts";
import { type CheckedSeat, requireProof } from "./eligibility.ts";
import { isDiscordSnowflake, SECRET_TOKEN_PATTERN } from "./formats.ts";
import { GatewayError, json, readForm } from "./http.ts";
import {
    DEVICE_POLL_INTERVAL_SECONDS,
    DEVICE_SESSION_SECONDS,
    DOWNLOAD_SESSION_SECONDS,
} from "./policy.ts";
import { randomToken, randomUserCode, randomUuid, sha256 } from "./tokens.ts";

// The single owner of nightly_gateway.device_sessions: the installer's device routes plus the device-session
// queries the OAuth and sponsorship flows need, so no other module names the table or its statuses.

/** The device_sessions columns these routes read; the narrower row types below are projections of it. */
type DeviceSessionRow = {
    id: string;
    status: string;
    discord_user_id: string | null;
    sponsor_discord_user_id: string | null;
    expires_at: number;
};

/** Whether a device-session status still waits for a sign-in or a sponsor. */
function isAwaitingAuthorization(status: string): boolean {
    return status === "pending" || status === "awaiting-sponsor";
}

type AuthorizableDevice = Pick<DeviceSessionRow, "id" | "status" | "expires_at">;

/** Whether an OAuth-bound device session exists, is unexpired, and still waits to be authorized. */
function isAuthorizableDevice(device: AuthorizableDevice | null, now: number): device is AuthorizableDevice {
    return device !== null && device.expires_at >= now && isAwaitingAuthorization(device.status);
}

type ClaimableDevice = Pick<DeviceSessionRow, "discord_user_id" | "status" | "expires_at">;

/** Whether a device session exists, is unexpired, awaits a sponsor, and is bound to a signed-in Discord user. */
function isClaimableDevice(
    device: ClaimableDevice | null,
    now: number,
): device is ClaimableDevice & { discord_user_id: string } {
    return device !== null && device.status === "awaiting-sponsor" && device.expires_at >= now
        && isDiscordSnowflake(device.discord_user_id);
}

/** `POST /v1/device/sessions`: starts a pending device session lasting `DEVICE_SESSION_SECONDS`; the Worker adds `verification_uri`. */
export async function createDeviceSession(context: GatewayContext): Promise<Response> {
    const id = randomUuid(context.random);
    const deviceSecret = randomToken(context.random);
    const userCode = randomUserCode(context.random);
    const now = context.now();
    await context.db.query(
        `INSERT INTO nightly_gateway.device_sessions (id, device_secret_hash, user_code, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'pending', $4, $5)`,
        [id, await sha256(deviceSecret), userCode, now, now + DEVICE_SESSION_SECONDS],
    );
    return json({
        device_code: deviceSecret,
        user_code: userCode,
        expires_in: DEVICE_SESSION_SECONDS,
        interval: DEVICE_POLL_INTERVAL_SECONDS,
    }, 201);
}

/** `POST /v1/device/token`: trades an approved device session for a download token lasting `DOWNLOAD_SESSION_SECONDS`, exactly once. */
export async function pollDeviceSession(context: GatewayContext, request: Request): Promise<Response> {
    const deviceSecret = (await readForm(request)).get("device_code");
    if (typeof deviceSecret !== "string" || !SECRET_TOKEN_PATTERN.test(deviceSecret)) {
        throw new GatewayError(400, "invalid_request");
    }
    const now = context.now();
    const hash = await sha256(deviceSecret);
    const row = firstRow(await context.db.query<DeviceSessionRow>(
        `SELECT id, status, discord_user_id, sponsor_discord_user_id, expires_at
         FROM nightly_gateway.device_sessions WHERE device_secret_hash = $1`,
        [hash],
    ));
    // A known v1 row is authoritative even if denied, expired or already consumed.
    if (row === null) return pollWebsiteSession(context, hash);
    if (row.expires_at < now) throw new GatewayError(400, "expired_token");
    if (isAwaitingAuthorization(row.status)) throw new GatewayError(428, "authorization_pending");
    if (row.status !== "approved" || !isDiscordSnowflake(row.discord_user_id)) throw new GatewayError(403, "access_denied");
    const checked = await checkApproval(context, row.id, row.discord_user_id, row.sponsor_discord_user_id);
    return issueDownloadToken(context, row.id, checked);
}

/** Returns the ID of the live, not yet authorized device session a typed user code names, or null. */
export async function findLiveDeviceByUserCode(
    queries: GatewayQueries,
    userCode: string,
    now: number,
): Promise<string | null> {
    const device = firstRow(await queries.query<AuthorizableDevice>(
        "SELECT id, status, expires_at FROM nightly_gateway.device_sessions WHERE user_code = $1",
        [userCode],
    ));
    if (!isAuthorizableDevice(device, now)) return null;
    return device.id;
}

/** Binds an OAuth state hash to a device session, replacing any earlier one. */
export async function bindDeviceOAuthState(queries: GatewayQueries, deviceId: string, stateHash: string): Promise<void> {
    await queries.query("UPDATE nightly_gateway.device_sessions SET oauth_state_hash = $1 WHERE id = $2", [
        stateHash,
        deviceId,
    ]);
}

/**
 * Uses up a device OAuth state, so it completes at most once, and returns the ID of the device session it was bound to
 * while that session can still be authorized, or null.
 */
export async function consumeDeviceOAuthState(
    queries: GatewayQueries,
    stateHash: string,
    now: number,
): Promise<string | null> {
    const device = firstRow(await queries.query<AuthorizableDevice>(
        `UPDATE nightly_gateway.device_sessions SET oauth_state_hash = NULL
         WHERE oauth_state_hash = $1
         RETURNING id, status, expires_at`,
        [stateHash],
    ));
    if (!isAuthorizableDevice(device, now)) return null;
    return device.id;
}

/** Records the signed-in Discord user on a device session and parks it until a sponsor code is redeemed. */
export async function parkAwaitingSponsor(queries: GatewayQueries, deviceId: string, userId: string): Promise<void> {
    const result = await queries.query(
        "UPDATE nightly_gateway.device_sessions SET status = 'awaiting-sponsor', discord_user_id = $1 WHERE id = $2 AND status IN ('pending', 'awaiting-sponsor')",
        [userId, deviceId],
    );
    if (!result.rowCount) throw new GatewayError(400, "expired");
}

/** Returns the Discord user a device session waits to have sponsored, or null when it cannot be claimed. */
export async function findClaimableDevice(
    queries: GatewayQueries,
    deviceId: string,
    now: number,
): Promise<{ userId: string } | null> {
    const device = firstRow(await queries.query<ClaimableDevice>(
        "SELECT discord_user_id, status, expires_at FROM nightly_gateway.device_sessions WHERE id = $1",
        [deviceId],
    ));
    if (!isClaimableDevice(device, now)) return null;
    return { userId: device.discord_user_id };
}

/** Marks a device session approved for a user under the given sponsor (themselves for direct members). */
export async function approveDevice(
    queries: GatewayQueries,
    deviceId: string,
    userId: string,
    sponsorId: string | null,
    now: number,
): Promise<void> {
    const result = await queries.query(
        `UPDATE nightly_gateway.device_sessions
         SET status = 'approved', discord_user_id = $1, sponsor_discord_user_id = $2, authorized_at = $3
         WHERE id = $4 AND status IN ('pending', 'awaiting-sponsor') AND expires_at >= $3`,
        [userId, sponsorId, now, deviceId],
    );
    if (!result.rowCount) throw new GatewayError(400, "expired");
}

/** Check the same right under lock, then consume and issue in one transaction. */
async function issueDownloadToken(context: GatewayContext, deviceId: string, checked: CheckedSeat): Promise<Response> {
    const accessToken = randomToken(context.random);
    const tokenHash = await sha256(accessToken);
    await context.db.transaction(async (tx) => {
        await requireProof(tx, checked);
        const now = context.now();
        const used = await tx.query(
            `UPDATE nightly_gateway.device_sessions SET status = 'consumed'
              WHERE id = $1 AND status = 'approved' AND discord_user_id = $2 AND expires_at >= $3`,
            [deviceId, checked.member.subject, now],
        );
        if (!used.rowCount) throw new GatewayError(409, "already_used");
        await issueUnderProof(tx, checked, deviceId, tokenHash, now, now + DOWNLOAD_SESSION_SECONDS);
    }).catch(rethrowUniqueViolationAsAlreadyUsed);
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: DOWNLOAD_SESSION_SECONDS });
}

/** A download session already issued for this device (unique device_session_id) is the same `409 already_used`. */
function rethrowUniqueViolationAsAlreadyUsed(error: unknown): never {
    if (isUniqueViolation(error)) throw new GatewayError(409, "already_used");
    throw error;
}

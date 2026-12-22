import { SECRET_TOKEN_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json, readForm } from "../nightly/http.ts";
import { DEVICE_POLL_INTERVAL_SECONDS, DEVICE_SESSION_SECONDS, DOWNLOAD_SESSION_SECONDS } from "../nightly/policy.ts";
import { randomToken, randomUserCode, randomUuid, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { consumeApproved, findDeviceBySecretHash, insertDeviceSession, purgeExpiredDeviceSessions } from "./device-sessions.ts";
import { insertDownloadSession } from "./downloads.ts";
import { assertFunded } from "./eligibility.ts";
import { requireSeat } from "./seats.ts";

// The installer's v2 device routes: starting a session, and polling it until its download token is issued.

/** `POST /v2/device/sessions`: purges old sessions, then starts a pending one; the Worker adds `verification_uri`. */
export async function createDeviceSession(context: V2Context): Promise<Response> {
    const deviceSecret = randomToken(context.random);
    const userCode = randomUserCode(context.random);
    const now = context.now();
    await purgeExpiredDeviceSessions(context.db, now);
    await insertDeviceSession(context.db, {
        id: randomUuid(context.random), secretHash: await sha256(deviceSecret), userCode, createdAt: now, expiresAt: now + DEVICE_SESSION_SECONDS,
    });
    return json({ device_code: deviceSecret, user_code: userCode, expires_in: DEVICE_SESSION_SECONDS, interval: DEVICE_POLL_INTERVAL_SECONDS }, 201);
}

/** `POST /v2/device/token`: trades an approved session for a download token once, after re-checking its sponsor. */
export async function pollDeviceSession(context: V2Context, request: Request): Promise<Response> {
    const deviceSecret = (await readForm(request)).get("device_code");
    if (deviceSecret === null || !SECRET_TOKEN_PATTERN.test(deviceSecret)) throw new GatewayError(400, "invalid_request");
    const device = await findDeviceBySecretHash(context.db, await sha256(deviceSecret));
    const now = context.now();
    if (device === null || device.expires_at < now) throw new GatewayError(400, "expired_token");
    if (device.status === "pending" || device.status === "awaiting-sponsor") throw new GatewayError(428, "authorization_pending");
    if (device.status === "declined") throw new GatewayError(403, "funding_required");
    if (device.status !== "approved" || device.sponsor_account_id === null) throw new GatewayError(409, "already_used");
    await assertFunded(context, device.sponsor_account_id);
    return issueDownloadToken(context, device.id, now);
}

/**
 * Consumes the approved session and inserts its download session in one transaction. A session another poll consumed
 * first is `409 already_used`; a removed seat rolls it all back.
 */
async function issueDownloadToken(context: V2Context, deviceId: string, now: number): Promise<Response> {
    const accessToken = randomToken(context.random);
    const tokenHash = await sha256(accessToken);
    await context.db.transaction(async (tx) => {
        const seat = await consumeApproved(tx, deviceId);
        if (seat === null) throw new GatewayError(409, "already_used");
        if (seat.sponsorId !== seat.accountId) await requireSeat(tx, seat);
        await insertDownloadSession(tx, { tokenHash, deviceId, ...seat, createdAt: now, expiresAt: now + DOWNLOAD_SESSION_SECONDS });
    });
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: DOWNLOAD_SESSION_SECONDS });
}

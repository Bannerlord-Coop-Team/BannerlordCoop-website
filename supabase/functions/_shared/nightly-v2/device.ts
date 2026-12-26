import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { DEVICE_ID_PATTERN, normalizeUserCode, SECRET_TOKEN_PATTERN, USER_CODE_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json, readForm } from "../nightly/http.ts";
import { DEVICE_POLL_INTERVAL_SECONDS, DEVICE_SESSION_SECONDS, DOWNLOAD_SESSION_SECONDS } from "../nightly/policy.ts";
import { randomToken, randomUserCode, randomUuid, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { type CheckedSeat, existingSeat, fundingFor, requireProof } from "../nightly/eligibility.ts";
import { recordProof, subjectKey, subjects } from "../nightly/sponsor-pool.ts";
import { type Approval, checkApproval, directProof, issueUnderProof } from "./seats.ts";

// Device sessions: the installer starts and polls one, and a signed-in website account approves or declines it.

/** The live devices account $1 may sign in at time $2: still pending, or already waiting for its sponsor code. */
const OPEN_TO_ACCOUNT = "expires_at >= $2 AND (status = 'pending' OR (status = 'awaiting-sponsor' AND account_id = $1))";

/** A live device as one account sees it; `sponsorId` is set once that account got it approved. */
export type Device = { id: string; status: string; sponsorId: string | null };

/** `POST /v2/device/sessions`: starts a pending session; the Worker adds `verification_uri`. */
export async function createDeviceSession(context: V2Context): Promise<Response> {
    const deviceSecret = randomToken(context.random);
    const userCode = randomUserCode(context.random);
    const now = context.now();
    // Purges sessions whose download token has expired too. ARRAY(...) runs the subquery once, so LIMIT bounds the batch.
    await context.db.query(
        `DELETE FROM nightly_gateway_v2.device_sessions WHERE id = ANY(ARRAY(
            SELECT id FROM nightly_gateway_v2.device_sessions WHERE expires_at < $1
            ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
         ))`,
        [now - DOWNLOAD_SESSION_SECONDS],
    );
    await context.db.query(
        `INSERT INTO nightly_gateway_v2.device_sessions (id, device_secret_hash, user_code, status, created_at, expires_at)
         VALUES ($1, $2, $3, 'pending', $4, $5)`,
        [randomUuid(context.random), await sha256(deviceSecret), userCode, now, now + DEVICE_SESSION_SECONDS],
    );
    return json({ device_code: deviceSecret, user_code: userCode, expires_in: DEVICE_SESSION_SECONDS, interval: DEVICE_POLL_INTERVAL_SECONDS }, 201);
}

/** `POST /v2/device/token`: trades an approved session for one download token, after re-checking its sponsor. */
export async function pollDeviceSession(context: V2Context, request: Request): Promise<Response> {
    const deviceSecret = (await readForm(request)).get("device_code") ?? "";
    if (!SECRET_TOKEN_PATTERN.test(deviceSecret)) throw new GatewayError(400, "invalid_request");
    return pollWebsiteSession(context, await sha256(deviceSecret));
}

/** A saved installer may still send its website session to the older token endpoint. */
export async function pollWebsiteSession(context: V2Context, secretHash: string): Promise<Response> {
    const device = firstRow(await context.db.query<{ id: string; status: string; actor: string; sponsor_id: string; expires_at: number }>(
        `SELECT id::text AS id, status, account_id AS actor, sponsor_account_id::text AS sponsor_id, expires_at
         FROM nightly_gateway_v2.device_sessions WHERE device_secret_hash = $1`,
        [secretHash],
    ));
    const now = context.now();
    if (device === null || device.expires_at < now) throw new GatewayError(400, "expired_token");
    if (device.status === "pending" || device.status === "awaiting-sponsor") throw new GatewayError(428, "authorization_pending");
    if (device.status === "declined") throw new GatewayError(403, "funding_required");
    if (device.status === "consumed") throw new GatewayError(409, "already_used");
    const checked = await checkApproval(context, device.id, device.actor, device.sponsor_id);
    const accessToken = randomToken(context.random);
    const hash = await sha256(accessToken);
    await context.db.transaction(async (tx) => {
        await requireProof(tx, checked);
        const issued = context.now();
        const result = await tx.query(
            `UPDATE nightly_gateway_v2.device_sessions SET status = 'consumed'
              WHERE id = $1 AND status = 'approved' AND account_id = $2 AND expires_at >= $3`,
            [device.id, device.actor, issued],
        );
        if (!result.rowCount) throw new GatewayError(409, "already_used");
        await issueUnderProof(tx, checked, device.id, hash, issued, issued + DOWNLOAD_SESSION_SECONDS);
    });
    return json({ access_token: accessToken, token_type: "Bearer", expires_in: DOWNLOAD_SESSION_SECONDS });
}

/** `POST /v2/device/approve`: approves a funded or still-sponsored account, otherwise parks the device for a sponsor code. */
export async function approveDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const userCode = normalizeUserCode(String(body.user_code));
    if (!USER_CODE_PATTERN.test(userCode)) throw new GatewayError(400, "invalid_code");
    const device = await findDevice(context, "user_code", userCode, accountId);
    if (device === null) throw new GatewayError(400, "expired");
    if (device.sponsorId !== null) return approvedUnder(device.sponsorId, accountId);
    const member = await subjects(context.db, accountId);
    const funding = await fundingFor(context, member);
    if (funding === "funded") return approveUnder(context, device.id, { owner: member, member, proof: directProof(accountId) });
    const { checked, revoked } = await existingSeat(context, member);
    if (checked) return approveUnder(context, device.id, checked);
    // Checked only now, because a funded sponsor covers an account whose own funding can't be read.
    if (funding === "unavailable") throw new GatewayError(503, "entitlement_unavailable");
    const parked = await context.db.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'awaiting-sponsor', account_id = $1 WHERE id = $3 AND ${OPEN_TO_ACCOUNT}`,
        [accountId, context.now(), device.id],
    );
    if (parked.rowCount === 0) throw new GatewayError(400, "expired");
    return json({ outcome: "needs-sponsor", device_id: device.id, previous_sponsor_revoked: revoked });
}

/** `POST /v2/device/decline`: the account has no sponsor code, so the installer's next poll is `403 funding_required`. */
export async function declineDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const declined = await context.db.query(
        `UPDATE nightly_gateway_v2.device_sessions SET status = 'declined'
         WHERE id = $3 AND status = 'awaiting-sponsor' AND ${OPEN_TO_ACCOUNT}`,
        [accountId, context.now(), requireUuid(body.device_id)],
    );
    if (declined.rowCount === 0) throw new GatewayError(400, "expired");
    return json({ outcome: "declined" });
}

/** Finds a live, undeclined device that is still pending or belongs to this account. */
export async function findDevice(context: V2Context, key: "id" | "user_code", value: string, accountId: string): Promise<Device | null> {
    return firstRow(await context.db.query<Device>(
        `SELECT id::text AS id, status, sponsor_account_id::text AS "sponsorId" FROM nightly_gateway_v2.device_sessions
         WHERE ${key} = $1 AND expires_at >= $2 AND status <> 'declined' AND (status = 'pending' OR account_id = $3)`,
        [value, context.now(), accountId],
    ));
}

/** Marks a device approved if it is still open to this account; false when it expired or another request was faster. */
export async function markApproved(queries: GatewayQueries, deviceId: string, seat: Approval, now: number): Promise<boolean> {
    const approved = await queries.query(
        `UPDATE nightly_gateway_v2.device_sessions
         SET status = 'approved', account_id = $1, authorized_at = $2, sponsor_account_id = $4
         WHERE id = $3 AND ${OPEN_TO_ACCOUNT}`,
        [seat.accountId, now, deviceId, seat.sponsorId],
    );
    return approved.rowCount === 1;
}

/** The website body field as a device or account id; anything else is `400 invalid_request`. */
export function requireUuid(value: unknown): string {
    if (typeof value !== "string" || !DEVICE_ID_PATTERN.test(value)) throw new GatewayError(400, "invalid_request");
    return value;
}

/** Approves a device under a sponsor, or repeats the outcome when a double click has just approved it. */
async function approveUnder(context: V2Context, deviceId: string, checked: CheckedSeat): Promise<Response> {
    const accountId = checked.member.subject;
    const result = await context.db.transaction(async (tx) => {
        await requireProof(tx, checked);
        const sponsorId = await subjectKey(tx, checked.proof.sponsor);
        if (!await markApproved(tx, deviceId, { accountId, sponsorId }, context.now())) return null;
        await recordProof(tx, deviceId, checked.proof);
        return sponsorId;
    });
    const owner = result ?? (await findDevice(context, "id", deviceId, accountId))?.sponsorId;
    if (!owner) throw new GatewayError(400, "expired");
    return approvedUnder(owner, accountId);
}

/** The reply to an approved account: a funded one is its own sponsor. */
function approvedUnder(sponsorId: string, accountId: string): Response {
    return json({ outcome: sponsorId === accountId ? "approved" : "sponsored-approved" });
}

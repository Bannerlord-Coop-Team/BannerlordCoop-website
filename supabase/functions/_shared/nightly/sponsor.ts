import type { GatewayContext } from "./context.ts";
import { approveDevice, findClaimableDevice } from "./device.ts";
import { DEVICE_ID_PATTERN, isDiscordSnowflake, MAXIMUM_SPONSOR_CODE_LENGTH } from "./formats.ts";
import { claimSeat } from "./claims.ts";
import { GatewayError, json } from "./http.ts";

/** A well-formed `/sponsorship/claim` body: a device session ID and a plausibly sized sponsor code. */
type ClaimRequest = { device_id: string; sponsor_code: string };

/** Whether a website body is a well-formed sponsorship claim. */
function isValidClaimRequest(body: Record<string, unknown>): body is Record<string, unknown> & ClaimRequest {
    const { device_id: deviceId, sponsor_code: sponsorCode } = body;
    return typeof deviceId === "string" && DEVICE_ID_PATTERN.test(deviceId)
        && typeof sponsorCode === "string" && sponsorCode.length <= MAXIMUM_SPONSOR_CODE_LENGTH;
}

/**
 * `POST /sponsorship/claim`: spends a sponsor's seat on an awaiting device's Discord account and approves it. The
 * Discord eligibility checks run first; the seat change and the approval then commit together or not at all.
 */
export async function claimSponsorship(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    if (!isValidClaimRequest(body)) throw new GatewayError(400, "invalid_request");
    const device = await findClaimableDevice(context.db, body.device_id, context.now());
    if (device === null) throw new GatewayError(400, "expired");
    await claimSeat(context, body.device_id, device.userId, body.sponsor_code, async (tx, proof, now) => {
        const waiting = await tx.query(
            `SELECT 1 FROM nightly_gateway.device_sessions WHERE id = $1 AND discord_user_id = $2
              AND status = 'awaiting-sponsor' AND expires_at >= $3 FOR UPDATE`, [body.device_id, device.userId, now],
        );
        if (!waiting.rows.length) throw new GatewayError(400, "expired");
        await approveDevice(tx, body.device_id, device.userId, isDiscordSnowflake(proof.sponsor) ? proof.sponsor : null, now);
    });
    return json({ outcome: "sponsored-approved" });
}

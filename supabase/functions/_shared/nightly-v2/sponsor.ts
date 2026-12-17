import { DEVICE_ID_PATTERN, MAXIMUM_SPONSOR_CODE_LENGTH, normalizeSponsorCode, SPONSOR_CODE_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { isClaimableBy, markApproved } from "./device.ts";
import { assertFunded, findSeatHolder, findSponsorByCodeHash, listSeats, removeSeat, replaceSponsorCode, sponsorStillQualifies, takeSeat } from "./seats.ts";

// The website's v2 sponsorship routes: redeeming a sponsor code for an awaiting device, and the funded sponsor's portal.

const ACCOUNT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/**
 * `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the signed-in account and approves its awaiting device.
 * A seat under another sponsor who is still funded is `409 already_sponsored`; one under a lapsed sponsor moves.
 */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const { device_id: deviceId, sponsor_code: sponsorCode } = body;
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) throw new GatewayError(400, "invalid_request");
    if (typeof sponsorCode !== "string" || sponsorCode.length > MAXIMUM_SPONSOR_CODE_LENGTH) throw new GatewayError(400, "invalid_request");
    if (!(await isClaimableBy(context.db, deviceId, accountId, context.now()))) throw new GatewayError(400, "expired");
    const sponsorId = await fundedSponsorForCode(context, sponsorCode, accountId);
    const holderId = await findSeatHolder(context.db, accountId);
    if (holderId !== null && holderId !== sponsorId && await sponsorStillQualifies(context, holderId)) {
        throw new GatewayError(409, "already_sponsored");
    }
    const now = context.now();
    await context.db.transaction(async (tx) => {
        if (holderId !== sponsorId) await takeSeat(tx, accountId, sponsorId, now);
        await markApproved(tx, deviceId, accountId, sponsorId, now);
    });
    return json({ outcome: "sponsored-approved" });
}

/** `POST /v2/sponsor/portal`: a funded sponsor's seats with display names, and the seat limit. */
export async function sponsorPortal(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
    const seats = await listSeats(context.db, accountId);
    const labels = await context.accounts.labels(seats.map((seat) => seat.sponsored_account_id));
    return json({
        seats: seats.map((seat) => ({
            account_id: seat.sponsored_account_id,
            label: labels.get(seat.sponsored_account_id) ?? null,
            created_at: seat.created_at,
        })),
        seat_limit: SPONSORED_ACCOUNT_LIMIT,
    });
}

/** `POST /v2/sponsor/code`: a new sponsor code for a funded sponsor, returned once and stored only as a hash. */
export async function createSponsorCode(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
    const code = randomSponsorCode(context.random);
    await replaceSponsorCode(context.db, accountId, await sha256(code), context.now());
    return json({ sponsor_code: code });
}

/** `POST /v2/sponsor/remove`: frees one of a funded sponsor's seats and ends that friend's downloads under them. */
export async function removeSponsoredAccount(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const friendId = body.account_id;
    if (typeof friendId !== "string" || !ACCOUNT_ID_PATTERN.test(friendId)) throw new GatewayError(400, "invalid_request");
    await assertFunded(context, accountId);
    await context.db.transaction((tx) => removeSeat(tx, accountId, friendId));
    return json({ removed: true });
}

/** The funded sponsor behind a code; unknown, own or lapsed codes are all `400 invalid_sponsor_code`. */
async function fundedSponsorForCode(context: V2Context, sponsorCode: string, accountId: string): Promise<string> {
    const normalized = normalizeSponsorCode(sponsorCode);
    if (!SPONSOR_CODE_PATTERN.test(normalized)) throw new GatewayError(400, "invalid_sponsor_code");
    const sponsorId = await findSponsorByCodeHash(context.db, await sha256(normalized));
    if (sponsorId === null || sponsorId === accountId) throw new GatewayError(400, "invalid_sponsor_code");
    if (!(await sponsorStillQualifies(context, sponsorId))) throw new GatewayError(400, "invalid_sponsor_code");
    return sponsorId;
}

import { ACCOUNT_ID_PATTERN, DEVICE_ID_PATTERN, MAXIMUM_SPONSOR_CODE_LENGTH, normalizeSponsorCode, SPONSOR_CODE_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { isClaimableBy, markApproved } from "./device.ts";
import { assertFunded, revokeSponsorIfUnfunded } from "./eligibility.ts";
import { findSeatHolder, findSponsorByCodeHash, listSeats, removeSeat, replaceSponsorCode, type Seat, takeSeat } from "./seats.ts";

// The website's v2 sponsorship routes: redeeming a sponsor code for an awaiting device, and the funded sponsor's portal.

/**
 * `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the signed-in account and approves its awaiting device.
 * A seat under another sponsor who is still funded is `409 already_sponsored`; one under a lapsed sponsor moves.
 */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const { device_id: deviceId, sponsor_code: sponsorCode } = body;
    if (typeof deviceId !== "string" || !DEVICE_ID_PATTERN.test(deviceId)) throw new GatewayError(400, "invalid_request");
    if (typeof sponsorCode !== "string" || sponsorCode.length > MAXIMUM_SPONSOR_CODE_LENGTH) throw new GatewayError(400, "invalid_request");
    if (!(await isClaimableBy(context.db, deviceId, accountId, context.now()))) throw new GatewayError(400, "expired");
    const seat: Seat = { accountId, sponsorId: await fundedSponsorForCode(context, sponsorCode, accountId) };
    const lapsedHolderId = await findLapsedHolder(context, seat);
    const now = context.now();
    await context.db.transaction(async (tx) => {
        if (lapsedHolderId !== null) await removeSeat(tx, { accountId, sponsorId: lapsedHolderId });
        await takeSeat(tx, seat, now);
        await markApproved(tx, { deviceId, ...seat, now });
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
    await context.db.transaction((tx) => removeSeat(tx, { accountId: friendId, sponsorId: accountId }));
    return json({ removed: true });
}

/** The funded sponsor behind a code; unknown, own or lapsed codes are all `400 invalid_sponsor_code`. */
async function fundedSponsorForCode(context: V2Context, sponsorCode: string, accountId: string): Promise<string> {
    const normalized = normalizeSponsorCode(sponsorCode);
    if (!SPONSOR_CODE_PATTERN.test(normalized)) throw new GatewayError(400, "invalid_sponsor_code");
    const sponsorId = await findSponsorByCodeHash(context.db, await sha256(normalized));
    if (sponsorId === null || sponsorId === accountId) throw new GatewayError(400, "invalid_sponsor_code");
    if (!(await revokeSponsorIfUnfunded(context, sponsorId))) throw new GatewayError(400, "invalid_sponsor_code");
    return sponsorId;
}

/** The now revoked other sponsor whose seat the account held, or null; one who is still funded is `409 already_sponsored`. */
async function findLapsedHolder(context: V2Context, wanted: Seat): Promise<string | null> {
    const holderId = await findSeatHolder(context.db, wanted.accountId);
    if (holderId === null || holderId === wanted.sponsorId) return null;
    if (await revokeSponsorIfUnfunded(context, holderId)) throw new GatewayError(409, "already_sponsored");
    return holderId;
}

import { isDeviceId, parseUserCode } from "../nightly/formats.ts";
import { GatewayError, json } from "../nightly/http.ts";
import type { V2Context } from "./context.ts";
import { declineParked, findApproval, findOpenDevice, markApproved, parkAwaitingSponsor } from "./device.ts";
import { revokeSponsorIfUnfunded } from "./eligibility.ts";
import { assertFundingKnown } from "./entitlements.ts";
import { findSeatHolder } from "./seats.ts";

// The website's device routes: whether a signed-in account's installer is approved, waits for a sponsor code or is
// declined. device.ts holds the device queries.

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
    const parked = await parkAwaitingSponsor(context.db, { deviceId, accountId, now: context.now() });
    if (!parked) throw new GatewayError(400, "expired");
    // A holder still set here was unfunded and has just been revoked.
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
    const sponsorId = await findApproval(context.db, { userCode }, accountId, context.now());
    if (sponsorId === null) throw new GatewayError(400, "expired");
    return approvalOutcome({ accountId, sponsorId });
}

/** The reply to an approved account: it is its own sponsor, or another account's seat covers it. */
function approvalOutcome({ accountId, sponsorId }: { accountId: string; sponsorId: string }): Response {
    return json({ outcome: sponsorId === accountId ? "approved" : "sponsored-approved" });
}

/** `POST /v2/device/decline`: the account has no sponsor code, so the installer's next poll is `403 funding_required`. */
export async function declineDevice(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = body.device_id;
    if (!isDeviceId(deviceId)) throw new GatewayError(400, "invalid_request");
    const declined = await declineParked(context.db, { deviceId, accountId, now: context.now() });
    if (!declined) throw new GatewayError(400, "expired");
    return json({ outcome: "declined" });
}

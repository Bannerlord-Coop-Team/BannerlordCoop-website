import { isAccountId, isValidClaimRequest, normalizeSponsorCode, SPONSOR_CODE_PATTERN } from "../nightly/formats.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import { readAccountLabels } from "./account-labels.ts";
import type { V2Context } from "./context.ts";
import { findApprovalByDeviceId, isClaimableBy, markApproved } from "./device-sessions.ts";
import { assertFunded, revokeSponsorIfUnfunded } from "./eligibility.ts";
import {
    findSeatHolder,
    findSponsorByCodeHash,
    listSeats,
    removeSeat,
    replaceSponsorCode,
    requireCurrentCode,
    type Seat,
    takeSeat,
} from "./seats.ts";

// The website's v2 sponsorship routes: redeeming a sponsor code for an awaiting device, and the funded sponsor's portal.

/**
 * `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the signed-in account and approves its awaiting device.
 * A seat under another sponsor who is still funded is `409 already_sponsored`; one under a lapsed sponsor moves.
 */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    if (!isValidClaimRequest(body)) throw new GatewayError(400, "invalid_request");
    const deviceId = body.device_id;
    if (!(await isClaimableBy(context.db, deviceId, accountId, context.now()))) return repeatClaim(context, deviceId, accountId);
    const codeHash = await hashSponsorCode(body.sponsor_code);
    const seat: Seat = { accountId, sponsorId: await fundedSponsorForCode(context, codeHash, accountId) };
    await assertNotSponsoredElsewhere(context, seat);
    const now = context.now();
    const approved = await context.db.transaction(async (tx) => {
        // Device before seat, so a device that closed meanwhile spends no seat.
        if (!(await markApproved(tx, { deviceId, ...seat, now }))) return false;
        await takeSeat(tx, seat, now);
        // Seat before code, the order `revokeSponsor` deletes them in, so the two cannot deadlock.
        await requireCurrentCode(tx, seat.sponsorId, codeHash);
        return true;
    });
    if (!approved) return repeatClaim(context, deviceId, accountId);
    return json({ outcome: "sponsored-approved" });
}

/** Answers a repeated claim (lost reply, double click) whose device another account already sponsors; any other is `400 expired`. */
async function repeatClaim(context: V2Context, deviceId: string, accountId: string): Promise<Response> {
    const sponsorId = await findApprovalByDeviceId(context.db, { deviceId, accountId, now: context.now() });
    // An account that is its own sponsor was approved through its own funding: no code was redeemed.
    if (sponsorId === null || sponsorId === accountId) throw new GatewayError(400, "expired");
    return json({ outcome: "sponsored-approved" });
}

/** `POST /v2/sponsor/portal`: a funded sponsor's seats with display names, and the seat limit. */
export async function sponsorPortal(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
    const seats = await listSeats(context.db, accountId);
    const labels = await readAccountLabels(context.db, seats.map((seat) => seat.sponsored_account_id));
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
    if (!isAccountId(friendId)) throw new GatewayError(400, "invalid_request");
    await assertFunded(context, accountId);
    await context.db.transaction((tx) => removeSeat(tx, { accountId: friendId, sponsorId: accountId }));
    return json({ removed: true });
}

/** The stored form of a typed sponsor code; one no sponsor can have been issued is `400 invalid_sponsor_code`. */
async function hashSponsorCode(sponsorCode: string): Promise<string> {
    const normalized = normalizeSponsorCode(sponsorCode);
    if (!SPONSOR_CODE_PATTERN.test(normalized)) throw new GatewayError(400, "invalid_sponsor_code");
    return sha256(normalized);
}

/** The funded sponsor behind a code; unknown, own or lapsed codes are all `400 invalid_sponsor_code`. */
async function fundedSponsorForCode(context: V2Context, codeHash: string, accountId: string): Promise<string> {
    const sponsorId = await findSponsorByCodeHash(context.db, codeHash);
    if (sponsorId === null || sponsorId === accountId) throw new GatewayError(400, "invalid_sponsor_code");
    const stillFunded = await revokeSponsorIfUnfunded(context, sponsorId);
    if (!stillFunded) throw new GatewayError(400, "invalid_sponsor_code");
    return sponsorId;
}

/** Refuses an account seated under another still-funded sponsor (`409 already_sponsored`); a lapsed one is revoked, freeing the seat. */
async function assertNotSponsoredElsewhere(context: V2Context, wanted: Seat): Promise<void> {
    const holderId = await findSeatHolder(context.db, wanted.accountId);
    if (holderId === null || holderId === wanted.sponsorId) return;
    const stillFunded = await revokeSponsorIfUnfunded(context, holderId);
    if (stillFunded) throw new GatewayError(409, "already_sponsored");
}

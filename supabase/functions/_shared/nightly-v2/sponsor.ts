import { rotateCode } from "../nightly/grants.ts";
import { claimSeat } from "../nightly/claims.ts";
import { funded, requireRetirement } from "../nightly/eligibility.ts";
import { lockSubjects, subjectKey } from "../nightly/sponsor-pool.ts";
import { portalRows, removeSelected } from "../nightly/portal.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { type Device, findDevice, markApproved, requireUuid } from "./device.ts";

// Sponsorship: a friend redeems a sponsor code for their waiting device, and a funded sponsor manages seats and code.

/** `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the account and approves its waiting device. */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = requireUuid(body.device_id);
    const device = await findDevice(context, "id", deviceId, accountId);
    if (device?.status !== "awaiting-sponsor") return repeatClaim(device, accountId);
    try {
        await claimSeat(context, deviceId, accountId, String(body.sponsor_code), async (tx, proof, now) => {
            const sponsorId = await subjectKey(tx, proof.sponsor);
            if (!await markApproved(tx, deviceId, { accountId, sponsorId }, now)) throw new GatewayError(400, "expired");
        });
    } catch (error) {
        if (!(error instanceof GatewayError) || error.code !== "expired") throw error;
        return repeatClaim(await findDevice(context, "id", deviceId, accountId), accountId);
    }
    return json({ outcome: "sponsored-approved" });
}

/** Repeats the outcome of a claim that already succeeded (lost reply, double click); any other device is `400 expired`. */
function repeatClaim(device: Device | null, accountId: string): Response {
    // An account that is its own sponsor was approved through its own funding and redeemed no code.
    if (!device?.sponsorId || device.sponsorId === accountId) throw new GatewayError(400, "expired");
    return json({ outcome: "sponsored-approved" });
}

/** `POST /v2/sponsor/portal`: a funded sponsor's seats, oldest first, with display names. */
export async function sponsorPortal(context: V2Context, accountId: string): Promise<Response> {
    const owner = await funded(context, accountId);
    const held = await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner);
        return portalRows(tx, owner);
    });
    return json({
        seats: held.map(({ handle, ...row }) => ({ ...row, account_id: handle })),
        seat_limit: SPONSORED_ACCOUNT_LIMIT,
        discord_linked: owner.discord !== null,
    });
}

/** `POST /v2/sponsor/code`: replaces a funded sponsor's code; it is returned once and stored only as a hash. */
export async function createSponsorCode(context: V2Context, accountId: string): Promise<Response> {
    requireRetirement(context);
    const owner = await funded(context, accountId);
    const code = randomSponsorCode(context.random);
    const hash = await sha256(code);
    await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner);
        await rotateCode(tx, owner, hash, context.now());
    });
    return json({ sponsor_code: code });
}

/** `POST /v2/sponsor/remove`: frees one of a funded sponsor's seats and ends that friend's downloads under them. */
export async function removeSponsoredAccount(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    requireRetirement(context);
    const owner = await funded(context, accountId);
    await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner);
        await removeSelected(tx, owner, body.account_id, context.now());
    });
    return json({ removed: true });
}

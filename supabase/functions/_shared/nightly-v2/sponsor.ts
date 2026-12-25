import { claimSeat } from "../nightly/claims.ts";
import { funded, requireRetirement } from "../nightly/eligibility.ts";
import { lockSubjects, seats, subjectKey } from "../nightly/sponsor-pool.ts";
import { withdrawSeat } from "../nightly/withdrawals.ts";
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
    await funded(context, accountId);
    const seats = await context.db.query<{ account_id: string; created_at: number; metadata: Record<string, unknown> | null }>(
        `SELECT seat.sponsored_account_id::text AS account_id, seat.created_at, friend.raw_user_meta_data AS metadata
         FROM nightly_gateway_v2.sponsorships AS seat LEFT JOIN auth.users AS friend ON friend.id = seat.sponsored_account_id
         WHERE seat.supporter_account_id = $1 AND seat.revoked_at IS NULL ORDER BY seat.created_at`,
        [accountId],
    );
    return json({
        seats: seats.rows.map(({ metadata, ...seat }) => ({ ...seat, label: displayName(metadata) })),
        seat_limit: SPONSORED_ACCOUNT_LIMIT,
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
        await tx.query(
            `INSERT INTO nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) VALUES ($1, $2, $3)
             ON CONFLICT (supporter_account_id) DO UPDATE SET code_hash = excluded.code_hash, updated_at = excluded.updated_at, revoked_at = NULL`,
            [accountId, hash, context.now()],
        );
    });
    return json({ sponsor_code: code });
}

/** `POST /v2/sponsor/remove`: frees one of a funded sponsor's seats and ends that friend's downloads under them. */
export async function removeSponsoredAccount(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const friendId = requireUuid(body.account_id);
    requireRetirement(context);
    const owner = await funded(context, accountId);
    await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner);
        const seat = (await seats(tx, owner, "sponsor")).find((seat) => seat.friend === friendId && seat.sponsor === accountId);
        if (seat) await withdrawSeat(tx, seat, context.now());
    });
    return json({ removed: true });
}

/** An account's name as the website picks it (src/app/lib/auth/account-display.ts), at most 64 characters, or null. */
function displayName(metadata: Record<string, unknown> | null): string | null {
    for (const field of ["display_name", "full_name", "name", "preferred_username", "user_name"]) {
        const name = metadata?.[field];
        if (typeof name === "string" && name.trim()) return Array.from(name.trim()).slice(0, 64).join("");
    }
    return null;
}

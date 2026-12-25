import { firstRow } from "../nightly/database.ts";
import { normalizeSponsorCode } from "../nightly/formats.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { type Device, findDevice, markApproved, requireUuid } from "./device.ts";
import { assertFunded, findSeatHolder, removeSeat, revokeSponsorIfUnfunded, type Seat, takeSeat } from "./seats.ts";

// Sponsorship: a friend redeems a sponsor code for their waiting device, and a funded sponsor manages seats and code.

/** `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the account and approves its waiting device. */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = requireUuid(body.device_id);
    const device = await findDevice(context, "id", deviceId, accountId);
    if (device?.status !== "awaiting-sponsor") return repeatClaim(device, accountId);
    const codeHash = await sha256(normalizeSponsorCode(String(body.sponsor_code)));
    const sponsorId = await findSponsorByCode(context, codeHash);
    if (sponsorId === null || sponsorId === accountId || !(await revokeSponsorIfUnfunded(context, sponsorId))) {
        throw new GatewayError(400, "invalid_sponsor_code");
    }
    const holderId = await findSeatHolder(context.db, accountId);
    if (holderId !== null && holderId !== sponsorId && await revokeSponsorIfUnfunded(context, holderId)) {
        throw new GatewayError(409, "already_sponsored");
    }
    const approved = await approveWithSeat(context, deviceId, { accountId, sponsorId }, codeHash);
    if (!approved) return repeatClaim(await findDevice(context, "id", deviceId, accountId), accountId);
    return json({ outcome: "sponsored-approved" });
}

/** Approves the device and takes the seat together; false, spending no seat, when the device closed meanwhile. */
function approveWithSeat(context: V2Context, deviceId: string, seat: Seat, codeHash: string): Promise<boolean> {
    const now = context.now();
    return context.db.transaction(async (tx) => {
        if (!(await markApproved(tx, deviceId, seat, now))) return false;
        await takeSeat(tx, seat, now);
        // A code replaced or withdrawn meanwhile takes no seat. Locked after the seat, the order a revoke deletes them in.
        const code = await tx.query("SELECT 1 FROM nightly_gateway_v2.sponsor_codes WHERE code_hash = $1 AND revoked_at IS NULL FOR SHARE", [codeHash]);
        if (code.rows.length === 0) throw new GatewayError(400, "invalid_sponsor_code");
        return true;
    });
}

/** Repeats the outcome of a claim that already succeeded (lost reply, double click); any other device is `400 expired`. */
function repeatClaim(device: Device | null, accountId: string): Response {
    // An account that is its own sponsor was approved through its own funding and redeemed no code.
    if (!device?.sponsorId || device.sponsorId === accountId) throw new GatewayError(400, "expired");
    return json({ outcome: "sponsored-approved" });
}

/** `POST /v2/sponsor/portal`: a funded sponsor's seats, oldest first, with display names. */
export async function sponsorPortal(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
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
    await assertFunded(context, accountId);
    const code = randomSponsorCode(context.random);
    await context.db.query(
        `INSERT INTO nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) VALUES ($1, $2, $3)
         ON CONFLICT (supporter_account_id) DO UPDATE SET code_hash = excluded.code_hash, updated_at = excluded.updated_at, revoked_at = NULL`,
        [accountId, await sha256(code), context.now()],
    );
    return json({ sponsor_code: code });
}

/** `POST /v2/sponsor/remove`: frees one of a funded sponsor's seats and ends that friend's downloads under them. */
export async function removeSponsoredAccount(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const friendId = requireUuid(body.account_id);
    await assertFunded(context, accountId);
    await context.db.transaction((tx) => removeSeat(tx, { accountId: friendId, sponsorId: accountId }, context.now()));
    return json({ removed: true });
}

/** Returns the sponsor whose current code has this hash, or null. */
async function findSponsorByCode(context: V2Context, codeHash: string): Promise<string | null> {
    const code = firstRow(await context.db.query<{ sponsor_id: string }>(
        "SELECT supporter_account_id::text AS sponsor_id FROM nightly_gateway_v2.sponsor_codes WHERE code_hash = $1 AND revoked_at IS NULL",
        [codeHash],
    ));
    return code?.sponsor_id ?? null;
}

/** An account's name as the website picks it (src/app/lib/auth/account-display.ts), at most 64 characters, or null. */
function displayName(metadata: Record<string, unknown> | null): string | null {
    for (const field of ["display_name", "full_name", "name", "preferred_username", "user_name"]) {
        const name = metadata?.[field];
        if (typeof name === "string" && name.trim()) return Array.from(name.trim()).slice(0, 64).join("");
    }
    return null;
}

import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { MAXIMUM_SPONSOR_CODE_LENGTH, normalizeSponsorCode } from "../nightly/formats.ts";
import { findSupporterByCodeHash } from "../nightly/grants.ts";
import { lockPool, type Pool, POOL_SEATS, resolvePool } from "../nightly/sponsor-pool.ts";
import { withdrawSeat } from "../nightly/withdrawals.ts";
import { GatewayError, json } from "../nightly/http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "../nightly/policy.ts";
import { randomSponsorCode, sha256 } from "../nightly/tokens.ts";
import type { V2Context } from "./context.ts";
import { type Device, findDevice, markApproved, requireUuid } from "./device.ts";
import { assertFunded, findSeatHolder, legacySponsorKey, removeSeat, revokeSponsorIfUnfunded, type Seat, takeSeat } from "./seats.ts";

// Sponsorship: a friend redeems a sponsor code for their waiting device, and a funded sponsor manages seats and code.

/** `POST /v2/sponsorship/claim`: spends a funded sponsor's seat on the account and approves its waiting device. */
export async function claimSponsorship(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const deviceId = requireUuid(body.device_id);
    const device = await findDevice(context, "id", deviceId, accountId);
    if (device?.status !== "awaiting-sponsor") return repeatClaim(device, accountId);
    if (typeof body.sponsor_code !== "string" || body.sponsor_code.length > MAXIMUM_SPONSOR_CODE_LENGTH) {
        throw new GatewayError(400, "invalid_sponsor_code");
    }
    const codeHash = await sha256(normalizeSponsorCode(body.sponsor_code));
    const sponsorId = await findSponsorByCode(context.db, codeHash);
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
        // Both issuers rotate under the pool lock taken by takeSeat. Re-check the exact owner
        // after funding, rolling back device approval and the seat if the code or link changed.
        if (await findSponsorByCode(tx, codeHash) !== seat.sponsorId) throw new GatewayError(400, "invalid_sponsor_code");
        return true;
    });
}

/** Repeats the outcome of a claim that already succeeded (lost reply, double click); any other device is `400 expired`. */
function repeatClaim(device: Device | null, accountId: string): Response {
    // An account that is its own sponsor was approved through its own funding and redeemed no code.
    if (!device?.sponsorId || device.sponsorId === accountId) throw new GatewayError(400, "expired");
    return json({ outcome: "sponsored-approved" });
}

type PortalSeat = {
    account_id: string | null;
    reserved_for: string | null;
    created_at: number;
    metadata: Record<string, unknown> | null;
};

/** Bind the removal handle to one sponsor and reservation. Never send Discord IDs to the page. */
async function reservationHandle(account: string, seat: PortalSeat): Promise<string> {
    return "reserved-" + await sha256(JSON.stringify(["nightly-seat", account, seat.reserved_for, seat.created_at]));
}

async function portalSeats(db: GatewayQueries, pool: Pool): Promise<PortalSeat[]> {
    const result = await db.query<PortalSeat>(
        `SELECT seat.*, friend.raw_user_meta_data AS metadata FROM (${POOL_SEATS}) seat
          LEFT JOIN auth.users AS friend ON friend.id = seat.account_id
          ORDER BY seat.created_at, seat.account_id, seat.reserved_for`,
        [pool.account, pool.reference, pool.discord],
    );
    return result.rows;
}

/** List website seats and unlinked Discord reservations, oldest first. */
export async function sponsorPortal(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
    const pool = await resolvePool(context.db, { account: accountId });
    const seats = [];
    for (const seat of await portalSeats(context.db, pool)) {
        const id = seat.account_id ?? await reservationHandle(accountId, seat);
        const label = seat.account_id ? displayName(seat.metadata) : `Discord reservation · ${id.slice(-6)}`;
        seats.push({ account_id: id, label, created_at: seat.created_at });
    }
    return json({ seats, seat_limit: SPONSORED_ACCOUNT_LIMIT, discord_linked: pool.discord !== null });
}

/** `POST /v2/sponsor/code`: replaces a funded sponsor's code; it is returned once and stored only as a hash. */
export async function createSponsorCode(context: V2Context, accountId: string): Promise<Response> {
    await assertFunded(context, accountId);
    const code = randomSponsorCode(context.random);
    const hash = await sha256(code);
    await context.db.transaction(async (tx) => {
        const pool = await lockPool(tx, { account: accountId });
        const now = context.now();
        await tx.query(
            `INSERT INTO nightly_gateway_v2.sponsor_codes (supporter_account_id, code_hash, updated_at) VALUES ($1, $2, $3)
             ON CONFLICT (supporter_account_id) DO UPDATE SET code_hash = excluded.code_hash, updated_at = excluded.updated_at, revoked_at = NULL`,
            [accountId, hash, now],
        );
        if (pool.discord) await tx.query(
            `UPDATE nightly_gateway.supporter_grants SET code_retired_at = $1
              WHERE supporter_discord_user_id = $2 AND code_retired_at IS NULL AND sponsor_code_hash IS NOT NULL`, [now, pool.discord],
        );
    });
    return json({ sponsor_code: code });
}

/** `POST /v2/sponsor/remove`: frees one of a funded sponsor's seats and ends that friend's downloads under them. */
export async function removeSponsoredAccount(context: V2Context, accountId: string, body: Record<string, unknown>): Promise<Response> {
    const id = body.account_id;
    const reservation = typeof id === "string" && /^reserved-[0-9a-f]{64}$/u.test(id);
    const friendId = reservation ? null : requireUuid(id);
    await assertFunded(context, accountId);
    await context.db.transaction(async (tx) => {
        if (friendId) return removeSeat(tx, { accountId: friendId, sponsorId: accountId }, context.now());
        const pool = await lockPool(tx, { account: accountId });
        for (const seat of await portalSeats(tx, pool)) {
            if (seat.reserved_for && await reservationHandle(accountId, seat) === id) {
                return withdrawSeat(tx, { account: accountId }, { discord: seat.reserved_for }, context.now());
            }
        }
        throw new GatewayError(400, "reservation_changed");
    });
    return json({ removed: true });
}

/** Returns the sponsor whose current code has this hash, or null. */
async function findSponsorByCode(db: GatewayQueries, codeHash: string): Promise<string | null> {
    const code = firstRow(await db.query<{ sponsor_id: string }>(
        "SELECT supporter_account_id::text AS sponsor_id FROM nightly_gateway_v2.sponsor_codes WHERE code_hash = $1 AND revoked_at IS NULL",
        [codeHash],
    ));
    const legacy = await findSupporterByCodeHash(db, codeHash);
    // A cross-schema collision is ambiguous. Never guess which sponsor the user meant.
    if (legacy && code) return null;
    return legacy ? legacySponsorKey(db, legacy) : code?.sponsor_id ?? null;
}

/** An account's name as the website picks it (src/app/lib/auth/account-display.ts), at most 64 characters, or null. */
function displayName(metadata: Record<string, unknown> | null): string | null {
    for (const field of ["display_name", "full_name", "name", "preferred_username", "user_name"]) {
        const name = metadata?.[field];
        if (typeof name === "string" && name.trim()) return Array.from(name.trim()).slice(0, 64).join("");
    }
    return null;
}

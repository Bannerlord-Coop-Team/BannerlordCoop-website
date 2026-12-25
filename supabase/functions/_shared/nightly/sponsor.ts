import type { GatewayContext } from "./context.ts";
import { firstRow, type GatewayQueries } from "./database.ts";
import { approveDevice, findClaimableDevice } from "./device.ts";
import { lockPool, reserveSeat } from "./sponsor-pool.ts";
import { withdrawSeat } from "./withdrawals.ts";
import { assertSponsorEligible, revokeSponsorIfIneligible } from "./eligibility.ts";
import {
    DEVICE_ID_PATTERN,
    isDiscordSnowflake,
    MAXIMUM_SPONSOR_CODE_LENGTH,
    normalizeSponsorCode,
    SECRET_TOKEN_PATTERN,
} from "./formats.ts";
import { findSupporterByCodeHash, replaceSponsorCodeHash } from "./grants.ts";
import { GatewayError, json } from "./http.ts";
import { SPONSOR_SESSION_SECONDS } from "./policy.ts";
import { type RandomBytes, randomSponsorCode, randomToken, sha256 } from "./tokens.ts";

// Discord sponsor routes and sponsor-portal sessions. Both protocols use the same pool lock.

type SupporterRow = { supporter_discord_user_id: string };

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
    const codeHash = await sha256(normalizeSponsorCode(body.sponsor_code));
    const sponsorId = await eligibleSponsorForCode(context, codeHash);
    await checkPreviousSeat(context, device.userId, sponsorId);
    const now = context.now();
    await context.db.transaction(async (tx) => {
        await reserveSeat(tx, { discord: sponsorId }, { discord: device.userId });
        if (await findSupporterByCodeHash(tx, codeHash) !== sponsorId) throw new GatewayError(403, "invalid_sponsor_code");
        const waiting = await tx.query(
            `SELECT 1 FROM nightly_gateway.device_sessions WHERE id = $1 AND discord_user_id = $2
              AND status = 'awaiting-sponsor' AND expires_at >= $3 FOR UPDATE`, [body.device_id, device.userId, context.now()],
        );
        if (!waiting.rows.length) throw new GatewayError(400, "expired");
        await takeSeat(tx, device.userId, sponsorId, now);
        await approveDevice(tx, body.device_id, device.userId, sponsorId, now);
    });
    return json({ outcome: "sponsored-approved" });
}

/** `POST /sponsor/portal`: lists an eligible sponsor's seats as `{seats}`; an ineligible sponsor is `403`. */
export async function sponsorPortal(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    const sponsorId = await requireSponsorSession(context.db, body.session, context.now());
    await assertSponsorEligible(context, sponsorId);
    const seats = await context.db.query<{ sponsored_discord_user_id: string; created_at: number }>(
        `SELECT sponsored_discord_user_id, created_at FROM nightly_gateway.sponsorships
         WHERE supporter_discord_user_id = $1 AND revoked_at IS NULL ORDER BY created_at`,
        [sponsorId],
    );
    return json({
        seats: seats.rows.map((row) => ({ discord_user_id: row.sponsored_discord_user_id, created_at: row.created_at })),
    });
}

/** `POST /sponsor/code`: creates a new sponsor code that replaces the previous one, returned once and stored as a hash. */
export async function createSponsorCode(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    const sponsorId = await requireSponsorSession(context.db, body.session, context.now());
    const code = randomSponsorCode(context.random);
    const hash = await sha256(code);
    await context.db.transaction(async (tx) => {
        await lockPool(tx, { discord: sponsorId });
        await requireSponsorSession(tx, body.session, context.now());
        await replaceSponsorCodeHash(tx, sponsorId, hash, context.now());
    });
    return json({ code });
}

/** `POST /sponsor/remove`: frees one seat and ends that friend's download sessions under this sponsor. */
export async function removeSponsoredAccount(context: GatewayContext, body: Record<string, unknown>): Promise<Response> {
    const sponsorId = await requireSponsorSession(context.db, body.session, context.now());
    const friendId = body.discord_user_id;
    if (!isDiscordSnowflake(friendId)) throw new GatewayError(400, "invalid_request");
    await context.db.transaction(async (tx) => {
        await withdrawSeat(tx, { discord: sponsorId }, { discord: friendId }, context.now());
        await requireSponsorSession(tx, body.session, context.now());
    });
    return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

/** Returns the supporter whose seat a friend holds, or null when nobody sponsors them. */
export async function findSeatHolder(queries: GatewayQueries, friendId: string): Promise<string | null> {
    const seat = firstRow(await queries.query<SupporterRow>(
        "SELECT supporter_discord_user_id FROM nightly_gateway.sponsorships WHERE sponsored_discord_user_id = $1 AND revoked_at IS NULL",
        [friendId],
    ));
    return seat?.supporter_discord_user_id ?? null;
}

/** Opens a sponsor-portal session lasting `SPONSOR_SESSION_SECONDS` for a supporter and returns its token, stored only as a hash. */
export async function openSponsorSession(
    queries: GatewayQueries,
    supporterId: string,
    random: RandomBytes,
    now: number,
): Promise<string> {
    const session = randomToken(random);
    await queries.query(
        "INSERT INTO nightly_gateway.sponsor_sessions (token_hash, supporter_discord_user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)",
        [await sha256(session), supporterId, now, now + SPONSOR_SESSION_SECONDS],
    );
    return session;
}

/** Resolves a sponsor session token to its supporter; malformed is `authorization_required`, stale `authorization_expired`. */
async function requireSponsorSession(queries: GatewayQueries, token: unknown, now: number): Promise<string> {
    if (typeof token !== "string" || !SECRET_TOKEN_PATTERN.test(token)) throw new GatewayError(401, "authorization_required");
    const row = firstRow(await queries.query<{ supporter_discord_user_id: string; expires_at: number }>(
        "SELECT supporter_discord_user_id, expires_at FROM nightly_gateway.sponsor_sessions WHERE token_hash = $1",
        [await sha256(token)],
    ));
    if (row === null || row.expires_at < now) throw new GatewayError(401, "authorization_expired");
    return row.supporter_discord_user_id;
}

/** Finds the supporter behind a sponsor code and re-checks their live Discord eligibility. */
async function eligibleSponsorForCode(context: GatewayContext, codeHash: string): Promise<string> {
    const sponsorId = await findSupporterByCodeHash(context.db, codeHash);
    if (sponsorId === null) throw new GatewayError(403, "invalid_sponsor_code");
    await assertSponsorEligible(context, sponsorId);
    return sponsorId;
}

/** Check a different sponsor before opening the seat transaction. */
async function checkPreviousSeat(context: GatewayContext, friendId: string, sponsorId: string): Promise<void> {
    const holder = await findSeatHolder(context.db, friendId);
    if (holder && holder !== sponsorId && await revokeSponsorIfIneligible(context, holder)) {
        throw new GatewayError(409, "already_sponsored");
    }
}

/** Reuse a revoked row only for an explicit claim. An existing live seat is idempotent. */
async function takeSeat(tx: GatewayQueries, friendId: string, sponsorId: string, now: number): Promise<void> {
    await tx.query(
        `INSERT INTO nightly_gateway.sponsorships AS seat (supporter_discord_user_id, sponsored_discord_user_id, created_at)
         VALUES ($1, $2, $3) ON CONFLICT (sponsored_discord_user_id) DO UPDATE SET
            supporter_discord_user_id = excluded.supporter_discord_user_id, created_at = excluded.created_at,
            revoked_at = NULL, linked_account_id = NULL, linked_sponsor_id = NULL WHERE seat.revoked_at IS NOT NULL`,
        [sponsorId, friendId, now],
    );
    if (await findSeatHolder(tx, friendId) !== sponsorId) throw new GatewayError(409, "seats_full");
}

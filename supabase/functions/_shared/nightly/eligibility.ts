import type { FundingAnswer } from "../nightly-v2/entitlements.ts";
import type { GatewayDatabase, GatewayQueries } from "./database.ts";
import { GatewayError } from "./http.ts";
import { holds, lockSubjects, type Proof, retry, sameSeat, seats, type Subjects, subjects } from "./sponsor-pool.ts";
import { withdrawSponsor } from "./withdrawals.ts";

export type Access = {
    db: GatewayDatabase;
    now: () => number;
    softRetirement: boolean;
    checkWebsite: (account: string, tx?: GatewayQueries) => Promise<FundingAnswer>;
    checkDiscord: (discord: string) => Promise<FundingAnswer>;
};

export function requireRetirement(context: Access): void {
    if (!context.softRetirement) retry();
}

/** Check the actual identities in the snapshot. Never resolve a different link inside an adapter. */
export async function fundingFor(context: Access, owner: Subjects): Promise<FundingAnswer> {
    const paid = owner.account ? await context.checkWebsite(owner.account) : "unfunded";
    if (paid === "funded" || !owner.discord) return paid;
    const roles = await context.checkDiscord(owner.discord);
    return roles === "funded" ? roles : paid === "unavailable" ? paid : roles;
}

/** Capture row versions, including replacements within the same second. Valid only for this one request. */
async function rightsVersion(db: GatewayQueries, owner: Subjects) {
    const result = await db.query<{ version: string | null }>(
        `WITH aliases AS (SELECT $1::uuid AS id UNION ALL
            SELECT subject_id FROM nightly_gateway_v2.discord_subjects WHERE discord_id = $2)
         SELECT string_agg(concat_ws('/', t, x, c), ',' ORDER BY t, c) AS version FROM (
            SELECT tableoid AS t, xmin AS x, ctid AS c FROM nightly_gateway.supporter_grants WHERE supporter_discord_user_id = $2
            UNION ALL SELECT tableoid, xmin, ctid FROM nightly_gateway.sponsorships WHERE supporter_discord_user_id = $2
            UNION ALL SELECT tableoid, xmin, ctid FROM nightly_gateway_v2.sponsor_codes WHERE supporter_account_id IN (SELECT id FROM aliases)
            UNION ALL SELECT tableoid, xmin, ctid FROM nightly_gateway_v2.sponsorships WHERE supporter_account_id IN (SELECT id FROM aliases)
         ) rights`, [owner.account, owner.discord],
    );
    return result.rows[0]!.version;
}

export async function eligible(context: Access, owner: Subjects): Promise<boolean> {
    const before = context.softRetirement ? await rightsVersion(context.db, owner) : null;
    const answer = await fundingFor(context, owner);
    if (answer === "unavailable") retry();
    if (answer === "funded") return true;
    if (!context.softRetirement) return false;
    // Never hold a database connection over Discord HTTP. Recheck payments on the locked connection.
    if (owner.discord && await context.checkDiscord(owner.discord) !== "unfunded") retry();
    await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner);
        if (await rightsVersion(tx, owner) !== before) retry();
        if (owner.account && await context.checkWebsite(owner.account, tx) !== "unfunded") retry();
        await withdrawSponsor(tx, owner, context.now());
    });
    return false;
}

/** Return the exact set that was checked. Revalidate it in the transaction before relying on it. */
export async function funded(context: Access, id: string, error = "funding_required"): Promise<Subjects> {
    const owner = await subjects(context.db, id);
    if (!await eligible(context, owner)) throw new GatewayError(403, error);
    return owner;
}

export type CheckedSeat = { owner: Subjects; member: Subjects; proof: Proof };

/** Try each independently held seat. Never retire any seat on uncertain evidence. */
export async function existingSeat(context: Access, member: Subjects): Promise<{ checked: CheckedSeat | null; revoked: boolean }> {
    const held = await seats(context.db, member, "friend");
    let unavailable = false;
    for (const proof of held) {
        const owner = await subjects(context.db, proof.sponsor);
        try {
            if (await eligible(context, owner)) return { checked: { owner, member, proof }, revoked: false };
        } catch (error) {
            if (!(error instanceof GatewayError) || error.status !== 503) throw error;
            unavailable = true;
        }
    }
    if (unavailable) retry();
    return { checked: null, revoked: held.length > 0 };
}

/** A different sponsor may have lost funding since this device was parked. */
export async function checkPreviousSeat(context: Access, member: Subjects, owner: Subjects): Promise<void> {
    for (const seat of await seats(context.db, member, "friend")) {
        if (!holds(owner, seat.sponsor) && await eligible(context, await subjects(context.db, seat.sponsor))) {
            throw new GatewayError(409, "already_sponsored");
        }
    }
}

/** Approval and consumption lock the original sponsor and actor in the same order as claims. */
export async function requireProof(tx: GatewayQueries, { owner, member, proof }: CheckedSeat): Promise<void> {
    await lockSubjects(tx, owner, member);
    if (!holds(member, proof.friend) || !holds(owner, proof.sponsor)) retry();
    if (proof.source !== "direct" && !(await seats(tx, member, "friend")).some((seat) => sameSeat(seat, proof))) {
        throw new GatewayError(403, "funding_required");
    }
}

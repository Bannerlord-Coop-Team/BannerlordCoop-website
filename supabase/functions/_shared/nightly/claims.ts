import { firstRow, type GatewayQueries } from "./database.ts";
import { type Access, checkPreviousSeat, eligible, requireRetirement } from "./eligibility.ts";
import { isDiscordSnowflake, normalizeSponsorCode } from "./formats.ts";
import { findSupporterByCodeHash } from "./grants.ts";
import { GatewayError } from "./http.ts";
import { holds, lockSubjects, type Proof, recordProof, subjects, takeSeat } from "./sponsor-pool.ts";
import { sha256 } from "./tokens.ts";

async function resolveOwner(db: GatewayQueries, hash: string, discord: boolean): Promise<string | null> {
    if (discord) return findSupporterByCodeHash(db, hash);
    return firstRow(await db.query<{ owner: string }>(
        "SELECT supporter_account_id AS owner FROM nightly_gateway_v2.sponsor_codes WHERE code_hash = $1 AND revoked_at IS NULL", [hash],
    ))?.owner ?? null;
}

/** Check funding outside the transaction. Revalidate the code and both identities before spending a seat. */
export async function claimSeat(
    context: Access, device: string, actor: string, code: string,
    approve: (tx: GatewayQueries, proof: Proof, now: number) => Promise<void>,
): Promise<void> {
    requireRetirement(context);
    const discord = isDiscordSnowflake(actor);
    const invalid = new GatewayError(discord ? 403 : 400, "invalid_sponsor_code");
    const hash = await sha256(normalizeSponsorCode(code));
    const id = await resolveOwner(context.db, hash, discord);
    if (!id) throw invalid;
    const owner = await subjects(context.db, id);
    if (holds(owner, actor)) throw invalid;
    if (!await eligible(context, owner)) throw discord ? new GatewayError(403, "supporter_role_required") : invalid;
    const member = await subjects(context.db, actor);
    await checkPreviousSeat(context, member, owner);
    await context.db.transaction(async (tx) => {
        await lockSubjects(tx, owner, member);
        if (await resolveOwner(tx, hash, discord) !== id) throw invalid;
        const now = context.now();
        const proof = await takeSeat(tx, owner, member, now);
        await approve(tx, proof, now);
        await recordProof(tx, device, proof);
    });
}

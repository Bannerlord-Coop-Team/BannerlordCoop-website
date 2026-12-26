import { firstRow, type GatewayQueries } from "../nightly/database.ts";
import { insertDownloadSession } from "../nightly/downloads.ts";
import { type Access, type CheckedSeat, funded } from "../nightly/eligibility.ts";
import { isDiscordSnowflake } from "../nightly/formats.ts";
import { GatewayError } from "../nightly/http.ts";
import { type Proof, readProof, subjectKey, subjects } from "../nightly/sponsor-pool.ts";

export type Approval = { accountId: string; sponsorId: string };

/** Sessions already open when the readers change use their original native identity pair. */
export async function checkApproval(context: Access, deviceId: string, actor: string, sponsor: string | null): Promise<CheckedSeat> {
    const legacy = isDiscordSnowflake(actor);
    const proof = await readProof(context.db, deviceId, {
        source: actor === sponsor ? "direct" : legacy ? "discord" : "website",
        sponsor: sponsor ?? "", friend: actor, claim_id: null,
    });
    if (!proof.sponsor) throw new GatewayError(403, "access_denied");
    const member = await subjects(context.db, actor);
    const owner = await funded(context, proof.sponsor, legacy ? "supporter_role_required" : "funding_required");
    return { owner, member, proof };
}

/** The credential belongs to one verified seat, even if an account links another Discord tomorrow. */
export async function issueUnderProof(
    tx: GatewayQueries, checked: CheckedSeat, deviceId: string, tokenHash: string, createdAt: number, expiresAt: number,
): Promise<void> {
    const { proof, member } = checked;
    const legacy = isDiscordSnowflake(member.subject);
    if (legacy && proof.source === "direct") {
        const grant = firstRow(await tx.query(
            "SELECT 1 FROM nightly_gateway.supporter_grants WHERE supporter_discord_user_id = $1 AND revoked_at IS NULL FOR SHARE",
            [proof.sponsor],
        ));
        if (!grant) throw new GatewayError(403, "supporter_role_required");
    }
    if (legacy && proof.source !== "website" && isDiscordSnowflake(proof.sponsor)) {
        await insertDownloadSession(tx, { tokenHash, deviceId, userId: member.subject, sponsorId: proof.sponsor, createdAt, expiresAt });
    } else {
        // A v1 device is consumed in its own table. The v2 device FK is nullable for that case.
        await tx.query(
            `INSERT INTO nightly_gateway_v2.download_sessions
                (token_hash, device_session_id, account_id, sponsor_account_id, created_at, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [tokenHash, legacy ? null : deviceId, await subjectKey(tx, proof.friend), await subjectKey(tx, proof.sponsor), createdAt, expiresAt],
        );
    }
    await tx.query("UPDATE nightly_gateway_v2.device_proofs SET token_hash = $2 WHERE device_id = $1", [deviceId, tokenHash]);
}

/** Direct access never consumes a seat. */
export function directProof(id: string): Proof {
    return { source: "direct", sponsor: id, friend: id, claim_id: null };
}

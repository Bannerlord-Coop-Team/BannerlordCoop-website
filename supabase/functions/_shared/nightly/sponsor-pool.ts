import { firstRow, type GatewayQueries } from "./database.ts";
import { isDiscordSnowflake } from "./formats.ts";
import { GatewayError } from "./http.ts";
import { SPONSORED_ACCOUNT_LIMIT } from "./policy.ts";

// Verified identities are Discord snowflakes or Auth UUIDs. Only the persistence boundary
// converts a snowflake to an internal UUID. A link never changes the identity on a seat.
export type Subjects = { subject: string; account: string | null; discord: string | null };
export type Proof = { source: "discord" | "website" | "direct"; sponsor: string; friend: string; claim_id: string | null };
export type Seat = Proof & { created_at: number };

export function retry(): never { throw new GatewayError(503, "entitlement_unavailable"); }

/** Read the identities currently held together. Ambiguous links cannot prove ownership. */
export async function subjects(db: GatewayQueries, subject: string, lock = false): Promise<Subjects> {
    const discord = isDiscordSnowflake(subject) ? subject : null;
    const account = discord ? null : subject;
    const rows = await db.query<{ user_id: string; provider_id: string }>(
        `SELECT user_id, provider_id FROM auth.identities WHERE provider = 'discord'
          AND (user_id = $1 OR provider_id = $2 OR user_id IN
              (SELECT user_id FROM auth.identities WHERE provider = 'discord' AND provider_id = $2))
         LIMIT 2 ${lock ? "FOR SHARE" : ""}`, [account, discord],
    );
    if (rows.rows.length > 1) retry();
    const link = firstRow(rows);
    return { subject, account: link?.user_id ?? account, discord: link?.provider_id ?? discord };
}

/** Lock every alias in a fixed order, including the claimant when spending a seat. Never hold over HTTP. */
export async function lockSubjects(tx: GatewayQueries, ...checked: Subjects[]): Promise<void> {
    const ids = new Set(checked.flatMap(({ account, discord }) => [account, discord]).filter((id): id is string => id !== null));
    for (const id of [...ids].sort()) await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 773413654))", [id]);
    for (const before of checked) {
        const current = await subjects(tx, before.subject, true);
        if (before.account !== current.account || before.discord !== current.discord) retry();
    }
}

export function holds(ids: Subjects, id: string): boolean { return ids.account === id || ids.discord === id; }

/** Allocate a storage key only for a proven identity, without creating an Auth account. */
export async function subjectKey(tx: GatewayQueries, id: string): Promise<string> {
    if (!isDiscordSnowflake(id)) return id;
    await tx.query("INSERT INTO nightly_gateway_v2.discord_subjects (discord_id) VALUES ($1) ON CONFLICT DO NOTHING", [id]);
    return firstRow(await tx.query<{ subject_id: string }>(
        "SELECT subject_id FROM nightly_gateway_v2.discord_subjects WHERE discord_id = $1", [id],
    ))?.subject_id ?? retry();
}

/** Both portals, admission and approval see each active row once. Do not collapse historical pairs. */
export async function seats(db: GatewayQueries, ids: Subjects, by: "sponsor" | "friend"): Promise<Seat[]> {
    const prefix = by === "sponsor" ? "supporter" : "sponsored";
    const result = await db.query<Seat>(
        `SELECT 'discord' AS source, supporter_discord_user_id AS sponsor, sponsored_discord_user_id AS friend,
                NULL::uuid AS claim_id, created_at
           FROM nightly_gateway.sponsorships WHERE ${prefix}_discord_user_id = $1 AND revoked_at IS NULL
         UNION ALL
         SELECT 'website', coalesce(owner.discord_id, s.supporter_account_id::text),
                coalesce(member.discord_id, s.sponsored_account_id::text), s.claim_id, s.created_at
           FROM nightly_gateway_v2.sponsorships s
           LEFT JOIN nightly_gateway_v2.discord_subjects owner ON owner.subject_id = s.supporter_account_id
           LEFT JOIN nightly_gateway_v2.discord_subjects member ON member.subject_id = s.sponsored_account_id
          WHERE s.revoked_at IS NULL AND (s.${prefix}_account_id = $2 OR
                s.${prefix}_account_id = (SELECT subject_id FROM nightly_gateway_v2.discord_subjects WHERE discord_id = $1))
         ORDER BY created_at, source, sponsor, friend`, [ids.discord, ids.account],
    );
    return result.rows;
}

export function sameSeat(a: Proof, b: Proof): boolean {
    return a.source === b.source && a.sponsor === b.sponsor && a.friend === b.friend && a.claim_id === b.claim_id;
}

/** Caller holds sponsor and claimant locks. Existing seats are usable even above the limit. */
export async function takeSeat(tx: GatewayQueries, owner: Subjects, member: Subjects, now: number): Promise<Proof> {
    if (holds(owner, member.subject)) throw new GatewayError(400, "invalid_sponsor_code");
    const held = await seats(tx, member, "friend");
    const existing = held.find((seat) => holds(owner, seat.sponsor));
    if (existing) return existing;
    if (held.length) throw new GatewayError(409, "already_sponsored");
    if ((await seats(tx, owner, "sponsor")).length >= SPONSORED_ACCOUNT_LIMIT) throw new GatewayError(409, "seats_full");
    const sponsor = owner.subject;
    const friend = member.subject;
    const inserted = firstRow(await tx.query<{ claim_id: string }>(
        `INSERT INTO nightly_gateway_v2.sponsorships AS seat (supporter_account_id, sponsored_account_id, created_at, claim_id)
         VALUES ($1, $2, $3, gen_random_uuid()) ON CONFLICT (sponsored_account_id) DO UPDATE SET
            supporter_account_id = excluded.supporter_account_id, created_at = excluded.created_at,
            revoked_at = NULL, claim_id = excluded.claim_id WHERE seat.revoked_at IS NOT NULL RETURNING claim_id`,
        [await subjectKey(tx, sponsor), await subjectKey(tx, friend), now],
    ));
    if (!inserted) throw new GatewayError(409, "seats_full");
    return { source: "website", sponsor, friend, claim_id: inserted.claim_id };
}

/** Freeze the selected identity pair, never a link that might change between approval and issue. */
export async function recordProof(tx: GatewayQueries, deviceId: string, proof: Proof): Promise<void> {
    await tx.query(
        `INSERT INTO nightly_gateway_v2.device_proofs (device_id, source, sponsor, friend, claim_id)
         VALUES ($1, $2, $3, $4, $5)`, [deviceId, proof.source, proof.sponsor, proof.friend, proof.claim_id],
    );
}

export async function readProof(db: GatewayQueries, deviceId: string, fallback: Proof): Promise<Proof> {
    return firstRow(await db.query<Proof>(
        "SELECT source, sponsor, friend, claim_id FROM nightly_gateway_v2.device_proofs WHERE device_id = $1", [deviceId],
    )) ?? fallback;
}

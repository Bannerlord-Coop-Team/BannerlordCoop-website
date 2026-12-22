// What the Patreon role sync (patreon-roles.ts) has stored about a website account, read back for other features.

/** The one query this module runs, over any PostgreSQL client. */
export interface PatreonEvidenceQueries {
    query<T>(sql: string, values?: readonly unknown[]): Promise<{ rows: T[] }>;
}

/** Whether the account supports in the configured tier; "unread" is a new link the sync has not read yet. */
export type PatreonSupport = "eligible" | "ineligible" | "unread";

/**
 * How long a new link may wait for the role sync's first read. Its recovery cron runs every 5 minutes, so this allows
 * one missed run; it is bounded because a non-patron never gets a membership row to read.
 */
const FIRST_READ_MINUTES = 10;

/** Reads whether any Patreon membership linked to the account is eligible, or its link is too new to tell. */
export async function patreonSupport(queries: PatreonEvidenceQueries, accountId: string): Promise<PatreonSupport> {
    // One statement, so a sync finishing between two reads can't look like "read and not eligible".
    const result = await queries.query<{ eligible: boolean; link_unread: boolean }>(
        `SELECT
            EXISTS (SELECT 1 FROM patreon_roles.memberships WHERE website_user_id = $1 AND eligible) AS eligible,
            EXISTS (
                SELECT 1 FROM public.patreon_accounts AS link
                WHERE link.user_id = $1 AND link.linked_at > now() - make_interval(mins => $2)
                  AND NOT EXISTS (
                    SELECT 1 FROM patreon_roles.memberships AS membership
                    WHERE membership.patreon_user_id = link.patreon_user_id AND membership.observed_at >= link.linked_at
                  )
            ) AS link_unread`,
        [accountId, FIRST_READ_MINUTES],
    );
    const evidence = result.rows[0]!;
    if (evidence.eligible) return "eligible";
    return evidence.link_unread ? "unread" : "ineligible";
}

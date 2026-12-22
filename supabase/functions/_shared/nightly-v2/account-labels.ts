import { displayNameFrom } from "../account-display-name.ts";
import type { GatewayQueries } from "../nightly/database.ts";
import { MAXIMUM_ACCOUNT_LABEL_LENGTH } from "../nightly/formats.ts";

// The names the sponsor portal shows for the accounts holding seats, read from auth.users.

/** Reads display names by account id from Auth metadata, as the website shows them; null for an account without one. */
export async function readAccountLabels(queries: GatewayQueries, accountIds: readonly string[]): Promise<Map<string, string | null>> {
    if (accountIds.length === 0) return new Map();
    const result = await queries.query<{ id: string; metadata: Record<string, unknown> | null }>(
        "SELECT id::text AS id, raw_user_meta_data AS metadata FROM auth.users WHERE id = ANY($1::uuid[])",
        [accountIds],
    );
    return new Map(result.rows.map((row) => [row.id, labelFrom(row.metadata ?? {})]));
}

/** An account's display name cut to the label limit without splitting a character, or null when it has none. */
function labelFrom(metadata: Record<string, unknown>): string | null {
    const name = displayNameFrom(metadata);
    if (name === null) return null;
    return Array.from(name).slice(0, MAXIMUM_ACCOUNT_LABEL_LENGTH).join("");
}

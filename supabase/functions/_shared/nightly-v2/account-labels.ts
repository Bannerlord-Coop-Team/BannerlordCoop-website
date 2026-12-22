import { displayNameFrom } from "../account-display-name.ts";
import type { GatewayQueries } from "../nightly/database.ts";
import { MAXIMUM_ACCOUNT_LABEL_LENGTH } from "../nightly/formats.ts";

// The names the sponsor portal shows for the accounts holding seats, read from auth.users.

/** Display names by account id; an account without one maps to null. */
export type AccountLabels = (accountIds: readonly string[]) => Promise<Map<string, string | null>>;

/** Reads each account's display name from its Auth metadata, as the website shows it. */
export function createAccountLabels(db: GatewayQueries): AccountLabels {
    return async (accountIds) => {
        if (accountIds.length === 0) return new Map();
        const result = await db.query<{ id: string; metadata: Record<string, unknown> | null }>(
            "SELECT id::text AS id, raw_user_meta_data AS metadata FROM auth.users WHERE id = ANY($1::uuid[])",
            [accountIds],
        );
        return new Map(result.rows.map((row) => [row.id, labelFrom(row.metadata ?? {})]));
    };
}

/** An account's display name cut to the label limit without splitting a character, or null when it has none. */
function labelFrom(metadata: Record<string, unknown>): string | null {
    const name = displayNameFrom(metadata);
    if (name === null) return null;
    return Array.from(name).slice(0, MAXIMUM_ACCOUNT_LABEL_LENGTH).join("");
}

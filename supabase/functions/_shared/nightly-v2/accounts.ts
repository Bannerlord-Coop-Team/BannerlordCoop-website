import { displayNameFrom } from "../account-display-name.ts";
import type { GatewayQueries } from "../nightly/database.ts";
import { GatewayError } from "../nightly/http.ts";
import { authenticateWebsiteUser, WebsiteUnauthorized } from "../session-context.ts";

// The website-account side of v2: which account a website request acts for, and how accounts are named to sponsors.

/** Longest display name sent to a sponsor, in characters. */
const MAXIMUM_LABEL_LENGTH = 64;

/** Resolves the acting account and display names; injected so routes stay free of Auth and SQL details. */
export interface AccountDirectory {
    /** The account behind the signed-in user's bearer token; `401 authorization_expired` when there is none. */
    authenticate(authorization: string | null): Promise<string>;
    /** Display names by account id; an account without one maps to null. */
    labels(accountIds: readonly string[]): Promise<Map<string, string | null>>;
}

/** What the Supabase-backed directory needs: the project, a service key for Auth reads, fetch and the database. */
export type AccountDirectoryOptions = { supabaseUrl: string; serviceRoleKey: string; fetch: typeof fetch; db: GatewayQueries };

/** Builds the directory over Supabase Auth (bearer tokens, impersonation context) and auth.users (labels). */
export function createAccountDirectory(options: AccountDirectoryOptions): AccountDirectory {
    return {
        authenticate: (authorization) => authenticate(options, authorization),
        labels: (accountIds) => labels(options.db, accountIds),
    };
}

/** Verifies the bearer token with Supabase Auth; an absent or rejected token is `401 authorization_expired`, unlike a wrong website key. */
async function authenticate(options: AccountDirectoryOptions, authorization: string | null): Promise<string> {
    try {
        return await authenticateWebsiteUser({
            supabaseUrl: options.supabaseUrl,
            key: options.serviceRoleKey,
            authorization,
            action: "nightly.v2",
            fetch: options.fetch,
        });
    } catch (error) {
        if (error instanceof WebsiteUnauthorized) throw new GatewayError(401, "authorization_expired");
        throw error;
    }
}

/** Reads each account's display name from its Auth metadata, as the website shows it. */
async function labels(db: GatewayQueries, accountIds: readonly string[]): Promise<Map<string, string | null>> {
    if (accountIds.length === 0) return new Map();
    const result = await db.query<{ id: string; metadata: Record<string, unknown> | null }>(
        "SELECT id::text AS id, raw_user_meta_data AS metadata FROM auth.users WHERE id = ANY($1::uuid[])",
        [accountIds],
    );
    return new Map(result.rows.map((row) => [row.id, labelFrom(row.metadata ?? {})]));
}

/** An account's display name cut to the label limit without splitting a character, or null when it has none. */
function labelFrom(metadata: Record<string, unknown>): string | null {
    const name = displayNameFrom(metadata);
    if (name === null) return null;
    return Array.from(name).slice(0, MAXIMUM_LABEL_LENGTH).join("");
}

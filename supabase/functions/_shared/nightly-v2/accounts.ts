import { displayNameFrom } from "../account-display-name.ts";
import type { GatewayQueries } from "../nightly/database.ts";
import { MAXIMUM_ACCOUNT_LABEL_LENGTH } from "../nightly/formats.ts";
import { GatewayError } from "../nightly/http.ts";
import { authenticateWebsiteUser, WebsiteUnauthorized } from "../session-context.ts";

// The website-account side of v2: the router's bearer-token check over Supabase Auth, and the sponsor portal's account
// labels over auth.users.

/** Resolves an `authorization` header to the account it signs in; `401 authorization_expired` when there is none. */
export type WebsiteAuthenticator = (authorization: string | null) => Promise<string>;

/** Display names by account id; an account without one maps to null. */
export type AccountLabels = (accountIds: readonly string[]) => Promise<Map<string, string | null>>;

/** What verifying a token needs: the Supabase project, a service key for Auth reads, and fetch. */
export type WebsiteAuthenticatorOptions = { supabaseUrl: string; serviceRoleKey: string; fetch: typeof fetch };

// A failed Auth or session-context read, as opposed to a rejected token; its message names the outage in the log.
class WebsiteAuthUnavailableError extends Error {
    override readonly name = "WebsiteAuthUnavailableError";

    constructor(cause: unknown) { super("website_auth_unavailable", { cause }); }
}

/** Verifies bearer tokens with Supabase Auth; an absent or rejected one is `401 authorization_expired`, unlike a wrong website key. */
export function createWebsiteAuthenticator(options: WebsiteAuthenticatorOptions): WebsiteAuthenticator {
    return async (authorization) => {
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
            throw new WebsiteAuthUnavailableError(error);
        }
    };
}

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

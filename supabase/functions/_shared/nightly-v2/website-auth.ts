import { failureOrigin } from "../nightly/failures.ts";
import { GatewayError } from "../nightly/http.ts";
import { authenticateWebsiteUser, WebsiteUnauthorized } from "../session-context.ts";

// Which website account a v2 request acts for: the router's bearer-token check over Supabase Auth.

/** Resolves an `authorization` header to the account it signs in; `401 authorization_expired` when there is none. */
export type WebsiteAuthenticator = (authorization: string | null) => Promise<string>;

/** What verifying a token needs: the Supabase project, a service key for Auth reads, and fetch. */
export type WebsiteAuthenticatorOptions = { supabaseUrl: string; serviceRoleKey: string; fetch: typeof fetch };

// A failed Auth or session-context read, as opposed to a rejected token; `origin` tells the log which failure it was.
class WebsiteAuthUnavailableError extends Error {
    override readonly name = "WebsiteAuthUnavailableError";
    readonly origin: string;

    constructor(cause: unknown) {
        super("website_auth_unavailable", { cause });
        this.origin = failureOrigin(cause);
    }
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

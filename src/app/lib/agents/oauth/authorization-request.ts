import { z } from "zod";
import { isRegisteredRedirect, loadOAuthClient, type OAuthClient } from "./client";
import { mcpResource } from "./metadata";

// The first half of the sign-in: what a client asks an administrator to approve, and the answer it gets back.

/** A checked request, ready for an administrator's decision. */
export type AuthorizationRequest = { client: OAuthClient; redirectUri: string; codeChallenge: string; state?: string };
/** A readable request, one refused to the client at its own address, or one with no address safe to answer. */
export type ParsedAuthorization =
    | { kind: "valid"; request: AuthorizationRequest }
    | { kind: "refused"; redirectTo: string }
    | { kind: "invalid"; message: string };

const requestRules = z.object({
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
    code_challenge_method: z.literal("S256"),
});

/** Checks an authorization request. Until the client and its address are known, problems stay on our page and never redirect. */
export async function parseAuthorizationRequest(query: URLSearchParams, origin: string, loadClient: typeof loadOAuthClient = loadOAuthClient): Promise<ParsedAuthorization> {
    const client = await loadClient(query.get("client_id") ?? "").catch(logUnreadable);
    if (client === undefined) return { kind: "invalid", message: "The app's description could not be read. Try connecting again in a moment." };
    if (client === null) return { kind: "invalid", message: "This app is not one the website trusts to connect agents. Use an agent key instead." };
    const redirectUri = query.get("redirect_uri") ?? "";
    if (!isRegisteredRedirect(client, redirectUri)) return { kind: "invalid", message: `${client.name} asked to return to an address it has not published.` };

    const state = query.get("state") ?? undefined;
    const refuse = (error: string): ParsedAuthorization => ({ kind: "refused", redirectTo: authorizationAnswer({ redirectUri, state }, origin, { error }) });
    if (query.get("resource") !== mcpResource(origin)) return refuse("invalid_target");
    if (query.get("response_type") !== "code") return refuse("unsupported_response_type");
    const rules = requestRules.safeParse(Object.fromEntries(query));
    if (!rules.success) return refuse("invalid_request");
    return { kind: "valid", request: { client, redirectUri, state, codeChallenge: rules.data.code_challenge } };
}

/** The client's address with our answer added: a code or an error, its `state`, and who answered (RFC 9207). */
export function authorizationAnswer({ redirectUri, state }: Pick<AuthorizationRequest, "redirectUri" | "state">, issuer: string, answer: { code: string } | { error: string }): string {
    const url = new URL(redirectUri);
    for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
    url.searchParams.set("iss", issuer);
    if (state !== undefined) url.searchParams.set("state", state);
    return url.href;
}

/** Logs a trusted client whose document cannot be read, and answers `undefined` for it (`null` means untrusted). */
function logUnreadable(error: unknown): undefined {
    console.error("OAuth client document could not be read", error);
}

import { createHash } from "node:crypto";
import { z } from "zod";
import type { AgentTokens, IssuedTokens, TokenHashes } from "../agent-access";
import { agentKeySha256, newAgentKey } from "../agent-key";
import { GRANT_TYPES, mcpResource } from "./metadata";

// The second half of the sign-in: a client swaps its code, and later each refresh token, for a new token pair.

/** Reads a code or refresh token as its hash, the only form the rest of the endpoint sees. */
const secretSha256 = z.string().transform((value, context) => {
    const sha256 = agentKeySha256(value);
    if (sha256 !== null) return sha256;
    context.addIssue("malformed");
    return z.NEVER;
});

const tokenRequest = z.discriminatedUnion("grant_type", [
    z.object({ grant_type: z.literal("authorization_code"), client_id: z.string(), code: secretSha256, redirect_uri: z.string(), code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/u) }),
    z.object({ grant_type: z.literal("refresh_token"), client_id: z.string(), refresh_token: secretSha256 }),
]);

/** Serves the OAuth token endpoint to public clients; only the hashes of what it hands out are stored. */
export function createAgentTokenEndpoint(tokens: AgentTokens): (request: Request) => Promise<Response> {
    return async (request) => {
        const form = new URLSearchParams(await request.text());
        const resource = form.get("resource");
        if (resource !== null && resource !== mcpResource(new URL(request.url).origin)) return refusal("invalid_target");
        if (!GRANT_TYPES.includes(form.get("grant_type") ?? "")) return refusal("unsupported_grant_type");
        const parsed = tokenRequest.safeParse(Object.fromEntries(form));
        if (!parsed.success) return refusal("invalid_request");

        const access = newAgentKey(), refresh = newAgentKey();
        const issued = await redeem(tokens, parsed.data, { accessSha256: agentKeySha256(access)!, refreshSha256: agentKeySha256(refresh)! });
        if (issued === null) return refusal("invalid_grant");
        return answer({ access_token: access, token_type: "Bearer", expires_in: issued.expiresInSeconds, refresh_token: refresh, scope: issued.scopes.join(" ") }, 200);
    };
}

/** Redeems the code or refresh token a request carries, already hashed by `tokenRequest`, for a new pair; null when it is not usable. */
function redeem(tokens: AgentTokens, request: z.infer<typeof tokenRequest>, pair: TokenHashes): Promise<IssuedTokens | null> {
    if (request.grant_type === "refresh_token") return tokens.refresh({ refreshSha256: request.refresh_token, clientId: request.client_id }, pair);
    // PKCE: only the client that started the sign-in knows the verifier behind the stored challenge.
    const codeChallenge = createHash("sha256").update(request.code_verifier).digest("base64url");
    return tokens.exchangeCode({ codeSha256: request.code, clientId: request.client_id, redirectUri: request.redirect_uri, codeChallenge }, pair);
}

/** An OAuth error answer; `invalid_grant` makes a client start a new sign-in. */
function refusal(error: "invalid_request" | "unsupported_grant_type" | "invalid_target" | "invalid_grant"): Response {
    return answer({ error }, 400);
}

/** A JSON answer no cache may keep, since it can carry tokens. */
function answer(body: object, status: number): Response {
    return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

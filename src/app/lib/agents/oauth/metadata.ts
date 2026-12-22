import { getOAuthProtectedResourceMetadataUrl, oauthMetadataResponse } from "@modelcontextprotocol/server";
import { AGENT_SCOPES } from "../agent-scopes";

// How an MCP client that knows only the endpoint URL finds the sign-in (docs/agent-access.md).

/** What a client may bring to the token endpoint. */
export const GRANT_TYPES = ["authorization_code", "refresh_token"];

/** The MCP endpoint's address, which tokens are issued for (RFC 8707); clients must send exactly this. */
export function mcpResource(origin: string): string {
    return `${origin}/api/mcp`;
}

/** The document a 401 from the MCP endpoint points clients to. */
export function mcpResourceMetadataUrl(origin: string): string {
    return getOAuthProtectedResourceMetadataUrl(new URL(mcpResource(origin)));
}

/** Answers both OAuth discovery documents. There is no registration endpoint: clients name themselves by a trusted metadata document. */
export function agentDiscoveryResponse(request: Request): Response {
    const { origin } = new URL(request.url);
    const response = oauthMetadataResponse(request, {
        resourceServerUrl: new URL(mcpResource(origin)),
        resourceName: "Bannerlord Coop admin tools",
        scopesSupported: [...AGENT_SCOPES],
        oauthMetadata: {
            issuer: origin,
            authorization_endpoint: `${origin}/admin/agents/connect`,
            token_endpoint: `${origin}/api/oauth/token`,
            response_types_supported: ["code"],
            grant_types_supported: GRANT_TYPES,
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
            scopes_supported: [...AGENT_SCOPES],
            client_id_metadata_document_supported: true,
            authorization_response_iss_parameter_supported: true,
        },
    });
    return response ?? new Response(null, { status: 404 });
}

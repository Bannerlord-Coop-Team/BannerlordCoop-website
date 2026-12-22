import { createMcpHandler, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo } from "@modelcontextprotocol/server";
import { sameOriginRequest } from "@/app/lib/auth/same-origin";
import type { AgentGate } from "./agent-access";
import { agentKeySha256 } from "./agent-key";
import { mcpResourceMetadataUrl } from "./oauth/metadata";
import { createAgentMcpServer, type AgentVpsManager } from "./vps-tools";

const MAX_REQUEST_BYTES = 64 * 1024;

/** Serves MCP over Streamable HTTP to agent keys and tokens only; anyone else learns just where to sign in.
 * It never reads cookies or Supabase sessions, so no other credential works here. */
export function createAgentMcpEndpoint({ gate, vps }: { gate: AgentGate; vps: AgentVpsManager }): (request: Request) => Promise<Response> {
    const handler = createMcpHandler(({ authInfo }) => {
        if (!authInfo) throw new Error("The request was not authenticated.");
        return createAgentMcpServer({ gate, vps, agentId: authInfo.clientId });
    }, {
        maxRequestBodySize: MAX_REQUEST_BYTES,
        // The SDK answers its own failures with a bare 500.
        onerror: (error) => console.error("Agent MCP request failed", error),
    });

    return async (request) => {
        // Agents are not browsers; refusing foreign origins blocks DNS rebinding, as MCP requires.
        if (!sameOriginRequest(request)) return Response.json({ error: "forbidden_origin" }, { status: 403 });
        const authenticate = requireBearerAuth({
            verifier: { verifyAccessToken: (token) => verifyAgentKey(gate, token) },
            resourceMetadataUrl: mcpResourceMetadataUrl(new URL(request.url).origin),
        });
        const auth = await authenticate(request);
        if (auth instanceof Response) return auth;
        return handler.fetch(request, { authInfo: auth });
    };
}

/** Resolves an agent key or access token to its live agent without passing it on; any other token is refused as invalid. */
async function verifyAgentKey(gate: AgentGate, token: string): Promise<AuthInfo> {
    const keySha256 = agentKeySha256(token);
    if (keySha256 === null) throw invalidKey();
    const agent = await gate.authenticate(keySha256).catch(logAndRethrow);
    if (agent === null) throw invalidKey();
    return { token: "", clientId: agent.id, scopes: [...agent.scopes], expiresAt: Math.floor(Date.parse(agent.expiresAt) / 1000) };
}

/** The one refusal for every unusable key or access token, so a caller cannot tell why. */
function invalidKey(): OAuthError {
    return new OAuthError(OAuthErrorCode.InvalidToken, "The agent key or access token is unknown, expired or revoked.");
}

/** Logs a check that failed to run, which the SDK would otherwise answer with a bare 500. */
function logAndRethrow(error: unknown): never {
    console.error("Agent authentication failed to run", error);
    throw error;
}

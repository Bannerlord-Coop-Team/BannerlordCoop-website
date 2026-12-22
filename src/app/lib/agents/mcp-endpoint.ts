import { createMcpHandler, OAuthError, OAuthErrorCode, requireBearerAuth, type AuthInfo } from "@modelcontextprotocol/server";
import { sameOriginRequest } from "@/app/lib/auth/same-origin";
import type { AgentGate } from "./agent-access";
import { agentKeySha256 } from "./agent-key";
import { createAgentMcpServer, type AgentVpsManager } from "./vps-tools";

const MAX_REQUEST_BYTES = 64 * 1024;

/** Serves MCP over Streamable HTTP to agent keys only. It never reads cookies or Supabase sessions, so no other credential works here. */
export function createAgentMcpEndpoint({ gate, vps }: { gate: AgentGate; vps: AgentVpsManager }): (request: Request) => Promise<Response> {
    const authenticate = requireBearerAuth({ verifier: { verifyAccessToken: (token) => verifyAgentKey(gate, token) } });
    const handler = createMcpHandler(({ authInfo }) => {
        if (!authInfo) throw new Error("The request was not authenticated.");
        return createAgentMcpServer({ gate, vps, agentId: authInfo.clientId });
    }, { maxRequestBodySize: MAX_REQUEST_BYTES });

    return async (request) => {
        // Agents are not browsers; refusing foreign origins blocks DNS rebinding, as MCP requires.
        if (!sameOriginRequest(request)) return Response.json({ error: "forbidden_origin" }, { status: 403 });
        const auth = await authenticate(request);
        if (auth instanceof Response) return auth;
        return handler.fetch(request, { authInfo: auth });
    };
}

/** Resolves a bearer token to its live agent without passing the key on; any other token is refused as invalid. */
async function verifyAgentKey(gate: AgentGate, token: string): Promise<AuthInfo> {
    const keySha256 = agentKeySha256(token);
    const agent = keySha256 === null ? null : await gate.authenticate(keySha256).catch((error: unknown) => {
        // The SDK answers any other failure with a bare 500.
        console.error("Agent key check failed", error);
        throw error;
    });
    if (agent === null) throw new OAuthError(OAuthErrorCode.InvalidToken, "The agent key is unknown, expired or revoked.");
    return { token: "", clientId: agent.id, scopes: [...agent.scopes], expiresAt: Math.floor(Date.parse(agent.expiresAt) / 1000) };
}

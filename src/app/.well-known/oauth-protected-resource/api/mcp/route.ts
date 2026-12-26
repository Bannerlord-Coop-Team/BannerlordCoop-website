import { agentDiscoveryResponse } from "@/app/lib/agents/oauth/metadata";

export const dynamic = "force-dynamic";

/** Describes the MCP endpoint and names this website as its sign-in server (RFC 9728). */
export function GET(request: Request): Response {
    return agentDiscoveryResponse(request);
}

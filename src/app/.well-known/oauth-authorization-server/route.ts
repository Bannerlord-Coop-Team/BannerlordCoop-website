import { agentDiscoveryResponse } from "@/app/lib/agents/oauth/metadata";

export const dynamic = "force-dynamic";

/** Describes how agents sign in to this website (RFC 8414). */
export function GET(request: Request): Response {
    return agentDiscoveryResponse(request);
}

import { createAgentGate } from "@/app/lib/agents/agent-access";
import { createAgentMcpEndpoint } from "@/app/lib/agents/mcp-endpoint";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { createHttpVpsManagerReads } from "@/app/lib/vps-manager/http-reads";
import { createHttpVpsManagerWrites } from "@/app/lib/vps-manager/http-writes";

export const dynamic = "force-dynamic";

/** Serves agent keys over MCP (docs/agent-access.md); without the website's own VPS Manager key, agent access is off. */
export async function POST(request: Request): Promise<Response> {
    const managerKey = process.env.VPS_MANAGER_AGENT_KEY;
    if (!managerKey) return Response.json({ error: "agent_access_disabled" }, { status: 503 });
    const manager = { configuredUrl: process.env.NEXT_PUBLIC_VPS_MANAGER_URL, accessToken: async () => managerKey };
    const endpoint = createAgentMcpEndpoint({
        gate: createAgentGate(getSupabaseAdminClient()),
        vps: { ...createHttpVpsManagerReads(manager), createOrder: createHttpVpsManagerWrites(manager).createOrder },
    });
    return endpoint(request);
}

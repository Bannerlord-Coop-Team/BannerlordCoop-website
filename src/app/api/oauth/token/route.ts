import { createAgentTokens } from "@/app/lib/agents/agent-access";
import { createAgentTokenEndpoint } from "@/app/lib/agents/oauth/token-endpoint";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Issues and refreshes the tokens of agents an administrator connected (docs/agent-access.md). */
export function POST(request: Request): Promise<Response> {
    return createAgentTokenEndpoint(createAgentTokens(getSupabaseAdminClient()))(request);
}

import { AgentActivity } from "@/app/components/admin/agents/AgentActivity";
import { AgentKeyList } from "@/app/components/admin/agents/AgentKeyList";
import { NewAgentKeyForm } from "@/app/components/admin/agents/NewAgentKeyForm";
import { createAgentKeyAdmin, type AgentOverview } from "@/app/lib/agents/agent-access";
import { hasAdminAccess } from "@/app/lib/auth/access";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import { getSupabaseAdminClient } from "@/app/lib/supabase/admin";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import { listAdminNames } from "@/app/lib/supabase/users";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Agent Access", description: "Scoped keys for AI agents." };
export const dynamic = "force-dynamic";

/** Loads the keys, their activity and administrator names; null when the agent tables cannot be read. */
async function loadAgents(): Promise<{ overview: AgentOverview; adminNames: Record<string, string> } | null> {
    try {
        const [overview, admins] = await Promise.all([
            createAgentKeyAdmin(getSupabaseAdminClient()).overview(),
            // Names are cosmetic; without them the page shows ids.
            listAdminNames().catch((error: unknown) => {
                console.error("Agent key administrator names failed to load", error);
                return [];
            }),
        ]);
        return { overview, adminNames: Object.fromEntries(admins.map(({ id, name }) => [id, name])) };
    } catch (error) {
        console.error("Agent keys failed to load", error);
        return null;
    }
}

/** Lets an administrator issue, review and revoke agent keys (docs/agent-access.md). */
export default async function AgentAccessPage() {
    const { user } = await getSupabaseServerViewer();
    if (!user) redirect(getLoginRedirect("/admin/agents", {}));
    if (!hasAdminAccess(user)) redirect("/");
    const loaded = await loadAgents();

    return (
        <main className="min-h-svh bg-background">
            <div className="site-container py-10 sm:py-14">
                <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">Delegated administration</p>
                <h1 className="mt-3 font-display text-4xl font-semibold text-foreground sm:text-5xl">Agent Access</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-foreground-muted">
                    Keys let an AI agent use a few admin tools over MCP at <code>/api/mcp</code> without signing in. A key can read VPS data or order
                    VPSs within a spend limit. It can never cancel, reinstall or pay, change roles or issue keys.
                </p>
                <div className="mt-8 grid gap-6">
                    <NewAgentKeyForm />
                    {loaded === null && <p role="alert" className="text-sm text-red-200">Agent keys could not be loaded.</p>}
                    {loaded && <AgentKeyList agents={loaded.overview.agents} adminNames={loaded.adminNames} />}
                    {loaded && <AgentActivity overview={loaded.overview} />}
                </div>
            </div>
        </main>
    );
}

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

/** Loads the keys and their activity; null when they cannot be read. */
async function loadOverview(): Promise<AgentOverview | null> {
    try {
        return await createAgentKeyAdmin(getSupabaseAdminClient()).overview();
    } catch (error) {
        console.error("Agent keys failed to load", error);
        return null;
    }
}

/** Loads administrator names by id; without them the page shows ids. */
async function loadAdminNames(): Promise<Record<string, string>> {
    try {
        return Object.fromEntries((await listAdminNames()).map(({ id, name }) => [id, name]));
    } catch (error) {
        console.error("Agent key administrator names failed to load", error);
        return {};
    }
}

/** Lets an administrator issue, review and revoke agent keys (docs/agent-access.md). */
export default async function AgentAccessPage() {
    const { user } = await getSupabaseServerViewer();
    if (!user) redirect(getLoginRedirect("/admin/agents", {}));
    if (!hasAdminAccess(user)) redirect("/");
    const [overview, adminNames] = await Promise.all([loadOverview(), loadAdminNames()]);

    return (
        <main className="min-h-svh bg-background">
            <div className="site-container py-10 sm:py-14">
                <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">Delegated administration</p>
                <h1 className="mt-3 font-display text-4xl font-semibold text-foreground sm:text-5xl">Agent Access</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-foreground-muted">
                    Agents use a few admin tools over MCP at <code>/api/mcp</code>. Give Claude or Codex that address and approve it here when
                    it opens your browser, or issue a key for an agent that runs unattended. An agent can read VPS data or order VPSs within a spend
                    limit. It can never cancel, reinstall or pay, change roles or connect other agents.
                </p>
                <div className="mt-8 grid gap-6">
                    <NewAgentKeyForm />
                    {overview === null && <p role="alert" className="text-sm text-red-200">Agent keys could not be loaded.</p>}
                    {overview && <AgentKeyList agents={overview.agents} adminNames={adminNames} />}
                    {overview && <AgentActivity overview={overview} />}
                </div>
            </div>
        </main>
    );
}

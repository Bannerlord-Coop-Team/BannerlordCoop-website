import { ConnectAgentForm } from "@/app/components/admin/agents/ConnectAgentForm";
import { parseAuthorizationRequest } from "@/app/lib/agents/oauth/authorization-request";
import { isLoopbackRedirect } from "@/app/lib/agents/oauth/client";
import { hasAdminAccess } from "@/app/lib/auth/access";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import { servedOrigin } from "@/app/lib/auth/same-origin";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

// No title: metadata is sent before the administrator check, so it would tell a member that this page exists.
export const metadata: Metadata = { robots: { index: false } };
export const dynamic = "force-dynamic";

type ConnectAgentPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The sign-in an MCP client opens: an administrator approves or denies it, and for any other member the page does not exist. */
export default async function ConnectAgentPage({ searchParams }: ConnectAgentPageProps) {
    const params = await searchParams;
    const { user } = await getSupabaseServerViewer();
    if (!user) redirect(getLoginRedirect("/admin/agents/connect", params));
    if (!hasAdminAccess(user)) notFound();

    const query = new URLSearchParams(Object.entries(params).flatMap(([name, value]) => [value ?? []].flat().map((item) => [name, item])));
    const parsed = await parseAuthorizationRequest(query, servedOrigin(await headers()));
    if (parsed.kind === "refused") redirect(parsed.redirectTo);

    return (
        <main className="min-h-svh bg-background">
            <div className="site-container max-w-3xl py-10 sm:py-14">
                <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">Delegated administration</p>
                <h1 className="mt-3 font-display text-4xl font-semibold text-foreground">Connect an agent</h1>
                {parsed.kind === "invalid" && <p role="alert" className="mt-4 text-sm text-red-200">{parsed.message}</p>}
                {parsed.kind === "valid" && (
                    <>
                        <p className="mt-4 text-sm leading-6 text-foreground-muted">
                            <strong className="text-foreground">{parsed.request.client.name}</strong> ({new URL(parsed.request.client.id).hostname}) wants to use
                            admin tools as an agent you are responsible for. It gets only what you allow here, never your own access, and you can revoke it at any time.
                        </p>
                        <p className="mt-3 text-sm leading-6 text-foreground-muted">
                            Approving returns you to <strong className="text-foreground">{new URL(parsed.request.redirectUri).host}</strong>
                            {isLoopbackRedirect(parsed.request.redirectUri) && ", a program on this computer"}. Approve only if you just started this connection yourself.
                        </p>
                        <ConnectAgentForm clientName={parsed.request.client.name} query={query.toString()} />
                    </>
                )}
            </div>
        </main>
    );
}

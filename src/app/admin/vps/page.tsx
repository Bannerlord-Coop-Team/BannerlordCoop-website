import { VpsManagerPage } from "@/app/components/admin/vps-manager/VpsManagerPage";
import { hasAdminAccess } from "@/app/lib/auth/access";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import { listAdminNames, type AdminName } from "@/app/lib/supabase/users";
import { AUDIT_VIEW } from "@/app/lib/vps-manager/audit";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
    title: "VPS Manager",
    description: "Vendor VPS inventory, costs and invoices.",
};

export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Administrator names for the audit log, or null when they cannot be read, so the log still shows user ids (UI7). */
async function auditAdminNames(): Promise<AdminName[] | null> {
    try {
        return await listAdminNames();
    } catch (error) {
        console.error("VPS audit administrator names failed to load", error);
        return null;
    }
}

/** Shows the VPS pages only to a signed-in `Admin`, whose browser session token the cards send to the manager (UI1, API2);
 * only the Audit tab loads administrator names (UI7). */
export default async function VpsAdminPage({ searchParams }: PageProps) {
    const params = await searchParams;
    const { user } = await getSupabaseServerViewer();
    if (!user) redirect(getLoginRedirect("/admin/vps", params));
    if (!hasAdminAccess(user)) redirect("/");
    const admins = params.view === AUDIT_VIEW ? await auditAdminNames() : null;

    return (
        <main className="min-h-svh bg-background">
            <div className="site-container py-10 sm:py-14">
                <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">Managed hosting vendors</p>
                <h1 className="mt-3 font-display text-4xl font-semibold text-foreground sm:text-5xl">VPS Manager</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-foreground-muted">
                    Inventory, run-rate, spend, invoices and orders read live from each vendor through the VPS Manager, with lifecycle actions and
                    an audit log. Each card loads and fails on its own.
                </p>
                <VpsManagerPage view={params.view} admins={admins} />
            </div>
        </main>
    );
}

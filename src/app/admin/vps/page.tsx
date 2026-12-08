import { VpsManagerPage } from "@/app/components/admin/vps-manager/VpsManagerPage";
import { hasAdminAccess } from "@/app/lib/auth/access";
import { getLoginRedirect } from "@/app/lib/auth/redirect";
import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
    title: "VPS Manager",
    description: "Vendor VPS inventory, costs and invoices.",
};

export const dynamic = "force-dynamic";

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Shows the VPS pages only to a signed-in `Admin`, whose browser session token the cards send to the manager (UI1, API2). */
export default async function VpsAdminPage({ searchParams }: PageProps) {
    const params = await searchParams;
    const { user } = await getSupabaseServerViewer();
    if (!user) redirect(getLoginRedirect("/admin/vps", params));
    if (!hasAdminAccess(user)) redirect("/");

    return (
        <main className="min-h-svh bg-background">
            <div className="site-container py-10 sm:py-14">
                <p className="font-label text-xs font-semibold uppercase tracking-[0.22em] text-gold">Managed hosting vendors</p>
                <h1 className="mt-3 font-display text-4xl font-semibold text-foreground sm:text-5xl">VPS Manager</h1>
                <p className="mt-3 max-w-3xl text-sm leading-6 text-foreground-muted">
                    Inventory, run-rate, spend and invoices read live from each vendor through the VPS Manager. Each card loads and fails on its own.
                </p>
                <VpsManagerPage view={params.view} />
            </div>
        </main>
    );
}

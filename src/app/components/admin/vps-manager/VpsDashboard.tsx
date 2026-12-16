"use client";

import { Activity, CircleDollarSign, LoaderCircle, ScrollText, Server, ShoppingCart } from "lucide-react";
import { useState, type ReactNode } from "react";
import { AdminViewTabs, type AdminViewTab } from "@/app/components/admin/AdminViewTabs";
import type { AdminName } from "@/app/lib/supabase/users";
import { AUDIT_VIEW } from "@/app/lib/vps-manager/audit";
import { canWrite, declaring } from "@/app/lib/vps-manager/capabilities";
import { defaultMonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ActualSpendCard } from "./ActualSpendCard";
import { AuditCard } from "./AuditCard";
import { BalanceCard } from "./BalanceCard";
import { InventoryCard } from "./InventoryCard";
import { InvoicesCard } from "./InvoicesCard";
import { MonthRangePicker } from "./MonthRangePicker";
import { NewOrderCard } from "./NewOrderCard";
import { OrdersCard } from "./OrdersCard";
import { OrphansCard } from "./OrphansCard";
import { ProviderStatusCard } from "./ProviderStatusCard";
import { RunRateCard } from "./RunRateCard";
import { providersRead } from "./read-definitions";
import { useReads, type SourceState } from "./use-reads";

// The page's tabs; the first is shown for a missing or unknown `?view=`.
const TABS = [
    { view: "status", label: "Status", icon: Activity },
    { view: "costs", label: "Costs", icon: CircleDollarSign },
    { view: "inventory", label: "Inventory", icon: Server },
    { view: "orders", label: "Orders", icon: ShoppingCart },
    { view: AUDIT_VIEW, label: "Audit", icon: ScrollText },
] as const satisfies readonly AdminViewTab<string>[];

/** Mounts only the `view` tab's cards, so hidden tabs make no vendor reads; per-provider cards wait for the provider list, only enabled providers
 * get them, and the read-only switch it reports hides every write control (PRV3). `admins` names the audit log's users, loaded only for the Audit tab (UI7). */
export function VpsDashboard({ view, admins = null }: { view?: string | string[]; admins?: readonly AdminName[] | null }) {
    const active = TABS.find((tab) => tab.view === view)?.view ?? TABS[0].view;
    const { data: [list], sources: [providers] } = useReads([providersRead]);
    const [spendRange, setSpendRange] = useState(() => defaultMonthRange());
    const enabled = list?.items.filter((provider) => provider.enabled) ?? [];
    // Cards mount only once the list has loaded, so the fallback is never shown.
    const readOnly = list?.readOnly ?? true;
    const ordering = declaring(enabled, "order");
    const withBalance = declaring(enabled, "account_balance");

    return (
        <>
            <AdminViewTabs baseHref="/admin/vps" label="VPS Manager" tabs={TABS} active={active} />
            <div className="mt-8 grid gap-6">
                {active === "status" && <ProviderStatusCard />}
                {active === "costs" && <Section title="Costs" providers={providers}>
                    <RunRateCard providers={enabled} />
                    {withBalance.length > 0 && <BalanceCard providers={withBalance} />}
                    <MonthRangePicker range={spendRange} onChange={setSpendRange} />
                    <ActualSpendCard providers={enabled} range={spendRange} />
                    {declaring(enabled, "invoices").map((provider) => <InvoicesCard key={provider.id} provider={provider} range={spendRange} readOnly={readOnly} />)}
                </Section>}
                {active === "inventory" && <Section title="Inventory" providers={providers}>
                    <OrphansCard providers={list?.items ?? []} />
                    {enabled.map((provider) => <InventoryCard key={provider.id} provider={provider} readOnly={readOnly} />)}
                </Section>}
                {active === "orders" && <Section title="Orders" providers={providers}>
                    {ordering.length === 0 && <p className="text-sm text-foreground-muted">No enabled provider supports ordering.</p>}
                    {ordering.map((provider) => <ProviderOrders key={provider.id} provider={provider} readOnly={readOnly} />)}
                </Section>}
                {active === AUDIT_VIEW && <AuditCard admins={admins} />}
            </div>
        </>
    );
}

/** One ordering provider's new-order form, none under read-only (PRV3), above its open orders (ORD1–ORD5). */
function ProviderOrders({ provider, readOnly }: { provider: ProviderStatus; readOnly: boolean }) {
    return <>{canWrite(provider, "order", readOnly) && <NewOrderCard provider={provider} />}<OrdersCard provider={provider} /></>;
}

/** A titled group of provider-dependent cards: a spinner until the provider list loads, its error and retry if it fails. */
function Section({ title, providers, children }: { title: string; providers: SourceState; children: ReactNode }) {
    return (
        <section aria-label={title} className="grid gap-6">
            <h2 className="font-display text-3xl font-semibold text-foreground">{title}</h2>
            <SectionBody providers={providers}>{children}</SectionBody>
        </section>
    );
}

/** Renders the section's cards once the provider list is loaded, else its loading or failed state. */
function SectionBody({ providers, children }: { providers: SourceState; children: ReactNode }) {
    if (providers.hasData) return <>{children}</>;
    if (providers.error) {
        return (
            <p role="alert" className="text-sm text-red-200">
                The provider list failed to load ({providers.error.message}).{" "}
                <button type="button" className="underline" onClick={providers.retry} disabled={providers.isFetching}>Retry</button>
            </p>
        );
    }
    return <p role="status" className="flex items-center gap-2 text-sm text-foreground-muted"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Waiting for the provider list…</p>;
}

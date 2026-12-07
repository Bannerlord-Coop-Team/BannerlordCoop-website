"use client";

import { LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { defaultMonthRange } from "@/app/lib/vps-manager/months";
import { ActualSpendCard } from "./ActualSpendCard";
import { BudgetCard } from "./BudgetCard";
import { InventoryCard } from "./InventoryCard";
import { InvoicesCard } from "./InvoicesCard";
import { MonthRangePicker } from "./MonthRangePicker";
import { ProviderStatusCard } from "./ProviderStatusCard";
import { RunRateCard } from "./RunRateCard";
import { providersRead } from "./read-definitions";
import { useReads, type SourceState } from "./use-reads";

/** Lays out the VPS cards; per-provider cards wait for the provider list, and only enabled providers get them (PRV3). */
export function VpsDashboard() {
    const { data: [list], sources: [providers] } = useReads([providersRead]);
    const [spendRange, setSpendRange] = useState(() => defaultMonthRange());
    const enabled = list?.items.filter((provider) => provider.enabled) ?? [];

    return (
        <div className="mt-8 grid gap-6">
            <ProviderStatusCard />
            <Section title="Costs" providers={providers}>
                <div className="grid gap-6 lg:grid-cols-2">
                    <BudgetCard providers={enabled} />
                    <RunRateCard providers={enabled} />
                </div>
                <MonthRangePicker range={spendRange} onChange={setSpendRange} />
                <ActualSpendCard providers={enabled} range={spendRange} />
                {enabled.filter((provider) => provider.capabilities.includes("invoices"))
                    .map((provider) => <InvoicesCard key={provider.id} provider={provider} range={spendRange} />)}
            </Section>
            <Section title="Inventory" providers={providers}>
                {enabled.map((provider) => <InventoryCard key={provider.id} provider={provider} />)}
            </Section>
        </div>
    );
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

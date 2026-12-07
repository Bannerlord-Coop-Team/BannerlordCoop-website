"use client";

import { LoaderCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { defaultMonthRange } from "@/app/lib/vps-manager/months";
import { ActualSpendCard } from "./ActualSpendCard";
import { BudgetCard } from "./BudgetCard";
import { InventoryCard } from "./InventoryCard";
import { InvoicesCard } from "./InvoicesCard";
import { ProviderStatusCard } from "./ProviderStatusCard";
import { RunRateCard } from "./RunRateCard";
import { providersRead } from "./read-definitions";
import { useReads, useVpsReadDependencies } from "./use-reads";

/** Lays out the VPS cards; per-provider cards wait for the provider list, and only enabled providers get them (PRV3). */
export function VpsDashboard() {
    const dependencies = useVpsReadDependencies();
    const { data: [list], sources: [source] } = useReads([providersRead(dependencies)]);
    const [defaultRange] = useState(() => defaultMonthRange());
    const [spendRange, setSpendRange] = useState(defaultRange);
    const enabled = list?.items.filter((provider) => provider.enabled) ?? [];

    return (
        <div className="mt-8 grid gap-6">
            <ProviderStatusCard />
            <Section title="Costs" waiting={!list} failed={source.error !== null}>
                <div className="grid gap-6 lg:grid-cols-2">
                    <BudgetCard providers={enabled} range={defaultRange} />
                    <RunRateCard providers={enabled} range={defaultRange} />
                </div>
                <ActualSpendCard providers={enabled} range={spendRange} onRangeChange={setSpendRange} />
                {enabled.filter((provider) => provider.capabilities.includes("invoices"))
                    .map((provider) => <InvoicesCard key={provider.id} provider={provider} range={spendRange} />)}
            </Section>
            <Section title="Inventory" waiting={!list} failed={source.error !== null}>
                {enabled.map((provider) => <InventoryCard key={provider.id} provider={provider} />)}
            </Section>
        </div>
    );
}

/** A titled group of provider-dependent cards, with a placeholder until the provider list is available. */
function Section({ title, waiting, failed, children }: { title: string; waiting: boolean; failed: boolean; children: ReactNode }) {
    return (
        <section aria-label={title} className="grid gap-6">
            <h2 className="font-display text-3xl font-semibold text-foreground">{title}</h2>
            {waiting && failed && <p className="text-sm text-foreground-muted">These cards need the provider list; retry it in Provider status.</p>}
            {waiting && !failed && <p role="status" className="flex items-center gap-2 text-sm text-foreground-muted"><LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> Waiting for the provider list…</p>}
            {!waiting && children}
        </section>
    );
}

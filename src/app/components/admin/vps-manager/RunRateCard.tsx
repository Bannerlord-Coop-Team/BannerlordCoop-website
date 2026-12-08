"use client";

import { runRatePerSlot, totalRunRateMicrocents } from "@/app/lib/vps-manager/expenses";
import { joinRegistration } from "@/app/lib/vps-manager/inventory-join";
import type { ExpenseSummary, ProviderStatus, VpsList } from "@/app/lib/vps-manager/types";
import type { ControlPlaneHost } from "../../../../../supabase/functions/_shared/registered-vps-inventory";
import { ReadCard } from "./ReadCard";
import { controlPlaneHostsRead, currentExpensesRead, inventoryRead } from "./read-definitions";
import { Amount, cellClass, PartialTotalsNote, regionLabel, TableHead, tableClass } from "./presentation";
import { mergeReads, useProviderReads, useReads } from "./use-reads";

const COLUMNS = ["Provider", "Region", "VPSs", "Monthly", "Occupied slots", "Per occupied slot"];

/** Current monthly run-rate by provider and region, with run-rate per occupied CP slot (EXP2, EXP4). */
export function RunRateCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const expenses = useProviderReads(providers, currentExpensesRead);
    const inventory = useProviderReads(providers, inventoryRead);
    const hosts = useReads([controlPlaneHostsRead]);
    const { sources, refresh } = mergeReads(expenses, inventory, hosts);
    const loaded = expenses.items.flatMap(({ data }) => (data ? [data] : []));

    return (
        <ReadCard title="Run-rate" sources={sources} onRefresh={refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {expenses.items.map(({ provider, data }) => (
                            <ProviderRunRateRows key={provider.id} provider={provider} summary={data} inventory={inventory.items.find((item) => item.provider.id === provider.id)?.data} hosts={hosts.data[0]} />
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-3 text-sm text-foreground">Total <Amount microcents={totalRunRateMicrocents(loaded)} /> per month</p>
            {loaded.length < providers.length && <PartialTotalsNote />}
        </ReadCard>
    );
}

/** One provider's region rows; per-slot values appear once its inventory and the CP host list are both loaded. */
function ProviderRunRateRows({ provider, summary, inventory, hosts }: {
    provider: ProviderStatus;
    summary: ExpenseSummary | undefined;
    inventory: VpsList | undefined;
    hosts: ControlPlaneHost[] | undefined;
}) {
    if (!summary) return null;
    const registered = inventory && hosts ? joinRegistration(inventory.items, hosts) : null;
    return runRatePerSlot(summary.runRate, registered).map((row) => (
        <tr key={`${provider.id}:${row.regionId ?? ""}`}>
            <td className={cellClass}>{provider.displayName}</td>
            <td className={cellClass}>{regionLabel(row.regionId)}</td>
            <td className={cellClass}>{row.vpsCount}</td>
            <td className={cellClass}><Amount microcents={row.monthlyMicrocents} manual={row.manual} /></td>
            <td className={cellClass}>{row.occupiedSlots ?? "Unknown"}</td>
            <td className={cellClass}>{row.perSlotMicrocents === null ? "—" : <Amount microcents={row.perSlotMicrocents} manual={row.manual} />}</td>
        </tr>
    ));
}

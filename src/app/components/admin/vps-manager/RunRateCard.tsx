"use client";

import { joinRegistration, runRatePerSlot } from "@/app/lib/vps-manager/inventory-join";
import { sumMicrocents } from "@/app/lib/vps-manager/money";
import type { MonthRange } from "@/app/lib/vps-manager/months";
import type { CpHost, ExpenseSummary, ProviderStatus, VpsList } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { cpHostsRead, expensesRead, inventoryRead } from "./read-definitions";
import { Amount, cellClass, regionLabel, tableClass, tableHeadClass } from "./presentation";
import { useReads, useVpsReadDependencies } from "./use-reads";

/** Current monthly run-rate by provider and region, with run-rate per occupied CP slot (EXP2, EXP4). */
export function RunRateCard({ providers, range }: { providers: readonly ProviderStatus[]; range: MonthRange }) {
    const dependencies = useVpsReadDependencies();
    const expenses = useReads(providers.map((provider) => expensesRead(dependencies, provider, range)));
    const inventory = useReads(providers.map((provider) => inventoryRead(dependencies, provider)));
    const cpHosts = useReads([cpHostsRead(dependencies)]);
    const refresh = () => {
        expenses.refresh();
        inventory.refresh();
        cpHosts.refresh();
    };
    const loaded = expenses.data.filter((summary) => summary !== undefined);
    const total = sumMicrocents(loaded.flatMap((summary) => summary.runRate.map((row) => row.monthly.amountMicrocents)));

    return (
        <ReadCard title="Run-rate" sources={[...expenses.sources, ...inventory.sources, ...cpHosts.sources]} onRefresh={refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <thead className={tableHeadClass}>
                        <tr><th className={cellClass}>Provider</th><th className={cellClass}>Region</th><th className={cellClass}>VPSs</th><th className={cellClass}>Monthly</th><th className={cellClass}>Occupied slots</th><th className={cellClass}>Per occupied slot</th></tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                        {providers.map((provider, index) => (
                            <ProviderRunRateRows key={provider.id} provider={provider} summary={expenses.data[index]} inventory={inventory.data[index]} hosts={cpHosts.data[0]} />
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-3 text-sm text-foreground">
                Total <Amount microcents={total} /> per month
                {loaded.length < providers.length && <span className="text-foreground-muted"> (excludes providers whose expenses have not loaded)</span>}
            </p>
        </ReadCard>
    );
}

/** One provider's region rows; per-slot values appear once its inventory and the CP host list are both loaded. */
function ProviderRunRateRows({ provider, summary, inventory, hosts }: {
    provider: ProviderStatus;
    summary: ExpenseSummary | undefined;
    inventory: VpsList | undefined;
    hosts: CpHost[] | undefined;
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

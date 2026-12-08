"use client";

import { runRateCsv } from "@/app/lib/vps-manager/csv";
import { providerRunRate, totalRunRateMicrocents } from "@/app/lib/vps-manager/expenses";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { CsvExportButton } from "./CsvExportButton";
import { ReadCard } from "./ReadCard";
import { controlPlaneHostsRead, currentExpensesRead, inventoryRead } from "./read-definitions";
import { Amount, cellClass, PartialTotalsNote, regionLabel, TableHead, tableClass } from "./presentation";
import { mergeReads, useProviderReads, useReads } from "./use-reads";

const COLUMNS = ["Provider", "Region", "VPSs", "Monthly", "Occupied slots", "Per occupied slot"];

/** Current monthly run-rate by provider and region, with run-rate per occupied CP slot, exportable as CSV (EXP2, EXP4, EXP6). */
export function RunRateCard({ providers }: { providers: readonly ProviderStatus[] }) {
    const expenses = useProviderReads(providers, currentExpensesRead);
    const inventory = useProviderReads(providers, inventoryRead);
    const hosts = useReads([controlPlaneHostsRead]);
    const { sources, refresh } = mergeReads(expenses, inventory, hosts);
    const loaded = expenses.items.flatMap(({ provider, data }) => (data ? [{ provider, summary: data }] : []));
    const inventoryOf = (provider: ProviderStatus) => inventory.items.find((item) => item.provider.id === provider.id)?.data;
    const rows = loaded.flatMap(({ provider, summary }) => providerRunRate(provider, summary, inventoryOf(provider), hosts.data[0]));

    return (
        <ReadCard title="Run-rate" sources={sources} onRefresh={refresh}>
            <CsvExportButton filename="vps-run-rate.csv" csv={() => runRateCsv(rows)} sources={sources} />
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={COLUMNS} />
                    <tbody className="divide-y divide-white/10">
                        {rows.map((row) => (
                            <tr key={`${row.providerId}:${row.regionId ?? ""}`}>
                                <td className={cellClass}>{row.providerName}</td>
                                <td className={cellClass}>{regionLabel(row.regionId)}</td>
                                <td className={cellClass}>{row.vpsCount}</td>
                                <td className={cellClass}><Amount microcents={row.monthlyMicrocents} manual={row.manual} /></td>
                                <td className={cellClass}>{row.occupiedSlots ?? "Unknown"}</td>
                                <td className={cellClass}>{row.perSlotMicrocents === null ? "—" : <Amount microcents={row.perSlotMicrocents} manual={row.manual} />}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            <p className="mt-3 text-sm text-foreground">Total <Amount microcents={totalRunRateMicrocents(loaded.map(({ summary }) => summary))} /> per month</p>
            {loaded.length < providers.length && <PartialTotalsNote />}
        </ReadCard>
    );
}

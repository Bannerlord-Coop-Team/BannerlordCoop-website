"use client";

import type { MonthRange } from "@/app/lib/vps-manager/months";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { ReadCard } from "./ReadCard";
import { invoicesRead } from "./read-definitions";
import { Amount, cellClass, tableClass, tableHeadClass } from "./presentation";
import { useReads, useVpsReadDependencies } from "./use-reads";

/** One provider's invoices for the picked month range; shown only for providers declaring `invoices` (BIL1, PRV2). */
export function InvoicesCard({ provider, range }: { provider: ProviderStatus; range: MonthRange }) {
    const dependencies = useVpsReadDependencies();
    const { data: [list], sources, refresh } = useReads([invoicesRead(dependencies, provider, range)]);

    return (
        <ReadCard title={`${provider.displayName} invoices, ${range.from} to ${range.to}`} sources={sources} onRefresh={refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <thead className={tableHeadClass}>
                        <tr><th className={cellClass}>Number</th><th className={cellClass}>Issued</th><th className={cellClass}>Due</th><th className={cellClass}>Amount</th><th className={cellClass}>Amount due</th><th className={cellClass}>Status</th><th className={cellClass}>VPSs</th></tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                        {list?.items.map((invoice) => (
                            <tr key={invoice.id}>
                                <td className={`${cellClass} font-mono text-xs`}>{invoice.number}</td>
                                <td className={cellClass}>{invoice.issuedOn}</td>
                                <td className={cellClass}>{invoice.dueOn ?? "—"}</td>
                                <td className={cellClass}><Amount microcents={invoice.amount.amountMicrocents} /></td>
                                <td className={cellClass}><Amount microcents={invoice.amountDue.amountMicrocents} /></td>
                                <td className={`${cellClass} ${invoice.status === "overdue" ? "text-red-200" : ""}`}>{invoice.status}</td>
                                <td className={`${cellClass} font-mono text-xs`}>{invoice.vpsIds.join(", ") || "—"}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {list?.items.length === 0 && <p className="py-6 text-center text-sm text-foreground-muted">No invoices in this range.</p>}
            </div>
        </ReadCard>
    );
}

"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import type { MonthRange } from "@/app/lib/vps-manager/months";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { InvoicePdfButton } from "./InvoicePdfButton";
import { ReadCard } from "./ReadCard";
import { invoicesRead } from "./read-definitions";
import { Amount, cellClass, TableHead, tableClass } from "./presentation";
import { useReads } from "./use-reads";

const COLUMNS = ["Number", "Issued", "Due", "Amount", "Amount due", "Status", "VPSs"];

/** One provider's invoices for the picked month range; shown only for providers declaring `invoices`, with a PDF
 * download only for those declaring `invoice_pdf` (BIL1, BIL2, PRV2). */
export function InvoicesCard({ provider, range }: { provider: ProviderStatus; range: MonthRange }) {
    const { data: [list], sources, refresh } = useReads([invoicesRead(provider, range)]);
    const hasPdf = provider.capabilities.includes("invoice_pdf");

    return (
        <ReadCard title={`${provider.displayName} invoices, ${range.from} to ${range.to}`} sources={sources} onRefresh={refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={hasPdf ? [...COLUMNS, "PDF"] : COLUMNS} />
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
                                {hasPdf && <td className={cellClass}><InvoicePdfButton providerId={provider.id} invoiceId={invoice.id} number={invoice.number} /></td>}
                            </tr>
                        ))}
                    </tbody>
                </table>
                {list?.items.length === 0 && <Empty>No invoices in this range.</Empty>}
            </div>
        </ReadCard>
    );
}

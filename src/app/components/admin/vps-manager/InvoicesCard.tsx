"use client";

import { Empty } from "@/app/components/admin/ControlPlanePresentation";
import { canWrite, declares } from "@/app/lib/vps-manager/capabilities";
import type { MonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";
import type { ProviderStatus } from "@/app/lib/vps-manager/types";
import { InvoicePdfButton } from "./InvoicePdfButton";
import { ReadCard } from "./ReadCard";
import { invoicesRead } from "./read-definitions";
import { Amount, cellClass, TableHead, tableClass } from "./presentation";
import { PayInvoice } from "./PayInvoice";
import { useReads } from "./use-reads";

const COLUMNS = ["Number", "Issued", "Due", "Amount", "Amount due", "Status", "VPSs"];

/** One provider's invoices for the picked month range; shown only for providers declaring `invoices` (BIL1, PRV2), with a PDF
 * column for providers declaring `invoice_pdf` (BIL2) and a Pay column for those declaring `pay` unless read-only (BIL3, PRV3). */
export function InvoicesCard({ provider, range, readOnly }: { provider: ProviderStatus; range: MonthRange; readOnly: boolean }) {
    const { data: [list], sources, refresh } = useReads([invoicesRead(provider, range)]);
    const hasPdf = declares(provider, "invoice_pdf");
    const payable = canWrite(provider, "pay", readOnly);
    const columns = [...COLUMNS, ...(hasPdf ? ["PDF"] : []), ...(payable ? ["Pay"] : [])];

    return (
        <ReadCard title={`${provider.displayName} invoices, ${range.from} to ${range.to}`} sources={sources} onRefresh={refresh}>
            <div className="overflow-x-auto">
                <table className={tableClass}>
                    <TableHead columns={columns} />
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
                                {payable && <td className={cellClass}><PayInvoice provider={provider} invoice={invoice} refreshInvoices={refresh} /></td>}
                            </tr>
                        ))}
                    </tbody>
                </table>
                {list?.items.length === 0 && <Empty>No invoices in this range.</Empty>}
            </div>
        </ReadCard>
    );
}

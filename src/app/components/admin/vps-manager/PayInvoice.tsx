"use client";

import { useState } from "react";
import { formatUsdMicrocents, matchesUsdText } from "@/app/lib/vps-manager/money";
import type { Invoice, PaymentResult } from "@/app/lib/vps-manager/types";
import { ActionForm, actionButtonClass, OutcomeNotice } from "./ActionForm";
import { useVpsAction } from "./use-action";
import { useVpsReadDependencies } from "./use-reads";

type PayIntent = { invoiceId: string; expectedAmountMicrocents: number; reason: string };

// Where the vendor took the money from (BIL3).
const PAID_FROM: Record<NonNullable<PaymentResult["paidFrom"]>, string> = { credit: "account credit", payment_method: "the registered payment method" };

/** Whether an invoice still owes money, so it can be paid. */
export function isPayable(invoice: Invoice): boolean {
    return (invoice.status === "unpaid" || invoice.status === "overdue") && invoice.amountDue.amountMicrocents > 0;
}

/** Pays one unpaid invoice after typed confirmation of its amount due (BIL3), then re-reads the invoices (UI6). */
export function PayInvoice({ providerId, invoice, refreshInvoices }: { providerId: string; invoice: Invoice; refreshInvoices: () => Promise<void> }) {
    const { writes } = useVpsReadDependencies();
    const [open, setOpen] = useState(false);
    const pay = useVpsAction((intent: PayIntent, key) => writes.payInvoice({ providerId, ...intent }, key), refreshInvoices);
    const amount = invoice.amountDue.amountMicrocents;

    /** Pays exactly the amount shown; the manager refuses it if the vendor's amount due has changed. */
    async function submit(reason: string) {
        const outcome = await pay.run({ invoiceId: invoice.id, expectedAmountMicrocents: amount, reason });
        if (outcome.kind !== "refused") setOpen(false);
    }

    return (
        <div className="grid gap-2">
            {isPayable(invoice) && !open && <button type="button" className={actionButtonClass} disabled={pay.pending} onClick={() => setOpen(true)}>Pay</button>}
            {open && (
                <ActionForm
                    label={`Pay invoice ${invoice.number}`}
                    confirm={{ prompt: `Type ${formatUsdMicrocents(amount)} to pay it`, matches: (typed) => matchesUsdText(typed, amount) }}
                    submitLabel="Pay"
                    pending={pay.pending}
                    onSubmit={(reason) => void submit(reason)}
                    onCancel={() => setOpen(false)}
                />
            )}
            <OutcomeNotice outcome={pay.outcome} applied={paymentText} check="the amount due shown is zero once it was paid; paying again is then refused." />
        </div>
    );
}

/** Describes a payment: where the money came from, or that the invoice was already paid (BIL3). */
function paymentText(result: PaymentResult): string {
    if (!result.changed || result.paidFrom === null) return "Already paid; nothing was charged.";
    return `Paid from ${PAID_FROM[result.paidFrom]}.`;
}

"use client";

import { useState } from "react";
import type { MonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";
import { formatUsdMicrocents, matchesUsdText } from "@/app/lib/vps-manager/money";
import type { Invoice, PaymentResult, ProviderStatus } from "@/app/lib/vps-manager/types";
import { ActionForm, OutcomeNotice } from "./ActionForm";
import { useVpsPorts } from "./ports";
import { actionButtonClass } from "./presentation";
import { balanceRead, invoicesRead } from "./read-definitions";
import { useVpsAction } from "./use-action";
import { useRefreshReads, type ReadFactory } from "./use-reads";

type PayIntent = { invoiceId: string; expectedAmountMicrocents: number; reason: string };

// Where the vendor took the money from (BIL3).
const PAID_FROM: Record<NonNullable<PaymentResult["paidFrom"]>, string> = { credit: "account credit", payment_method: "the registered payment method" };

/** Whether an invoice still owes money, so it can be paid. */
export function isPayable(invoice: Invoice): boolean {
    return (invoice.status === "unpaid" || invoice.status === "overdue") && invoice.amountDue.amountMicrocents > 0;
}

/** The reads a payment changes: the invoices, and the account credit it may be paid from (UI6, BIL4). */
function affectedByPayment(provider: ProviderStatus, range: MonthRange): ReadFactory<unknown>[] {
    const invoices = invoicesRead(provider, range);
    if (!provider.capabilities.includes("account_balance")) return [invoices];
    return [invoices, balanceRead(provider)];
}

/** Pays one unpaid invoice after typed confirmation of its amount due (BIL3), then re-reads what it changed (UI6). */
export function PayInvoice({ provider, range, invoice }: { provider: ProviderStatus; range: MonthRange; invoice: Invoice }) {
    const { writes } = useVpsPorts();
    const [open, setOpen] = useState(false);
    const refreshAffected = useRefreshReads(affectedByPayment(provider, range));
    const pay = useVpsAction((intent: PayIntent, key) => writes.payInvoice({ providerId: provider.id, ...intent }, key), refreshAffected);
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
            <OutcomeNotice last={pay.last} applied={paymentText} check={() => "the amount due shown is zero once it was paid; paying again is then refused."} />
        </div>
    );
}

/** Describes a payment: where the money came from, or that the invoice was already paid (BIL3). */
function paymentText(result: PaymentResult): string {
    if (!result.changed || result.paidFrom === null) return "Already paid; nothing was charged.";
    return `Paid from ${PAID_FROM[result.paidFrom]}.`;
}

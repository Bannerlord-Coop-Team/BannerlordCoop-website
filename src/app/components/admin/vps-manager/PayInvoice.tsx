"use client";

import { useState } from "react";
import { declares } from "@/app/lib/vps-manager/capabilities";
import { formatUsdMicrocents, matchesUsdText } from "@/app/lib/vps-manager/money";
import type { Invoice, PayInvoiceRequest, PaymentResult, ProviderStatus } from "@/app/lib/vps-manager/types";
import { owesMoney } from "../../../../../supabase/functions/_shared/vps-manager-money";
import { WriteForm, OutcomeNotice } from "./WriteForm";
import { useVpsPorts } from "./ports";
import { actionButtonClass } from "./presentation";
import { balanceRead } from "./read-definitions";
import { useManagerWrite } from "./use-manager-write";
import { useRefreshReads } from "./use-reads";

// A payment on this card's provider.
type PayIntent = Omit<PayInvoiceRequest, "providerId">;

// Where the vendor took the money from (BIL3).
const PAID_FROM: Record<NonNullable<PaymentResult["paidFrom"]>, string> = { credit: "account credit", payment_method: "the registered payment method" };

/** Whether an invoice still owes money, so it can be paid. */
function isPayable(invoice: Invoice): boolean {
    return owesMoney(invoice.status, invoice.amountDue.amountMicrocents);
}

/** Pays one unpaid invoice after typed confirmation of its amount due (BIL3), then re-reads what it changed (UI6):
 * its card's invoices, and the account credit it may be paid from where the provider declares one (BIL4). */
export function PayInvoice({ provider, invoice, refreshInvoices }: { provider: ProviderStatus; invoice: Invoice; refreshInvoices: () => Promise<boolean> }) {
    const { writes } = useVpsPorts();
    const [open, setOpen] = useState(false);
    const refreshBalance = useRefreshReads(declares(provider, "account_balance") ? [balanceRead(provider)] : []);
    const refreshAffected = async () => (await Promise.all([refreshInvoices(), refreshBalance()])).every(Boolean);
    const pay = useManagerWrite((intent: PayIntent, key) => writes.payInvoice({ providerId: provider.id, ...intent }, key), refreshAffected);
    const amount = invoice.amountDue.amountMicrocents;

    /** Pays exactly the amount shown (refused if the vendor's amount due changed); the form stays open until it applied (UI6). */
    async function submit(reason: string) {
        const { outcome } = await pay.run({ invoiceId: invoice.id, expectedAmountMicrocents: amount, reason });
        if (outcome.kind === "applied") setOpen(false);
    }

    return (
        <div className="grid gap-2">
            {isPayable(invoice) && !open && <button type="button" className={actionButtonClass} disabled={pay.pending} onClick={() => setOpen(true)}>Pay</button>}
            {open && (
                <WriteForm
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

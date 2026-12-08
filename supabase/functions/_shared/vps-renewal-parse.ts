import { optionalText, requireRecord, requireRecords, requireText } from "./dto-validation.ts";
import { type AlertInvoice, type AlertVps, INVOICE_STATUSES } from "./vps-renewal-alert.ts";

// TRM6 parsers: what the alert keeps from the VPS Manager's bodies.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** One enabled manager provider: its id (null when unusable), the name to show and whether it declares invoices. */
export type ListedProvider = { providerId: string | null; displayName: string; declaresInvoices: boolean };

/** Keeps the enabled rows of a manager `ProviderStatusList`; a row without a usable id stays so it can be reported failed. */
export function parseProviders(body: unknown): ListedProvider[] {
    const providers = requireRecords(requireRecord(body, "provider list").items, "providers").filter((provider) => provider.enabled === true);
    return providers.map((provider) => {
        const providerId = optionalText(provider.id);
        return {
            providerId,
            displayName: optionalText(provider.displayName) ?? providerId ?? "A provider without a usable id",
            declaresInvoices: Array.isArray(provider.capabilities) && provider.capabilities.includes("invoices"),
        };
    });
}

/** Keeps the renewal facts of a manager `VpsList`; a malformed row fails the whole read instead of hiding a VPS. */
export function parseInventory(body: unknown): { complete: boolean; items: AlertVps[] } {
    const list = requireRecord(body, "VPS list");
    if (typeof list.complete !== "boolean") throw new Error("VPS list completeness is invalid");
    return { complete: list.complete, items: requireRecords(list.items, "VPS list").map(parseVps) };
}

/** Keeps what an overdue check needs from a manager `InvoiceList`; an unknown status or a malformed date fails the read. */
export function parseInvoices(body: unknown): AlertInvoice[] {
    return requireRecords(requireRecord(body, "invoice list").items, "invoice list").map(parseInvoice);
}

/** One `VpsList` row's id, name and renewal facts, or throws on a malformed field. */
function parseVps(vps: Record<string, unknown>): AlertVps {
    const billing = requireRecord(vps.billing, "VPS billing");
    const nextRenewalAt = requireNullableText(billing.nextRenewalAt, "VPS renewal time");
    if (nextRenewalAt !== null && !Number.isFinite(Date.parse(nextRenewalAt))) throw new Error("VPS renewal time is invalid");
    return {
        id: requireText(vps.id, "VPS id"),
        name: requireText(vps.name, "VPS name"),
        nextRenewalAt,
        autoRenew: requireNullableBoolean(billing.autoRenew, "VPS auto-renew"),
        cancellationPending: requireNullableBoolean(billing.cancellationPending, "VPS cancellation"),
    };
}

/** One `InvoiceList` row's number, due date, closed status and amount still owed, or throws on a malformed field. */
function parseInvoice(invoice: Record<string, unknown>): AlertInvoice {
    const amountDue = requireRecord(invoice.amountDue, "invoice amount due").amountMicrocents;
    if (typeof amountDue !== "number" || !Number.isSafeInteger(amountDue)) throw new Error("invoice amount due is invalid");
    const dueOn = requireNullableText(invoice.dueOn, "invoice due date");
    if (dueOn !== null && !ISO_DATE.test(dueOn)) throw new Error("invoice due date is invalid");
    const status = INVOICE_STATUSES.find((candidate) => candidate === invoice.status);
    if (status === undefined) throw new Error("invoice status is invalid");
    return { number: requireText(invoice.number, "invoice number"), dueOn, status, amountDueMicrocents: amountDue };
}

/** Null or a non-empty string, or throws naming what was expected. */
function requireNullableText(value: unknown, what: string): string | null {
    return value === null ? null : requireText(value, what);
}

/** Null or a boolean, or throws naming what was expected. */
function requireNullableBoolean(value: unknown, what: string): boolean | null {
    if (value === null || typeof value === "boolean") return value;
    throw new Error(`${what} is invalid`);
}

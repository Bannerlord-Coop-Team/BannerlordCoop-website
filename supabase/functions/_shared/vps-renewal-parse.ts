import { record as isRecord } from "./membership.ts";
import { type AlertInvoice, type AlertVps, INVOICE_STATUSES } from "./vps-renewal-alert.ts";

// TRM6 parsers: what the alert keeps from the VPS Manager's bodies, and the field validators its sources share.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** Keeps the renewal facts of a manager `VpsList`; a malformed row fails the whole read instead of hiding a VPS. */
export function parseInventory(body: unknown): { complete: boolean; items: AlertVps[] } {
    const list = record(body, "VPS list");
    if (typeof list.complete !== "boolean") throw new Error("VPS list completeness is invalid");
    return {
        complete: list.complete,
        items: records(list.items, "VPS list").map((vps): AlertVps => {
            const billing = record(vps.billing, "VPS billing");
            const nextRenewalAt = nullableText(billing.nextRenewalAt, "VPS renewal time");
            if (nextRenewalAt !== null && !Number.isFinite(Date.parse(nextRenewalAt))) throw new Error("VPS renewal time is invalid");
            return {
                id: text(vps.id, "VPS id"), name: text(vps.name, "VPS name"), nextRenewalAt,
                autoRenew: nullableBoolean(billing.autoRenew, "VPS auto-renew"),
                cancellationPending: nullableBoolean(billing.cancellationPending, "VPS cancellation"),
            };
        }),
    };
}

/** Keeps what an overdue check needs from a manager `InvoiceList`; an unknown status or a malformed date fails the read. */
export function parseInvoices(body: unknown): AlertInvoice[] {
    return records(record(body, "invoice list").items, "invoice list").map((invoice) => {
        const amountDue = record(invoice.amountDue, "invoice amount due").amountMicrocents;
        if (!Number.isSafeInteger(amountDue)) throw new Error("invoice amount due is invalid");
        const dueOn = nullableText(invoice.dueOn, "invoice due date");
        if (dueOn !== null && !ISO_DATE.test(dueOn)) throw new Error("invoice due date is invalid");
        const status = INVOICE_STATUSES.find((candidate) => candidate === invoice.status);
        if (status === undefined) throw new Error("invoice status is invalid");
        return { number: text(invoice.number, "invoice number"), dueOn, status, amountDueMicrocents: amountDue as number };
    });
}

/** A JSON object, or throws naming what was expected. */
export function record(value: unknown, what: string): Record<string, unknown> {
    if (!isRecord(value)) throw new Error(`${what} is invalid`);
    return value;
}

/** An array of JSON objects. */
export function records(value: unknown, what: string): Record<string, unknown>[] {
    if (!Array.isArray(value)) throw new Error(`${what} is invalid`);
    return value.map((item) => record(item, what));
}

/** A non-empty string, or null. */
export function optionalText(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

/** A non-empty string, or throws naming what was expected. */
export function text(value: unknown, what: string): string {
    const result = optionalText(value);
    if (result === null) throw new Error(`${what} is invalid`);
    return result;
}

/** Null or a non-empty string. */
function nullableText(value: unknown, what: string): string | null {
    return value === null ? null : text(value, what);
}

/** Null or a boolean. */
function nullableBoolean(value: unknown, what: string): boolean | null {
    if (value === null || typeof value === "boolean") return value;
    throw new Error(`${what} is invalid`);
}

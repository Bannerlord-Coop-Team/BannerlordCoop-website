import { boundedJson } from "./membership.ts";
import type { ControlPlaneHost } from "./vps-manager-data.ts";
import { type AlertInvoice, type AlertVps, INVOICE_STATUSES, type ProviderAlertRead, type VpsAlertInputs } from "./vps-renewal-alert.ts";

// TRM6 sources: the function signs in as its dedicated Supabase `Admin` user (API2), reads the VPS Manager's
// inventory and invoices with that token, and reads the CP's occupied slots through the same `control-plane-admin`
// gateway the admin pages use, so no new CP route or service secret is needed.

export type VpsAlertSourceOptions = {
    fetch: typeof fetch;
    supabaseUrl: string;
    publishableKey: string;
    managerUrl: string;
    email: string;
    password: string;
};
/** What each read needs once signed in; the password stays with the sign-in. */
type Session = Omit<VpsAlertSourceOptions, "email" | "password"> & { token: string };

const READ_TIMEOUT_MILLISECONDS = 60_000;
const MAXIMUM_RESPONSE_BYTES = 4 * 1024 * 1024;
// The manager's widest invoice range, so an old unpaid invoice is still seen (BIL1).
const INVOICE_MONTHS = 24;
// Bounds a CP host scan that never ends; the fleet fits in a few pages.
const MAXIMUM_HOST_PAGES = 50;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** Reads every TRM6 source as the alert administrator and signs out after; an unreadable source becomes "unreadable". */
export function createVpsAlertLoader(options: VpsAlertSourceOptions): (now: Date) => Promise<VpsAlertInputs> {
    return async (now) => {
        let token: string;
        try {
            token = await signIn(options);
        } catch (error) {
            return { providers: loggedAs("unreadable", "sign-in", error), hosts: "unreadable" };
        }
        const session: Session = { fetch: options.fetch, supabaseUrl: options.supabaseUrl, publishableKey: options.publishableKey, managerUrl: options.managerUrl, token };
        try {
            const [providers, hosts] = await Promise.all([
                readProviders(session, now).catch((error) => loggedAs("unreadable", "VPS Manager provider list", error)),
                readHostSlots(session).catch((error) => loggedAs("unreadable", "control plane host list", error)),
            ]);
            return { providers, hosts };
        } finally {
            await signOut(session).catch((error) => loggedAs(null, "sign-out", error));
        }
    };
}

/** Signs in with the alert administrator's password and returns the access token (API2). */
async function signIn(options: VpsAlertSourceOptions): Promise<string> {
    const response = await options.fetch(new URL("/auth/v1/token?grant_type=password", options.supabaseUrl), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS),
        headers: { apikey: options.publishableKey, "content-type": "application/json" },
        body: JSON.stringify({ email: options.email, password: options.password }),
    });
    const body = await jsonRecord(response, "Supabase sign-in");
    return text(body.access_token, "Supabase access token");
}

/** Revokes this run's session so daily runs leave no live refresh tokens. */
async function signOut(session: Session): Promise<void> {
    const response = await session.fetch(new URL("/auth/v1/logout?scope=local", session.supabaseUrl), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS),
        headers: { apikey: session.publishableKey, authorization: `Bearer ${session.token}` },
    });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error(`Supabase sign-out failed with ${response.status}`);
}

/** Reads each enabled provider's inventory and, where declared, its invoices; one provider's failure fails only its own reads (INV1, BIL1, PRV3). */
async function readProviders(session: Session, now: Date): Promise<ProviderAlertRead[]> {
    const list = await managerRead(session, "/v1/providers");
    const providers = records(list.items, "providers").filter((provider) => provider.enabled === true);
    return Promise.all(providers.map(async (provider) => {
        const providerId = text(provider.id, "provider id");
        const path = `/v1/providers/${encodeURIComponent(providerId)}`;
        const declaresInvoices = Array.isArray(provider.capabilities) && provider.capabilities.includes("invoices");
        const [inventory, invoices] = await Promise.all([
            managerRead(session, `${path}/vps`).then(parseInventory).catch((error) => loggedAs("failed", `${providerId} inventory`, error)),
            readInvoices(session, path, declaresInvoices, now).catch((error) => loggedAs("failed", `${providerId} invoices`, error)),
        ]);
        return { providerId, displayName: text(provider.displayName, "provider name"), inventory, invoices };
    }));
}

/** Reads a provider's invoices for the 24 months ending with the current UTC month, or "not_declared" without `invoices`. */
async function readInvoices(session: Session, providerPath: string, declaresInvoices: boolean, now: Date): Promise<AlertInvoice[] | "not_declared"> {
    if (!declaresInvoices) return "not_declared";
    const month = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)).toISOString().slice(0, 7);
    return parseInvoices(await managerRead(session, `${providerPath}/invoices?from=${month(INVOICE_MONTHS - 1)}&to=${month(0)}`));
}

/** Keeps the renewal facts of a manager `VpsList`; a malformed row fails the whole read instead of hiding a VPS. */
function parseInventory(list: Record<string, unknown>): { complete: boolean; items: AlertVps[] } {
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
function parseInvoices(list: Record<string, unknown>): AlertInvoice[] {
    return records(list.items, "invoice list").map((invoice) => {
        const amountDue = record(invoice.amountDue, "invoice amount due").amountMicrocents;
        if (!Number.isSafeInteger(amountDue)) throw new Error("invoice amount due is invalid");
        const dueOn = nullableText(invoice.dueOn, "invoice due date");
        if (dueOn !== null && !ISO_DATE.test(dueOn)) throw new Error("invoice due date is invalid");
        const status = INVOICE_STATUSES.find((candidate) => candidate === invoice.status);
        if (status === undefined) throw new Error("invoice status is invalid");
        return { number: text(invoice.number, "invoice number"), dueOn, status, amountDueMicrocents: amountDue as number };
    });
}

/** Reads every CP host page through the `vps-hosts` admin read, without live data (INV2, CP1). */
async function readHostSlots(session: Session): Promise<ControlPlaneHost[]> {
    const hosts: ControlPlaneHost[] = [];
    let storedAfter: string | null = null;
    for (let page = 0; page < MAXIMUM_HOST_PAGES; page++) {
        const result = await controlPlaneRead(session, { includeLiveData: false, includeProviderInventory: false, storedAfter });
        hosts.push(...records(result.hosts, "CP hosts").map((host) => {
            if (!Array.isArray(host.occupiedSlots)) throw new Error("CP host slots are invalid");
            return { providerId: text(host.provider, "CP host provider"), vendorId: text(host.name, "CP host name"), occupiedSlots: host.occupiedSlots.length };
        }));
        if (result.nextCursor === null || result.nextCursor === undefined) return hosts;
        storedAfter = text(result.nextCursor, "CP host cursor");
    }
    throw new Error("CP host list has too many pages");
}

/** Sends one `vps-hosts` envelope to the `control-plane-admin` function and returns its result. */
async function controlPlaneRead(session: Session, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const requestId = crypto.randomUUID();
    const response = await session.fetch(new URL("/functions/v1/control-plane-admin", session.supabaseUrl), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS),
        headers: { apikey: session.publishableKey, authorization: `Bearer ${session.token}`, "content-type": "application/json" },
        body: JSON.stringify({ version: 1, requestId, operation: "vps-hosts", input }),
    });
    const envelope = await jsonRecord(response, "control-plane-admin");
    if (envelope.version !== 1 || envelope.requestId !== requestId || envelope.ok !== true) throw new Error("control-plane-admin refused the host read");
    return record(envelope.result, "CP host page");
}

/** One authenticated manager read. */
async function managerRead(session: Session, path: string): Promise<Record<string, unknown>> {
    const response = await session.fetch(new URL(path, session.managerUrl), {
        redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS), headers: { authorization: `Bearer ${session.token}` },
    });
    return jsonRecord(response, "VPS Manager");
}

/** A successful bounded JSON object body; any other answer throws, naming only the source and status. */
async function jsonRecord(response: Response, source: string): Promise<Record<string, unknown>> {
    if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`${source} answered ${response.status}`);
    }
    return record(await boundedJson(response, MAXIMUM_RESPONSE_BYTES), `${source} body`);
}

/** Logs a failed read with our own message only (vendor and token text never reach these errors) and returns the value standing in for it. */
function loggedAs<const T>(value: T, source: string, error: unknown): T {
    console.error(`vps-renewal-alert ${source} failed: ${error instanceof Error ? error.message : "unknown error"}`);
    return value;
}

/** A JSON object, or throws naming what was expected. */
function record(value: unknown, what: string): Record<string, unknown> {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${what} is invalid`);
    return value as Record<string, unknown>;
}

/** An array of JSON objects. */
function records(value: unknown, what: string): Record<string, unknown>[] {
    if (!Array.isArray(value)) throw new Error(`${what} is invalid`);
    return value.map((item) => record(item, what));
}

/** A non-empty string. */
function text(value: unknown, what: string): string {
    if (typeof value !== "string" || value === "") throw new Error(`${what} is invalid`);
    return value;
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

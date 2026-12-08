import { boundedJson } from "./membership.ts";
import type { AlertInvoice, AlertVps, HostSlots, ProviderAlertRead, VpsAlertInputs } from "./vps-renewal-alert.ts";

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
type Session = VpsAlertSourceOptions & { token: string };

const READ_TIMEOUT_MILLISECONDS = 60_000;
const MAXIMUM_RESPONSE_BYTES = 4 * 1024 * 1024;
// The manager's widest invoice range, so an old unpaid invoice is still seen (BIL1).
const INVOICE_MONTHS = 24;
// Bounds a CP host scan that never ends; the fleet fits in a few pages.
const MAXIMUM_HOST_PAGES = 50;

/** Reads every TRM6 source as the alert administrator and signs out after; an unreadable source becomes "unreadable". */
export function createVpsAlertLoader(options: VpsAlertSourceOptions, now: () => Date = () => new Date()): () => Promise<VpsAlertInputs> {
    return async () => {
        let token: string;
        try {
            token = await signIn(options);
        } catch (error) {
            logFailure("sign-in", error);
            return { providers: "unreadable", hosts: "unreadable" };
        }
        const session = { ...options, token };
        try {
            const [providers, hosts] = await Promise.all([
                readProviders(session, now()).catch((error) => unreadable("VPS Manager provider list", error)),
                readHostSlots(session).catch((error) => unreadable("control plane host list", error)),
            ]);
            return { providers, hosts };
        } finally {
            await signOut(session).catch((error) => logFailure("sign-out", error));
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
    if (typeof body.access_token !== "string" || body.access_token === "") throw new Error("Supabase sign-in returned no access token");
    return body.access_token;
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

/** Reads each enabled provider's inventory and, where declared, its invoices for the last 24 months (INV1, BIL1, PRV3). */
async function readProviders(session: Session, now: Date): Promise<ProviderAlertRead[]> {
    const list = await managerRead(session, "/v1/providers");
    const providers = records(list.items, "providers").filter((provider) => provider.enabled === true);
    const range = invoiceRange(now);
    return Promise.all(providers.map(async (provider) => {
        const providerId = text(provider.id, "provider id");
        const path = `/v1/providers/${encodeURIComponent(providerId)}`;
        const declaresInvoices = Array.isArray(provider.capabilities) && provider.capabilities.includes("invoices");
        const [inventory, invoices] = await Promise.all([
            managerRead(session, `${path}/vps`).then(parseInventory).catch((error) => failed(`${providerId} inventory`, error)),
            declaresInvoices
                ? managerRead(session, `${path}/invoices?from=${range.from}&to=${range.to}`).then(parseInvoices).catch((error) => failed(`${providerId} invoices`, error))
                : "not_declared" as const,
        ]);
        return { providerId, displayName: text(provider.displayName, "provider name"), inventory, invoices };
    }));
}

/** The inclusive month range ending with the current UTC month. */
function invoiceRange(now: Date): { from: string; to: string } {
    const month = (offset: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1)).toISOString().slice(0, 7);
    return { from: month(INVOICE_MONTHS - 1), to: month(0) };
}

/** Keeps the renewal facts of a manager `VpsList`; a malformed row fails the whole read instead of hiding a VPS. */
function parseInventory(list: Record<string, unknown>): { complete: boolean; items: AlertVps[] } {
    if (typeof list.complete !== "boolean") throw new Error("VPS list is invalid");
    return {
        complete: list.complete,
        items: records(list.items, "VPS list").map((vps): AlertVps => {
            const billing = record(vps.billing, "VPS billing");
            return {
                id: text(vps.id, "VPS id"), name: text(vps.name, "VPS name"),
                nextRenewalAt: nullable(billing.nextRenewalAt, "string"), autoRenew: nullable(billing.autoRenew, "boolean"),
                cancellationPending: nullable(billing.cancellationPending, "boolean"),
            };
        }),
    };
}

/** Keeps what an overdue check needs from a manager `InvoiceList`. */
function parseInvoices(list: Record<string, unknown>): AlertInvoice[] {
    return records(list.items, "invoice list").map((invoice) => {
        const amountDue = record(invoice.amountDue, "invoice amount").amountMicrocents;
        if (!Number.isSafeInteger(amountDue)) throw new Error("invoice amount is invalid");
        return { number: text(invoice.number, "invoice number"), dueOn: nullable(invoice.dueOn, "string"), status: text(invoice.status, "invoice status"), amountDueMicrocents: amountDue as number };
    });
}

/** Reads every CP host page through the `vps-hosts` admin read, without live data (INV2, CP1). */
async function readHostSlots(session: Session): Promise<HostSlots[]> {
    const hosts: HostSlots[] = [];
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
function managerRead(session: Session, path: string): Promise<Record<string, unknown>> {
    return session.fetch(new URL(path, session.managerUrl), {
        redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS), headers: { authorization: `Bearer ${session.token}` },
    }).then((response) => jsonRecord(response, "VPS Manager"));
}

/** A successful bounded JSON object body; any other answer throws, naming only the source and status. */
async function jsonRecord(response: Response, source: string): Promise<Record<string, unknown>> {
    if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        throw new Error(`${source} answered ${response.status}`);
    }
    return record(await boundedJson(response, MAXIMUM_RESPONSE_BYTES), `${source} body`);
}

/** Logs a failed source read and marks the source unreadable. */
function unreadable(source: string, error: unknown): "unreadable" {
    logFailure(source, error);
    return "unreadable";
}

/** Logs a failed provider read and marks it failed. */
function failed(source: string, error: unknown): "failed" {
    logFailure(source, error);
    return "failed";
}

/** Logs one failure with our own message only; vendor and token text never reach these errors. */
function logFailure(source: string, error: unknown): void {
    console.error(`vps-renewal-alert ${source} failed: ${error instanceof Error ? error.message : "unknown error"}`);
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

/** Null, or a value of the given primitive type. */
function nullable<T extends "string" | "boolean">(value: unknown, type: T): (T extends "string" ? string : boolean) | null {
    if (value === null) return null;
    if (typeof value !== type) throw new Error(`a ${type} field is invalid`);
    return value as T extends "string" ? string : boolean;
}

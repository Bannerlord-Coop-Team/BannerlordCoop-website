import { ControlPlaneAdminError } from "./control-plane-admin-error.ts";
import { boundedJson } from "./membership.ts";
import { readRegisteredVpsInventory, type RegisteredVpsPage, type VpsRead } from "./registered-vps-inventory.ts";
import { type ControlPlaneHost, toControlPlaneHost } from "./vps-manager-data.ts";
import { defaultMonthRange, MAXIMUM_RANGE_MONTHS } from "./vps-manager-months.ts";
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
type Session = VpsAlertSourceOptions & { token: string };
/** A `vps-hosts` page as the gateway returns it; the shared scan and host projection validate its rows. */
type HostPage = RegisteredVpsPage & { hosts: Array<{ name: string; provider: unknown; occupiedSlots: unknown }> };

const READ_TIMEOUT_MILLISECONDS = 60_000;
const MAXIMUM_RESPONSE_BYTES = 4 * 1024 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/** Reads every TRM6 source as the alert administrator and signs out after; an unreadable source becomes "unreadable". */
export function createVpsAlertLoader(options: VpsAlertSourceOptions): (now: Date) => Promise<VpsAlertInputs> {
    return async (now) => {
        let token: string;
        try {
            token = await signIn(options);
        } catch (error) {
            return loggedAs("sign_in_failed", "sign-in", error);
        }
        const session: Session = { ...options, token };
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
    return Promise.all(providers.map((provider) => readProvider(session, provider, now)));
}

/** Reads one listed provider; a row without a usable id becomes a failed inventory instead of failing the run. */
async function readProvider(session: Session, provider: Record<string, unknown>, now: Date): Promise<ProviderAlertRead> {
    const providerId = optionalText(provider.id);
    const displayName = optionalText(provider.displayName) ?? providerId ?? "A provider without a usable id";
    if (providerId === null) {
        return loggedAs({ providerId: "", displayName, inventory: "failed", invoices: "not_declared" }, "provider list", new Error("provider id is invalid"));
    }
    const path = `/v1/providers/${encodeURIComponent(providerId)}`;
    const declaresInvoices = Array.isArray(provider.capabilities) && provider.capabilities.includes("invoices");
    const [inventory, invoices] = await Promise.all([
        managerRead(session, `${path}/vps`).then(parseInventory).catch((error) => loggedAs("failed", `${providerId} inventory`, error)),
        readInvoices(session, path, declaresInvoices, now).catch((error) => loggedAs("failed", `${providerId} invoices`, error)),
    ]);
    return { providerId, displayName, inventory, invoices };
}

/** Reads a provider's invoices over the manager's widest range, so an old unpaid invoice is still seen (BIL1), or "not_declared" without `invoices`. */
async function readInvoices(session: Session, providerPath: string, declaresInvoices: boolean, now: Date): Promise<AlertInvoice[] | "not_declared"> {
    if (!declaresInvoices) return "not_declared";
    const { from, to } = defaultMonthRange(now, MAXIMUM_RANGE_MONTHS);
    return parseInvoices(await managerRead(session, `${providerPath}/invoices?from=${from}&to=${to}`));
}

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

/** Reads every CP host page through the shared `vps-hosts` scan and projection, without live data (INV2, CP1); the whole
 * scan, throttle waits included, gets one read timeout so the run still answers before Supabase's 150 s cut-off. */
async function readHostSlots(session: Session): Promise<ControlPlaneHost[]> {
    const read = (input: VpsRead, signal: AbortSignal) => controlPlaneRead(session, input, signal);
    const inventory = await readRegisteredVpsInventory(read, false, AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS));
    return inventory.hosts.map(toControlPlaneHost);
}

/** Sends one `vps-hosts` envelope to `control-plane-admin`; a refusal becomes a `ControlPlaneAdminError` so the scan can back off or restart. */
async function controlPlaneRead(session: Session, input: VpsRead, signal: AbortSignal): Promise<HostPage> {
    const requestId = crypto.randomUUID();
    const response = await session.fetch(new URL("/functions/v1/control-plane-admin", session.supabaseUrl), {
        method: "POST", redirect: "error", signal,
        headers: { apikey: session.publishableKey, authorization: `Bearer ${session.token}`, "content-type": "application/json" },
        body: JSON.stringify({ version: 1, requestId, operation: "vps-hosts", input }),
    });
    const body = asRecord(await boundedJson(response, MAXIMUM_RESPONSE_BYTES).catch(() => null)) ?? {};
    if (response.ok && body.version === 1 && body.requestId === requestId && body.ok === true) return record(body.result, "CP host page") as HostPage;
    const error = asRecord(body.error);
    if (typeof error?.code !== "string") throw new Error(`control-plane-admin answered ${response.status} without a usable envelope`);
    const retryAfter = response.headers.get("retry-after")?.trim() ?? "";
    throw new ControlPlaneAdminError(error.code, `control-plane-admin refused the host read with ${error.code}`, error.retryable === true,
        undefined, undefined, /^\d+$/u.test(retryAfter) ? Number(retryAfter) * 1_000 : undefined);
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

/** A JSON object, or null. */
function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A JSON object, or throws naming what was expected. */
function record(value: unknown, what: string): Record<string, unknown> {
    const result = asRecord(value);
    if (result === null) throw new Error(`${what} is invalid`);
    return result;
}

/** An array of JSON objects. */
function records(value: unknown, what: string): Record<string, unknown>[] {
    if (!Array.isArray(value)) throw new Error(`${what} is invalid`);
    return value.map((item) => record(item, what));
}

/** A non-empty string, or null. */
function optionalText(value: unknown): string | null {
    return typeof value === "string" && value !== "" ? value : null;
}

/** A non-empty string, or throws naming what was expected. */
function text(value: unknown, what: string): string {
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

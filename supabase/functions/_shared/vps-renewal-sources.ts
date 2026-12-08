import { ControlPlaneAdminError, sendControlPlaneAdmin } from "./control-plane-admin-protocol.ts";
import { isRecord, requireRecord, requireText } from "./dto-validation.ts";
import { boundedJson } from "./membership.ts";
import {
    type ControlPlaneHost, type ControlPlaneHostRow, readRegisteredVpsInventory, type RegisteredVpsPage, toControlPlaneHost, type VpsRead,
} from "./registered-vps-inventory.ts";
import { defaultMonthRange, MAXIMUM_RANGE_MONTHS, problemReference } from "./vps-manager-api.ts";
import { type AlertInvoice, errorDetail, type ProviderAlertRead, type VpsAlertInputs } from "./vps-renewal-alert.ts";
import { type ListedProvider, parseInventory, parseInvoices, parseProviders } from "./vps-renewal-parse.ts";

// TRM6 sources: the function signs in as its dedicated Supabase `Admin` user (API2), reads the VPS Manager's
// inventory and invoices with that token, and reads the CP's occupied slots through the same `control-plane-admin`
// gateway the admin pages use, so no new CP route or service secret is needed.

/** Where the alert writes why a read failed; `console.error` unless a test collects it. */
type Log = (message: string) => void;
export type VpsAlertSourceOptions = {
    fetch: typeof fetch;
    supabaseUrl: string;
    publishableKey: string;
    managerUrl: string;
    credentials: { email: string; password: string };
    log?: Log;
};
/** One signed-in run's reads and their shared deadline; only `signIn` sees the credentials. */
type Session = Omit<VpsAlertSourceOptions, "credentials" | "log"> & { token: string; log: Log; deadline: AbortSignal };
/** A `vps-hosts` page as the gateway returns it; the shared scan and host projection validate its rows. */
type HostPage = RegisteredVpsPage & { hosts: ControlPlaneHostRow[] };

/** Sign-in, provider list, per-provider reads and the CP scan share one run deadline; sign-out has its own bound. Worst case:
 * 90 s run + 10 s sign-out + 15 s email (`smtp.ts` default) = 115 s, under Supabase's 150 s cut-off. Each fetch carries its
 * signal, which also aborts its body read, and a deadline abort fails only that source's read, so the warning email still sends. */
const RUN_DEADLINE_MILLISECONDS = 90_000;
const SIGN_OUT_TIMEOUT_MILLISECONDS = 10_000;
/** One CP page's own bound, combined with the run deadline by `sendControlPlaneAdmin`. */
const CONTROL_PLANE_PAGE_TIMEOUT_MILLISECONDS = 60_000;
/** The cap on manager and sign-in bodies; CP pages use the shared `control-plane-admin` cap. */
const MAXIMUM_RESPONSE_BYTES = 4 * 1024 * 1024;

/** Reads every TRM6 source as the alert administrator and signs out after; an unreadable source becomes "unreadable". */
export function createVpsAlertLoader(options: VpsAlertSourceOptions): (now: Date) => Promise<VpsAlertInputs> {
    const log = options.log ?? console.error;
    return async (now) => {
        const deadline = AbortSignal.timeout(RUN_DEADLINE_MILLISECONDS);
        let session: Session;
        try {
            session = await signIn(options, log, deadline);
        } catch (error) {
            return loggedAs(log, signInFailure(error), "sign-in", error);
        }
        try {
            const [providers, hosts] = await Promise.all([
                readProviders(session, now).catch((error) => loggedAs(log, "unreadable", "VPS Manager provider list", error)),
                readHostSlots(session).catch((error) => loggedAs(log, "unreadable", "control plane host list", error)),
            ]);
            return { providers, hosts };
        } finally {
            await signOut(session).catch((error) => logFailure(log, "sign-out", error));
        }
    };
}

/** Signs in with the alert administrator's password (API2) and returns the run's session, which keeps no credentials. */
async function signIn({ credentials, ...service }: VpsAlertSourceOptions, log: Log, deadline: AbortSignal): Promise<Session> {
    const response = await sourceFetch(service.fetch, new URL("/auth/v1/token?grant_type=password", service.supabaseUrl), deadline, {
        method: "POST", headers: { apikey: service.publishableKey, "content-type": "application/json" }, body: JSON.stringify(credentials),
    });
    const body = await jsonRecord(response, "Supabase sign-in");
    return { ...service, token: requireText(body.access_token, "Supabase access token"), log, deadline };
}

/** "sign_in_refused" when GoTrue refused the credentials with a 400 or 401, else "sign_in_failed". */
function signInFailure(error: unknown): "sign_in_refused" | "sign_in_failed" {
    const refused = error instanceof SourceAnswerError && (error.status === 400 || error.status === 401);
    return refused ? "sign_in_refused" : "sign_in_failed";
}

/** Revokes this run's session so daily runs leave no live refresh tokens; its own bound applies, as the run deadline may have passed. */
async function signOut(session: Session): Promise<void> {
    const response = await sourceFetch(session.fetch, new URL("/auth/v1/logout?scope=local", session.supabaseUrl), AbortSignal.timeout(SIGN_OUT_TIMEOUT_MILLISECONDS), {
        method: "POST", headers: { apikey: session.publishableKey, authorization: `Bearer ${session.token}` },
    });
    void response.body?.cancel().catch(() => undefined);
    if (!response.ok) throw new Error(`Supabase sign-out failed with ${response.status}`);
}

/** Reads each enabled provider's inventory and, where declared, its invoices; one provider's failure fails only its own reads (INV1, BIL1, PRV3). */
async function readProviders(session: Session, now: Date): Promise<ProviderAlertRead[]> {
    const providers = parseProviders(await managerRead(session, "/v1/providers"));
    return Promise.all(providers.map((provider) => readProvider(session, provider, now)));
}

/** Reads one listed provider; a row without a usable id becomes a failed inventory instead of failing the run. */
async function readProvider(session: Session, { providerId, displayName, declaresInvoices }: ListedProvider, now: Date): Promise<ProviderAlertRead> {
    if (providerId === null) {
        session.log("vps-renewal-alert provider list failed: provider id is invalid");
        return { providerId: null, displayName, inventory: "failed", invoices: "not_declared" };
    }
    const path = `/v1/providers/${encodeURIComponent(providerId)}`;
    const [inventory, invoices] = await Promise.all([
        managerRead(session, `${path}/vps`).then(parseInventory).catch((error) => loggedAs(session.log, "failed", `${providerId} inventory`, error)),
        readInvoices(session, path, declaresInvoices, now).catch((error) => loggedAs(session.log, "failed", `${providerId} invoices`, error)),
    ]);
    return { providerId, displayName, inventory, invoices };
}

/** Reads a provider's invoices over the manager's widest range, so an old unpaid invoice is still seen (BIL1), or "not_declared" without `invoices`. */
async function readInvoices(session: Session, providerPath: string, declaresInvoices: boolean, now: Date): Promise<AlertInvoice[] | "not_declared"> {
    if (!declaresInvoices) return "not_declared";
    const { from, to } = defaultMonthRange(now, MAXIMUM_RANGE_MONTHS);
    return parseInvoices(await managerRead(session, `${providerPath}/invoices?from=${from}&to=${to}`));
}

/** Reads every CP host page through the shared `vps-hosts` scan and projection, without live data (INV2, CP1); the whole
 * scan, throttle waits included, stops at the run deadline. */
async function readHostSlots(session: Session): Promise<ControlPlaneHost[]> {
    const read = (input: VpsRead, signal: AbortSignal) => controlPlaneRead(session, input, signal);
    const inventory = await readRegisteredVpsInventory(read, false, session.deadline);
    return inventory.hosts.map(toControlPlaneHost);
}

/** Sends one `vps-hosts` request through the shared `control-plane-admin` send, so a refusal becomes a
 * `ControlPlaneAdminError` the scan can back off on or restart after. */
function controlPlaneRead(session: Session, input: VpsRead, signal: AbortSignal): Promise<HostPage> {
    return sendControlPlaneAdmin<HostPage>({
        fetch: session.fetch, endpoint: new URL("/functions/v1/control-plane-admin", session.supabaseUrl), publishableKey: session.publishableKey,
        accessToken: session.token, operation: "vps-hosts", input, timeoutMilliseconds: CONTROL_PLANE_PAGE_TIMEOUT_MILLISECONDS, signal,
    });
}

/** One authenticated manager read within the run deadline. */
async function managerRead(session: Session, path: string): Promise<Record<string, unknown>> {
    const response = await sourceFetch(session.fetch, new URL(path, session.managerUrl), session.deadline, { headers: { authorization: `Bearer ${session.token}` } });
    return jsonRecord(response, "VPS Manager");
}

/** One source request that refuses redirects and stops when `signal` aborts. */
function sourceFetch(fetcher: typeof fetch, url: URL, signal: AbortSignal, init: RequestInit): Promise<Response> {
    return fetcher(url, { ...init, redirect: "error", signal });
}

/** A successful bounded JSON object body; any other answer throws, naming only the source, status and closed problem fields. */
async function jsonRecord(response: Response, source: string): Promise<Record<string, unknown>> {
    if (!response.ok) throw new SourceAnswerError(response.status, `${source} answered ${response.status}${await problemDetail(response)}`);
    return requireRecord(await boundedJson(response, MAXIMUM_RESPONSE_BYTES), `${source} body`);
}

/** A non-2xx answer from a source; its status tells a refused sign-in from an outage. */
class SourceAnswerError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

/** A refusal's problem reference (GoTrue's `error_code` when `code` is not one) as ` (code, request id)`, or "". */
async function problemDetail(response: Response): Promise<string> {
    const body = await boundedJson(response, MAXIMUM_RESPONSE_BYTES, undefined, { allowProblemJson: true }).catch(() => null);
    if (!isRecord(body)) return "";
    const reference = problemReference([body.code, body.error_code], body.requestId);
    return reference === "" ? "" : ` (${reference})`;
}

/** Logs a failed read and returns the value standing in for it. */
function loggedAs<const T>(log: Log, value: T, source: string, error: unknown): T {
    logFailure(log, source, error);
    return value;
}

/** Logs why one source's read or the sign-out failed. */
function logFailure(log: Log, source: string, error: unknown): void {
    log(`vps-renewal-alert ${source} failed: ${failureDetail(error)}`);
}

/** A CP error's code, message and cause's message, a source answer's message, or an unexpected error's stack; vendor and token text never reach these errors. */
function failureDetail(error: unknown): string {
    if (error instanceof ControlPlaneAdminError) return `${error.code}: ${error.message}${causeText(error.cause)}`;
    if (error instanceof SourceAnswerError) return error.message;
    return errorDetail(error);
}

/** A CP error's cause message as ` (message)`, or "" without an `Error` cause. */
function causeText(cause: unknown): string {
    if (!(cause instanceof Error)) return "";
    return ` (${cause.message})`;
}

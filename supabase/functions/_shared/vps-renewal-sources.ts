import {
    CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES, ControlPlaneAdminError, controlPlaneAdminRequest, controlPlaneAdminRetryAfter,
    decodeControlPlaneAdminEnvelope,
} from "./control-plane-admin-protocol.ts";
import { isRecord, requireRecord, requireText } from "./dto-validation.ts";
import { boundedJson, UUID } from "./membership.ts";
import {
    type ControlPlaneHost, type ControlPlaneHostRow, readRegisteredVpsInventory, type RegisteredVpsPage, toControlPlaneHost, type VpsRead,
} from "./registered-vps-inventory.ts";
import { defaultMonthRange, MAXIMUM_RANGE_MONTHS } from "./vps-manager-api.ts";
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
/** One signed-in run's reads; only `signIn` sees the credentials. */
type Session = Omit<VpsAlertSourceOptions, "credentials" | "log"> & { token: string; log: Log };
/** A `vps-hosts` page as the gateway returns it; the shared scan and host projection validate its rows. */
type HostPage = RegisteredVpsPage & { hosts: ControlPlaneHostRow[] };

const READ_TIMEOUT_MILLISECONDS = 60_000;
/** The cap on manager and sign-in bodies; CP pages use the shared `control-plane-admin` cap. */
const MAXIMUM_RESPONSE_BYTES = 4 * 1024 * 1024;
const PROBLEM_CODE = /^[a-z][a-z_]{0,63}$/u;

/** Reads every TRM6 source as the alert administrator and signs out after; an unreadable source becomes "unreadable". */
export function createVpsAlertLoader(options: VpsAlertSourceOptions): (now: Date) => Promise<VpsAlertInputs> {
    const log = options.log ?? console.error;
    return async (now) => {
        let session: Session;
        try {
            session = await signIn(options, log);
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
            await signOut(session).catch((error) => loggedAs(log, null, "sign-out", error));
        }
    };
}

/** Signs in with the alert administrator's password (API2) and returns the run's session, which keeps no credentials. */
async function signIn({ credentials, ...service }: VpsAlertSourceOptions, log: Log): Promise<Session> {
    const response = await service.fetch(new URL("/auth/v1/token?grant_type=password", service.supabaseUrl), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS),
        headers: { apikey: service.publishableKey, "content-type": "application/json" },
        body: JSON.stringify(credentials),
    });
    const body = await jsonRecord(response, "Supabase sign-in");
    return { ...service, token: requireText(body.access_token, "Supabase access token"), log };
}

/** "sign_in_refused" when GoTrue refused the credentials with a 400 or 401, else "sign_in_failed". */
function signInFailure(error: unknown): "sign_in_refused" | "sign_in_failed" {
    const refused = error instanceof SourceAnswerError && (error.status === 400 || error.status === 401);
    return refused ? "sign_in_refused" : "sign_in_failed";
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
    const providers = parseProviders(await managerRead(session, "/v1/providers"));
    return Promise.all(providers.map((provider) => readProvider(session, provider, now)));
}

/** Reads one listed provider; a row without a usable id becomes a failed inventory instead of failing the run. */
async function readProvider(session: Session, { providerId, displayName, declaresInvoices }: ListedProvider, now: Date): Promise<ProviderAlertRead> {
    if (providerId === null) {
        session.log("vps-renewal-alert provider list failed: provider id is invalid");
        return { providerId: "", displayName, inventory: "failed", invoices: "not_declared" };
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
 * scan, throttle waits included, gets one read timeout so the run still answers before Supabase's 150 s cut-off. */
async function readHostSlots(session: Session): Promise<ControlPlaneHost[]> {
    const read = (input: VpsRead, signal: AbortSignal) => controlPlaneRead(session, input, signal);
    const inventory = await readRegisteredVpsInventory(read, false, AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS));
    return inventory.hosts.map(toControlPlaneHost);
}

/** Sends one `vps-hosts` request to `control-plane-admin` as the browser client does and decodes the reply, so a refusal
 * becomes a `ControlPlaneAdminError` the scan can back off on or restart after; a non-JSON refusal keeps its status. */
async function controlPlaneRead(session: Session, input: VpsRead, signal: AbortSignal): Promise<HostPage> {
    const requestId = crypto.randomUUID();
    const response = await session.fetch(new URL("/functions/v1/control-plane-admin", session.supabaseUrl), {
        ...controlPlaneAdminRequest({ publishableKey: session.publishableKey, accessToken: session.token, requestId, operation: "vps-hosts", input }),
        redirect: "error", signal,
    });
    if (!response.ok && !response.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
        void response.body?.cancel().catch(() => undefined);
        throw new SourceAnswerError(response.status, `control-plane-admin answered ${response.status}`);
    }
    const body = await boundedJson(response, CONTROL_PLANE_ADMIN_MAXIMUM_RESPONSE_BYTES);
    return decodeControlPlaneAdminEnvelope<HostPage>(body, requestId, response.ok, controlPlaneAdminRetryAfter(response));
}

/** One authenticated manager read. */
async function managerRead(session: Session, path: string): Promise<Record<string, unknown>> {
    const response = await session.fetch(new URL(path, session.managerUrl), {
        redirect: "error", signal: AbortSignal.timeout(READ_TIMEOUT_MILLISECONDS), headers: { authorization: `Bearer ${session.token}` },
    });
    return jsonRecord(response, "VPS Manager");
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

/** A refusal's problem code (GoTrue's `error_code` when `code` is not one) and `requestId` as ` (code, request id)`, each
 * kept only when well-formed. */
async function problemDetail(response: Response): Promise<string> {
    const body = await boundedJson(response, MAXIMUM_RESPONSE_BYTES, undefined, { allowProblemJson: true }).catch(() => null);
    if (!isRecord(body)) return "";
    const fields: string[] = [];
    const code = [body.code, body.error_code].find((value): value is string => typeof value === "string" && PROBLEM_CODE.test(value));
    if (code !== undefined) fields.push(code);
    if (typeof body.requestId === "string" && UUID.test(body.requestId)) fields.push(`request ${body.requestId}`);
    return fields.length === 0 ? "" : ` (${fields.join(", ")})`;
}

/** Logs a failed read and returns the value standing in for it. */
function loggedAs<const T>(log: Log, value: T, source: string, error: unknown): T {
    log(`vps-renewal-alert ${source} failed: ${failureDetail(error)}`);
    return value;
}

/** A CP error's code and message, a source answer's message, or an unexpected error's stack; vendor and token text never reach these errors. */
function failureDetail(error: unknown): string {
    if (error instanceof ControlPlaneAdminError) return `${error.code}: ${error.message}`;
    if (error instanceof SourceAnswerError) return error.message;
    return errorDetail(error);
}

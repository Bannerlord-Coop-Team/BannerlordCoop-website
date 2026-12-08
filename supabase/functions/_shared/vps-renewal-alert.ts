import { createHash, timingSafeEqual } from "node:crypto";
import type { SmtpMessage } from "./smtp.ts";
import { type ControlPlaneHost, occupiedSlotsOf, type Registration, registrationLookup } from "./registered-vps-inventory.ts";
import { formatUsdMicrocents, owesMoney } from "./vps-manager-money.ts";

// TRM6: the daily alert over the VPS Manager's inventory and invoices joined with the CP's occupied slots.

/** One vendor VPS with the renewal facts the alert reads. */
export type AlertVps = {
    id: string;
    name: string;
    nextRenewalAt: string | null;
    autoRenew: boolean | null;
    cancellationPending: boolean | null;
};
/** The manager's closed invoice statuses (BIL1). */
export const INVOICE_STATUSES = ["unpaid", "overdue", "paid", "cancelled"] as const;
/** One vendor invoice with what is still owed. */
export type AlertInvoice = { number: string; dueOn: string | null; status: (typeof INVOICE_STATUSES)[number]; amountDueMicrocents: number };
/** One enabled provider's reads (no id when the manager listed none usable); a failed read is "failed", and invoices a
 * provider does not declare are "not_declared". */
export type ProviderAlertRead = {
    providerId: string | null;
    displayName: string;
    inventory: { complete: boolean; items: AlertVps[] } | "failed";
    invoices: AlertInvoice[] | "failed" | "not_declared";
};
/** Everything one run read; an unreadable source is "unreadable" so the administrators are warned instead of left in silence,
 * and a sign-in is "sign_in_refused" when Supabase refused the credentials or "sign_in_failed" for any other failure. */
export type VpsAlertInputs = { providers: ProviderAlertRead[] | "unreadable"; hosts: ControlPlaneHost[] | "unreadable" } | "sign_in_refused" | "sign_in_failed";

/** Why a renewing VPS is unused: not registered in the CP, or registered with no occupied slot. */
type Usage = "unregistered" | "idle";
export type RenewalAlert = AlertVps & { providerName: string; usage: Usage };
export type InvoiceAlert = AlertInvoice & { providerName: string };
export type VpsAlertCheck = { renewals: RenewalAlert[]; invoices: InvoiceAlert[]; warnings: string[] };
type AlertEnvelope = { from: string; fromName?: string; recipients: readonly string[] };
type RegistrationLookup = ReturnType<typeof registrationLookup>;

const DAY_MILLISECONDS = 24 * 60 * 60_000;
const RENEWAL_WINDOW_DAYS = 5;
const MINIMUM_SECRET_LENGTH = 16;
const MAXIMUM_SECRET_LENGTH = 4096;
const SIGN_IN_REFUSED = "Supabase refused the alert administrator's sign-in, so no VPS or invoice was checked. Check VPS_RENEWAL_ALERT_EMAIL and VPS_RENEWAL_ALERT_PASSWORD.";
const SIGN_IN_FAILED = "The alert administrator could not sign in, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.";
const MANAGER_UNREADABLE = "The VPS Manager could not be read, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.";
const NO_PROVIDERS = "The VPS Manager lists no enabled provider, so no VPS or invoice was checked.";
const HOSTS_UNREADABLE = "The control plane host list could not be read, so no VPS renewal was checked.";
const SOURCES_UNREADABLE = "The alert could not read its sources, so no VPS or invoice was checked. Check the vps-renewal-alert function logs.";
const USAGE_TEXT: Record<Usage, string> = {
    unregistered: "not registered in the control plane",
    idle: "registered, no occupied slot",
};
const RENEWAL_MODES: Record<`${boolean | null}`, string> = {
    true: "auto-renews",
    false: "auto-renew off",
    null: "renewal mode unknown",
};
const FOOTER = "No action was taken automatically. Cancel or renew a VPS, or pay an invoice, in the vendor's panel or on /admin/vps.";

/** Finds unused VPSs that renew within five days (auto-renew not off) or have an unknown renewal date, and invoices
 * unpaid past their due date; every unread or partial source becomes a warning (TRM6, INV2). */
export function checkVpsAlerts(inputs: VpsAlertInputs, now: Date): VpsAlertCheck {
    if (inputs === "sign_in_refused") return warningOnly(SIGN_IN_REFUSED);
    if (inputs === "sign_in_failed") return warningOnly(SIGN_IN_FAILED);
    if (inputs.providers === "unreadable") return warningOnly(MANAGER_UNREADABLE);
    if (inputs.providers.length === 0) return warningOnly(NO_PROVIDERS);
    const registrationOf = inputs.hosts === "unreadable" ? null : registrationLookup(inputs.hosts);
    const warnings = registrationOf === null ? [HOSTS_UNREADABLE] : [];
    const renewals: RenewalAlert[] = [];
    const invoices: InvoiceAlert[] = [];
    for (const provider of inputs.providers) {
        warnings.push(...providerWarnings(provider));
        renewals.push(...renewalsOf(provider, registrationOf, now));
        invoices.push(...overdueInvoicesOf(provider, now));
    }
    return { renewals, invoices, warnings };
}

/** A provider's unused VPSs renewing soon, each looked up once in the CP; none when its id, inventory or the CP list is unread. */
function renewalsOf(provider: ProviderAlertRead, registrationOf: RegistrationLookup | null, now: Date): RenewalAlert[] {
    const { providerId, inventory } = provider;
    if (providerId === null || inventory === "failed" || registrationOf === null) return [];
    return inventory.items.flatMap((vps) => {
        const registration = registrationOf(providerId, vps.id);
        return isUnusedAndRenewingSoon(vps, registration, now) ? [renewalAlert(provider, vps, registration)] : [];
    });
}

/** A provider's invoices still owing money past their due date; none when its invoices are unread or undeclared. */
function overdueInvoicesOf(provider: ProviderAlertRead, now: Date): InvoiceAlert[] {
    if (!Array.isArray(provider.invoices)) return [];
    const overdue = provider.invoices.filter((invoice) => isOverdue(invoice, now));
    return overdue.map((invoice) => ({ ...invoice, providerName: provider.displayName }));
}

/** A check that found nothing because it could not run, carrying why. */
function warningOnly(warning: string): VpsAlertCheck {
    return { renewals: [], invoices: [], warnings: [warning] };
}

/** Fixed sentences for a provider's failed or partial reads. */
function providerWarnings(provider: ProviderAlertRead): string[] {
    const warnings: string[] = [];
    if (provider.inventory === "failed") warnings.push(`${provider.displayName}: the VPS inventory could not be read.`);
    else if (!provider.inventory.complete) warnings.push(`${provider.displayName}: the vendor listed VPSs without a usable id; they were not checked.`);
    if (provider.invoices === "failed") warnings.push(`${provider.displayName}: invoices could not be read.`);
    return warnings;
}

/** Whether a VPS is unused (INV2), not cancelling, and has an unknown renewal date or a known one within the window with
 * auto-renew not off; auto-renew off excludes only a VPS whose renewal date is known. */
function isUnusedAndRenewingSoon(vps: AlertVps, registration: Registration, now: Date): boolean {
    if (vps.cancellationPending === true) return false;
    if (occupiedSlotsOf(registration) > 0) return false;
    if (vps.nextRenewalAt === null) return true;
    if (vps.autoRenew === false) return false;
    return Date.parse(vps.nextRenewalAt) <= now.valueOf() + RENEWAL_WINDOW_DAYS * DAY_MILLISECONDS;
}

/** The alert for one unused renewing VPS, naming why it is unused. */
function renewalAlert(provider: ProviderAlertRead, vps: AlertVps, registration: Registration): RenewalAlert {
    return { ...vps, providerName: provider.displayName, usage: registration === "unregistered" ? "unregistered" : "idle" };
}

/** Whether an invoice still owes money after its due date (UTC). */
function isOverdue(invoice: AlertInvoice, now: Date): boolean {
    if (!owesMoney(invoice.status, invoice.amountDueMicrocents)) return false;
    if (invoice.status === "overdue") return true;
    return invoice.dueOn !== null && invoice.dueOn < now.toISOString().slice(0, 10);
}

/** Whether the check has anything to tell the administrators. */
export function needsAlert(check: VpsAlertCheck): boolean {
    return check.renewals.length > 0 || check.invoices.length > 0 || check.warnings.length > 0;
}

/** Builds the administrator email: warnings, renewing VPSs, overdue invoices, then the footer. */
export function vpsAlertMessage(check: VpsAlertCheck, now: Date, envelope: AlertEnvelope): SmtpMessage {
    const renewalSection = section(
        `These VPSs have no occupied control-plane slot and renew within ${RENEWAL_WINDOW_DAYS} days or have an unknown renewal date:`,
        check.renewals.map((alert) => renewalLine(alert, now)),
    );
    const invoiceSection = section("These invoices are unpaid past their due date:", check.invoices.map(invoiceLine));
    return {
        from: envelope.from,
        ...(envelope.fromName === undefined ? {} : { fromName: envelope.fromName }),
        to: envelope.recipients,
        subject: `[BannerlordCoop] ${alertSubject(check)}`,
        text: [...warningLines(check.warnings), ...renewalSection, ...invoiceSection, FOOTER].join("\n"),
    };
}

/** The subject: unverified when any source failed, else the renewal and invoice counts. */
function alertSubject(check: VpsAlertCheck): string {
    if (check.warnings.length > 0) return "VPS renewals and invoices could not be fully verified";
    return `${check.renewals.length} unused VPS(es) renewing, ${check.invoices.length} overdue invoice(s)`;
}

/** The warnings, each marked, followed by a blank line; nothing when there are none. */
function warningLines(warnings: readonly string[]): string[] {
    if (warnings.length === 0) return [];
    return [...warnings.map((warning) => `WARNING: ${warning}`), ""];
}

/** A titled list followed by a blank line; nothing when empty. */
function section(title: string, lines: string[]): string[] {
    if (lines.length === 0) return [];
    return [title, "", ...lines.map((line) => `- ${line}`), ""];
}

/** Describes one renewing VPS: provider, id and name, renewal, renewal mode and CP usage. */
function renewalLine(alert: RenewalAlert, now: Date): string {
    return [`${alert.providerName} ${alert.id} (${alert.name})`, renewalText(alert, now), RENEWAL_MODES[`${alert.autoRenew}`], USAGE_TEXT[alert.usage]].join(" | ");
}

/** The renewal date and time left, or that it is unknown. */
function renewalText(alert: RenewalAlert, now: Date): string {
    if (alert.nextRenewalAt === null) return "renewal unknown";
    return `renews ${alert.nextRenewalAt} (${timeLeft(Date.parse(alert.nextRenewalAt) - now.valueOf())})`;
}

/** Describes one overdue invoice: provider, number, due date and amount still owed. */
function invoiceLine(alert: InvoiceAlert): string {
    return [`${alert.providerName} invoice ${alert.number}`, `due ${alert.dueOn ?? "date unknown"}`, `${formatUsdMicrocents(alert.amountDueMicrocents)} owed`].join(" | ");
}

/** Words the time until renewal: passed, within 24 hours, or whole days. */
function timeLeft(remaining: number): string {
    if (remaining <= 0) return "date has passed";
    if (remaining < DAY_MILLISECONDS) return "within 24 hours";
    return `in ${Math.floor(remaining / DAY_MILLISECONDS)} day(s)`;
}

/** Handles the scheduled request: authenticates the scheduler, reads the sources for this run's time (a loader failure
 * becomes a warning), checks them and emails when needed. */
export function createVpsRenewalAlertHandler(options: {
    syncSecret: string;
    load: (now: Date) => Promise<VpsAlertInputs>;
    alert: (check: VpsAlertCheck, now: Date) => Promise<void>;
    now?: () => Date;
    log?: (message: string) => void;
}): (request: Request) => Promise<Response> {
    const secretLength = options.syncSecret.length;
    if (secretLength < MINIMUM_SECRET_LENGTH || secretLength > MAXIMUM_SECRET_LENGTH) throw new Error("invalid_vps_renewal_sync_secret");
    const clock = options.now ?? (() => new Date());
    const log = options.log ?? console.error;
    return async (request) => {
        if (request.method !== "POST") return Response.json({ code: "method_not_allowed" }, { status: 405 });
        if (!secretEqual(request.headers.get("x-patreon-sync-key") ?? "", options.syncSecret)) {
            return Response.json({ code: "unauthorized" }, { status: 401 });
        }
        const now = clock();
        const inputs = await options.load(now).catch((error: unknown) => {
            log(`VPS renewal alert sources could not be read: ${errorDetail(error)}`);
            return null;
        });
        const check = inputs === null ? warningOnly(SOURCES_UNREADABLE) : checkVpsAlerts(inputs, now);
        try {
            if (needsAlert(check)) await options.alert(check, now);
        } catch (error) {
            log(`VPS renewal alert could not be delivered: ${errorDetail(error)}`);
            return Response.json({ code: "alert_failed" }, { status: 503 });
        }
        return Response.json({ code: "checked", renewals: check.renewals.length, invoices: check.invoices.length, verified: check.warnings.length === 0 });
    };
}

/** An unexpected error's stack (else its message) for the function log. */
export function errorDetail(error: unknown): string {
    return error instanceof Error ? error.stack ?? error.message : "unknown error";
}

/** Compares secrets in constant time regardless of their lengths. */
function secretEqual(left: string, right: string): boolean {
    const digest = (value: string) => createHash("sha256").update(value).digest();
    return timingSafeEqual(digest(left), digest(right));
}

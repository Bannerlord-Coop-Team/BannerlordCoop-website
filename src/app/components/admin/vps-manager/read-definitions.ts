import { defaultMonthRange, type MonthRange } from "../../../../../supabase/functions/_shared/vps-manager-api";
import type {
    AccountBalance,
    AuditEventPage,
    AuditQuery,
    ExpenseSummary,
    HostKeys,
    InvoiceList,
    OrderList,
    PlanList,
    ProviderHealthRead,
    ProviderStatus,
    ProviderStatusList,
    VpsList,
    VpsManagerReads,
} from "@/app/lib/vps-manager/types";
import type { ControlPlaneHost } from "../../../../../supabase/functions/_shared/registered-vps-inventory";
import type { ReadFactory } from "./use-reads";

// Query keys and read functions for every VPS page read, so cards that need the same data share one cache entry.
const asOf = (data: { asOf: string }) => data.asOf;
// The CP allows each administrator six reads every five minutes, so its host list stays fresh for five.
const CONTROL_PLANE_HOSTS_STALE_MILLISECONDS = 5 * 60_000;

type ManagerRead<T> = (reads: VpsManagerReads, refresh: boolean, signal: AbortSignal) => Promise<T>;

/** One provider's manager read: keyed by `kind`, the provider and any `key` parts, labelled "<provider> <label>", as of its `asOf`. */
function providerRead<T extends { asOf: string }>(provider: ProviderStatus, { kind, label, read, key = [] }: {
    kind: string; label: string; read: ManagerRead<T>; key?: readonly string[];
}): ReadFactory<T> {
    return ({ reads }) => ({
        queryKey: ["vps-manager", kind, provider.id, ...key],
        label: `${provider.displayName} ${label}`,
        read: (refresh, signal) => read(reads, refresh, signal),
        asOf,
    });
}

/** Provider status, capabilities and health counters; memory-only on the manager, so it has no `refresh` (PRV2, PRV3, PRV5). */
export const providersRead: ReadFactory<ProviderStatusList> = ({ reads }) => ({
    queryKey: ["vps-manager", "providers"], label: "Providers", read: (_refresh, signal) => reads.listProviders(signal), asOf,
});

/** One provider's credential health including the vendor-reported credential expiry (PRV5). */
export function providerHealthRead(provider: ProviderStatus): ReadFactory<ProviderHealthRead> {
    return providerRead(provider, { kind: "health", label: "credential", read: (reads, refresh, signal) => reads.getProviderHealth(provider.id, refresh, signal) });
}

/** One provider's VPS inventory (INV1). */
export function inventoryRead(provider: ProviderStatus): ReadFactory<VpsList> {
    return providerRead(provider, { kind: "vps", label: "inventory", read: (reads, refresh, signal) => reads.listVps(provider.id, refresh, signal) });
}

/** One provider's run-rate and actual spend for a month range (EXP1, EXP2). */
export function expensesRead(provider: ProviderStatus, range: MonthRange): ReadFactory<ExpenseSummary> {
    return providerRead(provider, {
        kind: "expenses", label: "expenses", key: [range.from, range.to], read: (reads, refresh, signal) => reads.getExpenses(provider.id, range, refresh, signal),
    });
}

/** One provider's expenses for the default range, whose last month is the current UTC month; shares the spend card's default entry. */
export function currentExpensesRead(provider: ProviderStatus): ReadFactory<ExpenseSummary> {
    return expensesRead(provider, defaultMonthRange());
}

/** One provider's invoices for a month range (BIL1). */
export function invoicesRead(provider: ProviderStatus, range: MonthRange): ReadFactory<InvoiceList> {
    return providerRead(provider, {
        kind: "invoices", label: "invoices", key: [range.from, range.to], read: (reads, refresh, signal) => reads.listInvoices(provider.id, range, refresh, signal),
    });
}

/** One provider's allowlisted, orderable plans per region with price, stock and images (ORD1). */
export function plansRead(provider: ProviderStatus): ReadFactory<PlanList> {
    return providerRead(provider, { kind: "plans", label: "plans", read: (reads, refresh, signal) => reads.listPlans(provider.id, refresh, signal) });
}

/** The orders one provider's vendor still reports (ORD4). */
export function ordersRead(provider: ProviderStatus): ReadFactory<OrderList> {
    return providerRead(provider, { kind: "orders", label: "orders", read: (reads, refresh, signal) => reads.listOrders(provider.id, refresh, signal) });
}

/** One provider's account credit (BIL4). */
export function balanceRead(provider: ProviderStatus): ReadFactory<AccountBalance> {
    return providerRead(provider, { kind: "balance", label: "credit", read: (reads, refresh, signal) => reads.getBalance(provider.id, refresh, signal) });
}

/** One VPS's SSH host keys, scanned on each read and marked first-use (ORD5, TRM5); the manager never caches it. */
export function hostKeysRead(provider: ProviderStatus, vpsId: string): ReadFactory<HostKeys> {
    return ({ reads }) => ({
        queryKey: ["vps-manager", "host-keys", provider.id, vpsId],
        label: `${vpsId} host keys`,
        read: (_refresh, signal) => reads.getVpsHostKeys(provider.id, vpsId, signal),
        asOf,
    });
}

/** One audit log page for the filters; read from the database, so it has no vendor cache to `refresh` (UI7). */
export function auditPageRead(query: AuditQuery): ReadFactory<AuditEventPage> {
    return ({ reads }) => ({
        queryKey: ["vps-manager", "audit", query.user ?? null, query.actionType ?? null, query.cursor ?? null],
        label: query.cursor ? "Audit log, next page" : "Audit log",
        read: (_refresh, signal) => reads.listAuditEvents(query, signal),
    });
}

/** The CP's registered hosts with occupied slots, joined in the browser (INV2, EXP4, CP1). */
export const controlPlaneHostsRead: ReadFactory<ControlPlaneHost[]> = ({ controlPlane }) => ({
    queryKey: ["control-plane", "vps-hosts"],
    label: "Control plane hosts",
    read: (_refresh, signal) => controlPlane.listHosts(signal),
    staleTime: CONTROL_PLANE_HOSTS_STALE_MILLISECONDS,
});

import { defaultMonthRange, type MonthRange } from "@/app/lib/vps-manager/months";
import type {
    AccountBalance,
    AuditEventPage,
    AuditQuery,
    ControlPlaneHost,
    ExpenseSummary,
    HostKeys,
    InvoiceList,
    OrderList,
    PlanList,
    ProviderHealthRead,
    ProviderStatus,
    ProviderStatusList,
    VpsList,
} from "@/app/lib/vps-manager/types";
import type { ReadFactory } from "./use-reads";

// Query keys and read functions for every VPS page read, so cards that need the same data share one cache entry.
const asOf = (data: { asOf: string }) => data.asOf;
// The CP allows each administrator six reads every five minutes, so its host list stays fresh for five.
const CONTROL_PLANE_HOSTS_STALE_MILLISECONDS = 5 * 60_000;

/** Provider status, capabilities and health counters; memory-only on the manager, so it has no `refresh` (PRV2, PRV3, PRV5). */
export const providersRead: ReadFactory<ProviderStatusList> = ({ manager }) => ({
    queryKey: ["vps-manager", "providers"], label: "Providers", read: (_refresh, signal) => manager.listProviders(signal), asOf,
});

/** One provider's credential health including the vendor-reported credential expiry (PRV5). */
export function providerHealthRead(provider: ProviderStatus): ReadFactory<ProviderHealthRead> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "health", provider.id], label: `${provider.displayName} credential`, read: (refresh, signal) => manager.getProviderHealth(provider.id, refresh, signal), asOf });
}

/** One provider's VPS inventory (INV1). */
export function inventoryRead(provider: ProviderStatus): ReadFactory<VpsList> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "vps", provider.id], label: `${provider.displayName} inventory`, read: (refresh, signal) => manager.listVps(provider.id, refresh, signal), asOf });
}

/** One provider's run-rate and actual spend for a month range (EXP1, EXP2). */
export function expensesRead(provider: ProviderStatus, range: MonthRange): ReadFactory<ExpenseSummary> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "expenses", provider.id, range.from, range.to], label: `${provider.displayName} expenses`, read: (refresh, signal) => manager.getExpenses(provider.id, range, refresh, signal), asOf });
}

/** One provider's expenses for the default range, whose last month is the current UTC month; shares the spend card's default entry. */
export function currentExpensesRead(provider: ProviderStatus): ReadFactory<ExpenseSummary> {
    return expensesRead(provider, defaultMonthRange());
}

/** One provider's invoices for a month range (BIL1). */
export function invoicesRead(provider: ProviderStatus, range: MonthRange): ReadFactory<InvoiceList> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "invoices", provider.id, range.from, range.to], label: `${provider.displayName} invoices`, read: (refresh, signal) => manager.listInvoices(provider.id, range, refresh, signal), asOf });
}

/** One provider's allowlisted, orderable plans per region with price, stock and images (ORD1). */
export function plansRead(provider: ProviderStatus): ReadFactory<PlanList> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "plans", provider.id], label: `${provider.displayName} plans`, read: (refresh, signal) => manager.listPlans(provider.id, refresh, signal), asOf });
}

/** The orders one provider's vendor still reports (ORD4). */
export function ordersRead(provider: ProviderStatus): ReadFactory<OrderList> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "orders", provider.id], label: `${provider.displayName} orders`, read: (refresh, signal) => manager.listOrders(provider.id, refresh, signal), asOf });
}

/** One VPS's SSH host keys, scanned on each read and marked first-use (ORD5, TRM5); the manager never caches it. */
export function hostKeysRead(provider: ProviderStatus, vpsId: string): ReadFactory<HostKeys> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "host-keys", provider.id, vpsId], label: `${vpsId} host keys`, read: (_refresh, signal) => manager.getVpsHostKeys(provider.id, vpsId, signal), asOf });
}

/** One provider's account credit (BIL4). */
export function balanceRead(provider: ProviderStatus): ReadFactory<AccountBalance> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "balance", provider.id], label: `${provider.displayName} credit`, read: (refresh, signal) => manager.getBalance(provider.id, refresh, signal), asOf });
}

/** One audit log page for the filters; read from the database, so it has no vendor cache to `refresh` (UI7). */
export function auditPageRead(query: AuditQuery): ReadFactory<AuditEventPage> {
    return ({ manager }) => ({ queryKey: ["vps-manager", "audit", query.user ?? null, query.actionType ?? null, query.cursor ?? null], label: query.cursor ? "Audit log, next page" : "Audit log", read: (_refresh, signal) => manager.listAuditEvents(query, signal) });
}

/** The CP's registered hosts with occupied slots, joined in the browser (INV2, EXP4, CP1). */
export const controlPlaneHostsRead: ReadFactory<ControlPlaneHost[]> = ({ controlPlane }) => ({
    queryKey: ["control-plane", "vps-hosts"], label: "Control plane hosts", read: (_refresh, signal) => controlPlane.listHosts(signal), staleTime: CONTROL_PLANE_HOSTS_STALE_MILLISECONDS,
});

import type { MonthRange } from "@/app/lib/vps-manager/months";
import type {
    Budget,
    CpHost,
    ExpenseSummary,
    InvoiceList,
    ProviderHealthRead,
    ProviderStatus,
    ProviderStatusList,
    VpsList,
} from "@/app/lib/vps-manager/types";
import type { ReadDefinition, VpsReadDependencies } from "./use-reads";

// Query keys and read functions for every VPS page read, so cards that need the same data share one cache entry.
type Reads = VpsReadDependencies;
const asOf = (data: { asOf: string }) => data.asOf;

/** Provider status, capabilities and health counters; memory-only on the manager, so it has no `refresh` (PRV2, PRV3, PRV5). */
export function providersRead({ manager }: Reads): ReadDefinition<ProviderStatusList> {
    return { queryKey: ["vps-manager", "providers"], label: "Providers", read: (_refresh, signal) => manager.listProviders(signal), asOf };
}

/** One provider's credential health including the vendor-reported credential expiry (PRV5). */
export function providerHealthRead({ manager }: Reads, provider: ProviderStatus): ReadDefinition<ProviderHealthRead> {
    return { queryKey: ["vps-manager", "health", provider.id], label: `${provider.displayName} credential`, read: (refresh, signal) => manager.getProviderHealth(provider.id, refresh, signal), asOf };
}

/** One provider's VPS inventory (INV1). */
export function inventoryRead({ manager }: Reads, provider: ProviderStatus): ReadDefinition<VpsList> {
    return { queryKey: ["vps-manager", "vps", provider.id], label: `${provider.displayName} inventory`, read: (refresh, signal) => manager.listVps(provider.id, refresh, signal), asOf };
}

/** One provider's run-rate and actual spend for a month range (EXP1, EXP2). */
export function expensesRead({ manager }: Reads, provider: ProviderStatus, range: MonthRange): ReadDefinition<ExpenseSummary> {
    return { queryKey: ["vps-manager", "expenses", provider.id, range.from, range.to], label: `${provider.displayName} expenses`, read: (refresh, signal) => manager.getExpenses(provider.id, range, refresh, signal), asOf };
}

/** One provider's invoices for a month range (BIL1). */
export function invoicesRead({ manager }: Reads, provider: ProviderStatus, range: MonthRange): ReadDefinition<InvoiceList> {
    return { queryKey: ["vps-manager", "invoices", provider.id, range.from, range.to], label: `${provider.displayName} invoices`, read: (refresh, signal) => manager.listInvoices(provider.id, range, refresh, signal), asOf };
}

/** The monthly budget from the manager's config (EXP5). */
export function budgetRead({ manager }: Reads): ReadDefinition<Budget> {
    return { queryKey: ["vps-manager", "budget"], label: "Budget", read: (_refresh, signal) => manager.getBudget(signal) };
}

// The CP allows each administrator six reads every five minutes, so its host list stays fresh for five.
const CP_HOSTS_STALE_MILLISECONDS = 5 * 60_000;

/** The CP's registered hosts with occupied slots, joined in the browser (INV2, EXP4, CP1). */
export function cpHostsRead({ controlPlane }: Reads): ReadDefinition<CpHost[]> {
    return { queryKey: ["control-plane", "vps-hosts"], label: "Control plane hosts", read: (_refresh, signal) => controlPlane.listHosts(signal), staleTime: CP_HOSTS_STALE_MILLISECONDS };
}

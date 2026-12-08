import type { ExpenseSummary, ProviderStatus, RunRateRow, Vps, VpsList } from "./types";

// Synthetic API rows shared by the VPS Manager unit tests; only the fields a test reads are meaningful.
export const USD = 100_000_000;

/** A provider with the given capabilities; disabled providers declare none, as the API sends them. */
export function providerStatus(id: string, capabilities: ProviderStatus["capabilities"] = ["billing"], enabled = true): ProviderStatus {
    return {
        id, displayName: id, enabled, capabilities: enabled ? capabilities : [], imageIds: [],
        health: { state: "ok", lastSuccessAt: null, lastFailureAt: null, lastFailureCode: null, lastAuthFailureAt: null, failureCount: 0 },
    };
}

/** A provider's VPS list; `complete` false marks a vendor list with omitted servers. */
export function vpsList(providerId: string, ids: readonly string[], complete = true): VpsList {
    const items = ids.map((id) => listedVps(providerId, id, null));
    return { providerId, asOf: "2026-12-01T00:00:00.000Z", complete, listedCount: items.length + (complete ? 0 : 1), items };
}

/** A listed VPS in a region (null for none) with unknown specs and billing. */
export function listedVps(providerId: string, id: string, regionId: string | null): Vps {
    return {
        providerId, id, name: id, region: regionId === null ? null : { id: regionId, countryCode: null, datacenter: null },
        ipv4: null, hostname: null, vCpu: null, ramMiB: null, diskGiB: null, planId: null, createdAt: null, status: "running",
        billing: { source: null, price: null, cycle: null, nextRenewalAt: null, autoRenew: null, cancellationPending: null },
    };
}

/** A listed VPS in the given status with the given pending-cancel flag. */
export function vpsIn(status: Vps["status"], cancellationPending: boolean | null = null): Vps {
    const vps = listedVps("provider-a", "vps-1", null);
    return { ...vps, status, billing: { ...vps.billing, cancellationPending } };
}

/** A run-rate row in USD microcents. */
export function runRate(regionId: string | null, amountMicrocents: number, vpsCount: number, source: RunRateRow["source"] = "vendor"): RunRateRow {
    return { regionId, vpsCount, monthly: { amountMicrocents, currency: "USD" }, source };
}

/** An expense summary with the given run-rate and actual rows. */
export function expenseSummary(runRateRows: RunRateRow[], actual: ExpenseSummary["actual"] = []): ExpenseSummary {
    return { providerId: "provider-a", asOf: "2026-12-01T00:00:00.000Z", from: "2026-01", to: "2026-12", runRate: runRateRows, actual };
}

/** One actual spend row in USD microcents. */
export function spend(month: string, regionId: string | null, amountMicrocents: number, source: RunRateRow["source"] = "vendor"): ExpenseSummary["actual"][number] {
    return { month, regionId, amount: { amountMicrocents, currency: "USD" }, source };
}

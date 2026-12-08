import { joinRegistration, type RegisteredVps } from "./inventory-join";
import { divideMicrocents, sumMicrocents } from "./money";
import type { ControlPlaneHost, ExpenseSummary, ProviderStatus, RunRateRow, VpsList } from "./types";

/** A provider's run-rate in one region with its occupied CP slots; slot fields are null while the join is unknown (EXP4). */
export type RegionRunRate = {
    regionId: string | null;
    vpsCount: number;
    monthlyMicrocents: number;
    manual: boolean;
    occupiedSlots: number | null;
    perSlotMicrocents: number | null;
};

/** One run-rate card row: a provider's region run-rate, shown on the card and exported as CSV (EXP4, EXP6). */
export type ProviderRegionRunRate = RegionRunRate & { providerId: string; providerName: string };

/** One provider's actual spend in one month and region (EXP2). */
export type SpendRow = { providerName: string; regionId: string | null; amountMicrocents: number; manual: boolean };

/** One month's spend rows and their total. */
export type MonthSpend = { month: string; rows: SpendRow[]; totalMicrocents: number };

/** Merges a provider's run-rate rows per region and divides each by the region's occupied CP slots (EXP4). */
export function runRatePerSlot(rows: readonly RunRateRow[], registered: readonly RegisteredVps[] | null): RegionRunRate[] {
    const regionIds = [...new Set(rows.map((row) => row.regionId))];
    return regionIds.map((regionId) => {
        const regionRows = rows.filter((row) => row.regionId === regionId);
        const monthlyMicrocents = sumMicrocents(regionRows.map((row) => row.monthly.amountMicrocents));
        const occupiedSlots = registered === null ? null : occupiedSlotsIn(regionId, registered);
        const hasOccupiedSlots = occupiedSlots !== null && occupiedSlots > 0;
        return {
            regionId,
            vpsCount: regionRows.reduce((total, row) => total + row.vpsCount, 0),
            monthlyMicrocents,
            manual: regionRows.some((row) => row.source === "manual"),
            occupiedSlots,
            perSlotMicrocents: hasOccupiedSlots ? divideMicrocents(monthlyMicrocents, occupiedSlots) : null,
        };
    });
}

/** One provider's run-rate card rows; per-slot values appear once its inventory and the CP host list are both loaded (EXP4). */
export function providerRunRate(provider: ProviderStatus, summary: ExpenseSummary, inventory: VpsList | undefined, hosts: readonly ControlPlaneHost[] | undefined): ProviderRegionRunRate[] {
    const registered = inventory && hosts ? joinRegistration(inventory.items, hosts) : null;
    return runRatePerSlot(summary.runRate, registered).map((row) => ({ ...row, providerId: provider.id, providerName: provider.displayName }));
}

/** Counts occupied CP slots on the registered VPSs the vendor places in this region. */
function occupiedSlotsIn(regionId: string | null, registered: readonly RegisteredVps[]): number {
    return registered
        .filter(({ vps }) => (vps.region?.id ?? null) === regionId)
        .reduce((total, { controlPlaneHost }) => total + (controlPlaneHost?.occupiedSlots ?? 0), 0);
}

/** Sums the monthly run-rate of every given provider (EXP2). */
export function totalRunRateMicrocents(summaries: readonly ExpenseSummary[]): number {
    return sumMicrocents(summaries.flatMap((summary) => summary.runRate.map((row) => row.monthly.amountMicrocents)));
}

/** Groups each provider's actual spend rows by month, newest month first, with a total per month (EXP2). */
export function spendByMonth(providers: readonly { providerName: string; summary: ExpenseSummary }[]): MonthSpend[] {
    const byMonth = new Map<string, SpendRow[]>();
    for (const { providerName, summary } of providers) {
        for (const row of summary.actual) {
            const rows = byMonth.get(row.month) ?? [];
            rows.push({ providerName, regionId: row.regionId, amountMicrocents: row.amount.amountMicrocents, manual: row.source === "manual" });
            byMonth.set(row.month, rows);
        }
    }
    return [...byMonth.entries()]
        .sort(([left], [right]) => right.localeCompare(left))
        .map(([month, rows]) => ({ month, rows, totalMicrocents: sumMicrocents(rows.map((row) => row.amountMicrocents)) }));
}

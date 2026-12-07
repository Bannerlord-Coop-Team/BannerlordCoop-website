import type { RegisteredVps } from "./inventory-join";
import { divideMicrocents, sumMicrocents } from "./money";
import type { ExpenseSummary, RunRateRow } from "./types";

/** A provider's run-rate in one region with its occupied CP slots; slot fields are null while the join is unknown (EXP4). */
export type RegionRunRate = {
    regionId: string | null;
    vpsCount: number;
    monthlyMicrocents: number;
    manual: boolean;
    occupiedSlots: number | null;
    perSlotMicrocents: number | null;
};

/** One provider's actual spend in one month and region (EXP2). */
export type SpendRow = { providerName: string; regionId: string | null; amountMicrocents: number; manual: boolean };

/** One month's spend rows and their total. */
export type MonthSpend = { month: string; rows: SpendRow[]; totalMicrocents: number };

/** Budget figures across loaded providers; `over` is true when run-rate or the month's spend exceeds a known budget (EXP5). */
export type BudgetStatus = { runRateMicrocents: number; monthSpendMicrocents: number; over: boolean };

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

/** Compares total run-rate and one month's total spend with the budget; an unknown budget never warns (EXP5). */
export function budgetStatus(budgetMicrocents: number | null, summaries: readonly ExpenseSummary[], month: string): BudgetStatus {
    const runRateMicrocents = totalRunRateMicrocents(summaries);
    const monthSpendMicrocents = sumMicrocents(summaries.flatMap((summary) => summary.actual
        .filter((row) => row.month === month).map((row) => row.amount.amountMicrocents)));
    const over = budgetMicrocents !== null && (runRateMicrocents > budgetMicrocents || monthSpendMicrocents > budgetMicrocents);
    return { runRateMicrocents, monthSpendMicrocents, over };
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

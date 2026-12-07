import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetStatus, runRatePerSlot, spendByMonth } from "./expenses";
import { joinRegistration } from "./inventory-join";
import { expenseSummary, listedVps, runRate, spend, USD } from "./test-fixtures";

test("EXP4: run-rate per occupied slot merges vendor and manual rows per region and divides by that region's occupied CP slots", () => {
    const registered = joinRegistration(
        [listedVps("provider-a", "a", "r1"), listedVps("provider-a", "b", "r1"), listedVps("provider-a", "c", "r2"), listedVps("provider-a", "d", null)],
        [
            { providerId: "provider-a", vendorId: "a", occupiedSlots: 2 },
            { providerId: "provider-a", vendorId: "b", occupiedSlots: 1 },
            { providerId: "provider-a", vendorId: "d", occupiedSlots: 1 },
        ],
    );
    const rows = runRatePerSlot([runRate("r1", 10 * USD, 1), runRate("r1", 5 * USD, 1, "manual"), runRate("r2", 7 * USD, 1), runRate(null, 2 * USD, 1)], registered);

    assert.deepEqual(rows, [
        { regionId: "r1", vpsCount: 2, monthlyMicrocents: 15 * USD, manual: true, occupiedSlots: 3, perSlotMicrocents: 5 * USD },
        { regionId: "r2", vpsCount: 1, monthlyMicrocents: 7 * USD, manual: false, occupiedSlots: 0, perSlotMicrocents: null },
        { regionId: null, vpsCount: 1, monthlyMicrocents: 2 * USD, manual: false, occupiedSlots: 1, perSlotMicrocents: 2 * USD },
    ]);
});

test("EXP4: without the inventory or CP join the run-rate still shows but its slot fields are unknown", () => {
    assert.deepEqual(runRatePerSlot([runRate(null, 3 * USD, 1)], null), [
        { regionId: null, vpsCount: 1, monthlyMicrocents: 3 * USD, manual: false, occupiedSlots: null, perSlotMicrocents: null },
    ]);
});

test("EXP5: the budget warns when total run-rate or the month's spend across providers exceeds it, and never when it is unknown", () => {
    const providers = [
        expenseSummary([runRate("r1", 30 * USD, 1)], [spend("2026-12", "r1", 40 * USD), spend("2026-11", "r1", 90 * USD)]),
        expenseSummary([runRate("r2", 20 * USD, 1)], [spend("2026-12", null, 25 * USD)]),
    ];

    assert.deepEqual(budgetStatus(60 * USD, providers, "2026-12"), { runRateMicrocents: 50 * USD, monthSpendMicrocents: 65 * USD, over: true });
    assert.equal(budgetStatus(70 * USD, providers, "2026-12").over, false, "an earlier month's spend does not count");
    assert.equal(budgetStatus(null, providers, "2026-12").over, false);
});

test("EXP2: actual spend is grouped by month, newest first, with each month's total across providers and regions", () => {
    const months = spendByMonth([
        { providerName: "Alpha", summary: expenseSummary([], [spend("2026-11", "r1", 1 * USD), spend("2026-12", "r1", 2 * USD, "manual")]) },
        { providerName: "Beta", summary: expenseSummary([], [spend("2026-12", null, 3 * USD)]) },
    ]);

    assert.deepEqual(months.map(({ month, totalMicrocents, rows }) => ({ month, totalMicrocents, providers: rows.map((row) => row.providerName) })), [
        { month: "2026-12", totalMicrocents: 5 * USD, providers: ["Alpha", "Beta"] },
        { month: "2026-11", totalMicrocents: 1 * USD, providers: ["Alpha"] },
    ]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { joinRegistration, runRatePerSlot } from "./inventory-join";
import type { CpHost, RunRateRow, Vps } from "./types";

const USD = 100_000_000;

/** A listed VPS with only the fields the join reads set meaningfully. */
function vps(providerId: string, id: string, regionId: string | null): Vps {
    return {
        providerId, id, name: id, region: regionId === null ? null : { id: regionId, countryCode: null, datacenter: null },
        ipv4: null, hostname: null, vCpu: null, ramMiB: null, diskGiB: null, planId: null, createdAt: null, status: "running",
        billing: { source: null, price: null, cycle: null, nextRenewalAt: null, autoRenew: null, cancellationPending: null },
    };
}

/** A run-rate row in USD microcents. */
function rate(regionId: string | null, amountMicrocents: number, vpsCount: number, source: RunRateRow["source"] = "vendor"): RunRateRow {
    return { regionId, vpsCount, monthly: { amountMicrocents, currency: "USD" }, source };
}

test("INV2: a VPS is registered only when the CP has a host with the same provider id and vendor id, ignoring case", () => {
    const hosts: CpHost[] = [
        { providerId: "provider-a", vendorId: "Host-1.Example.com", occupiedSlots: 2 },
        { providerId: "provider-b", vendorId: "host-2", occupiedSlots: 1 },
    ];
    const joined = joinRegistration([vps("provider-a", "host-1.example.com", "r1"), vps("provider-a", "host-2", "r1")], hosts);

    assert.equal(joined[0].cpHost?.occupiedSlots, 2);
    assert.equal(joined[1].cpHost, null, "the same vendor id under another provider is a different VPS");
});

test("EXP4: run-rate per occupied slot merges vendor and manual rows per region and divides by that region's occupied CP slots", () => {
    const registered = joinRegistration(
        [vps("provider-a", "a", "r1"), vps("provider-a", "b", "r1"), vps("provider-a", "c", "r2")],
        [{ providerId: "provider-a", vendorId: "a", occupiedSlots: 2 }, { providerId: "provider-a", vendorId: "b", occupiedSlots: 1 }],
    );
    const rows = runRatePerSlot([rate("r1", 10 * USD, 1), rate("r1", 5 * USD, 1, "manual"), rate("r2", 7 * USD, 1)], registered);

    assert.deepEqual(rows, [
        { regionId: "r1", vpsCount: 2, monthlyMicrocents: 15 * USD, manual: true, occupiedSlots: 3, perSlotMicrocents: 5 * USD },
        { regionId: "r2", vpsCount: 1, monthlyMicrocents: 7 * USD, manual: false, occupiedSlots: 0, perSlotMicrocents: null },
    ]);
});

test("EXP4: without the inventory or CP join the run-rate still shows but its slot fields are unknown", () => {
    assert.deepEqual(runRatePerSlot([rate(null, 3 * USD, 1)], null), [
        { regionId: null, vpsCount: 1, monthlyMicrocents: 3 * USD, manual: false, occupiedSlots: null, perSlotMicrocents: null },
    ]);
});

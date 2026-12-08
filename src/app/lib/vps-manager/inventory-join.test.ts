import assert from "node:assert/strict";
import { test } from "node:test";
import { findOrphans, joinRegistration } from "./inventory-join";
import { listedVps, providerStatus, vpsList } from "./test-fixtures";
import type { ControlPlaneHost } from "../../../../supabase/functions/_shared/registered-vps-inventory";

/** A CP host with one occupied slot. */
const host = (providerId: string, vendorId: string): ControlPlaneHost => ({ providerId, vendorId, occupiedSlots: 1 });

test("INV3: flags vendor VPSs the CP has not registered and CP hosts missing from a complete vendor list", () => {
    const providers = [providerStatus("provider-a")];
    const reads = [{ provider: providers[0], data: vpsList("provider-a", ["Host-1", "host-2"]), failed: false }];

    const orphans = findOrphans(providers, reads, [host("provider-a", "host-1"), host("provider-a", "host-3")]);

    assert.deepEqual(orphans.unregistered.map((vps) => vps.id), ["host-2"]);
    assert.deepEqual(orphans.missing.map((missing) => missing.vendorId), ["host-3"]);
    assert.deepEqual(orphans.unchecked, []);
});

test("INV3: a provider whose inventory failed, is incomplete, is loading or is disabled flags none of its CP hosts as missing", () => {
    const providers = [providerStatus("failed"), providerStatus("partial"), providerStatus("loading"), providerStatus("off", [], false)];
    const reads = [
        { provider: providers[0], data: vpsList("failed", ["stale-1"]), failed: true },
        { provider: providers[1], data: vpsList("partial", ["partial-1"], false), failed: false },
        { provider: providers[2], data: undefined, failed: false },
    ];
    const hosts = ["failed", "partial", "loading", "off", "unknown"].map((providerId) => host(providerId, `${providerId}-gone`));

    const orphans = findOrphans(providers, reads, hosts);

    assert.deepEqual(orphans.missing, []);
    assert.deepEqual(orphans.unregistered.map((vps) => vps.id), ["partial-1"], "an incomplete list still names the VPSs it did list");
    assert.deepEqual(orphans.unchecked.map(({ providerId, reason }) => [providerId, reason]), [
        ["failed", "failed"], ["partial", "incomplete"], ["loading", "loading"], ["off", "disabled"], ["unknown", "not_in_manager"],
    ]);
});

test("INV2: a VPS is registered only when the CP has a host with the same provider id and vendor id, ignoring case, and unknown while the CP list is unread", () => {
    const hosts: ControlPlaneHost[] = [
        { providerId: "provider-a", vendorId: "Host-1.Example.com", occupiedSlots: 2 },
        { providerId: "provider-b", vendorId: "host-2", occupiedSlots: 1 },
    ];
    const joined = joinRegistration([listedVps("provider-a", "host-1.example.com", "r1"), listedVps("provider-a", "host-2", "r1")], hosts);

    assert.deepEqual(joined.map((row) => row.registration), [hosts[0], "unregistered"], "the same vendor id under another provider is a different VPS");
    assert.deepEqual(joinRegistration([listedVps("provider-a", "host-2", "r1")], undefined).map((row) => row.registration), ["unknown"]);
});
